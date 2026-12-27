import BackgroundTasks
import Photos
import SwiftUI

/// Sends the camera roll to Perch. While the app is open it works through the list by itself. When you leave, it hands
/// iOS the photos that are ready, and iOS carries on sending those.
@MainActor @Observable final class Backup {
    static let shared = Backup()

    enum State: Equatable { case off, checking, running, done, waiting(String) }
    struct Failure: Codable, Identifiable { var id: String; var modified: Int64; var why: String; var at: Date }

    private(set) var state = State.off
    private(set) var left = 0
    private(set) var sent = 0
    private(set) var now: [PHAsset] = []
    private(set) var failures: [String: Failure] = [:]
    private(set) var lastDone = UserDefaults.standard.object(forKey: "lastDone") as? Date
    /// Photos iOS is still sending by itself.
    private(set) var withSystem = 0
    /// Bytes a second, over the last half minute.
    private(set) var speed = 0.0
    /// About how many seconds are left, once there is enough to go by.
    private(set) var eta: Double?
    @ObservationIgnored private var arrivals: [(at: Date, bytes: Int, sent: Int)] = []

    var on = UserDefaults.standard.bool(forKey: "backup") {
        didSet {
            UserDefaults.standard.set(on, forKey: "backup")
            if on { start() } else { stop(); state = .off; Transfers.shared.cancelAll() }
        }
    }
    var cellular = UserDefaults.standard.bool(forKey: "cellular") {
        didSet { UserDefaults.standard.set(cellular, forKey: "cellular"); start() }
    }
    var videos = UserDefaults.standard.object(forKey: "videos") as? Bool ?? true {
        didSet { UserDefaults.standard.set(videos, forKey: "videos"); start() }
    }
    var keepAwake = UserDefaults.standard.bool(forKey: "keepAwake") {
        didSet { UserDefaults.standard.set(keepAwake, forKey: "keepAwake"); awake() }
    }

    @ObservationIgnored private var loop: Task<Void, Never>?
    @ObservationIgnored private var again = false
    @ObservationIgnored private var handing: Task<Void, Never>?
    private static var file: URL { Folder.support.appendingPathComponent("failures.json") }

    private init() {
        if let d = try? Data(contentsOf: Self.file), let f = try? JSONDecoder().decode([String: Failure].self, from: d) { failures = f }
        if on { state = .checking }
    }

    // MARK: On and off
    private var allowed: Bool { on && Session.shared.account != nil && Library.shared.canRead }
    /// Only for ios/test.sh, to see that photos also arrive when nothing but iOS sends them.
    private let onlyBySystem = UserDefaults.standard.bool(forKey: "onlyBySystem")
    func start() {
        guard allowed, !onlyBySystem, UIApplication.shared.applicationState != .background || inTask else { return }
        guard loop == nil else { again = true; return }
        loop = Task {
            handing?.cancel()
            await handing?.value
            await Transfers.shared.cancelAllAndWait() // the app itself is quicker, and pieces that arrived are kept
            withSystem = 0
            await run()
            loop = nil
            awake()
            if again, !Task.isCancelled { again = false; start() }
        }
    }
    func stop() {
        loop?.cancel()
        again = false
    }
    /// Whether a background task from iOS is keeping the app alive.
    @ObservationIgnored private var inTask = false

    private func awake() { UIApplication.shared.isIdleTimerDisabled = keepAwake && state == .running }

    private var blocker: String? {
        let s = Session.shared
        if !s.online { return "Waiting for a connection" }
        if let a = s.advice { return a }
        if s.metered, !cellular { return "Waiting for Wi-Fi" }
        return nil
    }

    private func run() async {
        var pause = 3.0
        if left == 0 { sent = 0 }
        while !Task.isCancelled, allowed {
            again = false
            if let blocker { state = .waiting(blocker); return } // a better connection starts it again
            if state != .running { state = .checking }
            do {
                await Session.shared.findHome()
                try await Library.shared.sync()
                try await noteChanges()
                let list = await pending()
                await Task.detached(priority: .utility) { Stager.tidy(keep: Set(list.map(Stager.folderName))) }.value
                left = list.count
                if list.isEmpty {
                    await Library.shared.catchUp() // so the ring is full when the page says so
                    state = .done
                    lastDone = .now
                    UserDefaults.standard.set(lastDone, forKey: "lastDone")
                    await Library.shared.saveNow()
                    return
                }
                if state != .running { arrivals = []; speed = 0; eta = nil }
                state = .running
                awake()
                try await work(list)
                pause = 3
            } catch is CancellationError { return } catch {
                state = .waiting(error.localizedDescription)
                if Session.shared.account == nil { return }
                try? await Task.sleep(for: .seconds(pause))
                pause = min(pause * 2, 60)
            }
        }
    }

    // MARK: What is left
    /// Photos the server doesn't have yet, or has in an older version. Newest first, videos last.
    private func pending() async -> [PHAsset] {
        await Library.shared.ready()
        let (assets, known, remote, failures, videos) = (Library.shared.assets, Library.shared.known, Library.shared.remote, failures, videos)
        return await Task.detached(priority: .utility) {
            var photos: [PHAsset] = [], films: [PHAsset] = []
            assets.enumerateObjects { a, _, _ in
                if a.mediaType != .image, a.mediaType != .video { return }
                if a.mediaType == .video, !videos { return }
                if let k = known[a.localIdentifier] {
                    if k.modified == a.changedAt { return }
                    if remote[k.id]?.isLive != true { return } // you deleted it from Perch
                }
                if let f = failures[a.localIdentifier], f.modified == a.changedAt, f.at.timeIntervalSinceNow > -86400 { return }
                if a.mediaType == .video { films.append(a) } else { photos.append(a) }
            }
            return photos + films
        }.value
    }
    /// Making a photo a favorite also changes its date. Without edits the picture is the same, so only tell the server.
    private func noteChanges() async throws {
        let (assets, known, remote) = (Library.shared.assets, Library.shared.known, Library.shared.remote)
        let list: [[String: Any]] = await Task.detached(priority: .utility) {
            var list: [[String: Any]] = []
            assets.enumerateObjects { a, _, _ in
                guard let k = known[a.localIdentifier], k.modified != a.changedAt, let p = remote[k.id], p.isLive, !p.has("original") else { return }
                let types = Set(PHAssetResource.assetResources(for: a).map(\.type))
                if types.contains(.fullSizePhoto) || types.contains(.fullSizeVideo) { return }
                list.append(["asset": a.localIdentifier, "modified": a.changedAt, "fav": a.isFavorite])
            }
            return list
        }.value
        for start in stride(from: 0, to: list.count, by: 500) {
            try await Session.shared.api.tell("POST", "/api/photos/seen", ["list": Array(list[start..<min(start + 500, list.count)])])
        }
        if !list.isEmpty { try await Library.shared.sync() }
    }

    // MARK: Sending while the app runs
    private func work(_ list: [PHAsset]) async throws {
        var queue = list.makeIterator()
        try await withThrowingTaskGroup(of: Void.self) { group in
            var busy = 0, waiting = queue.next()
            while true {
                // Several photos at a time, but long videos one by one: they are prepared on the iPhone first, which takes room.
                while let asset = waiting, blocker == nil, busy < (asset.mediaType == .video || isHot ? 1 : 4) {
                    group.addTask { try await self.one(asset) }
                    busy += 1
                    waiting = queue.next()
                }
                guard try await group.next() != nil else { break }
                busy -= 1
            }
        }
        try Task.checkCancellation()
    }
    private var isHot: Bool { ProcessInfo.processInfo.thermalState.rawValue >= ProcessInfo.ThermalState.serious.rawValue }
    private func one(_ asset: PHAsset) async throws {
        now.append(asset)
        defer { now.removeAll { $0 == asset } }
        do {
            _ = try await send(asset)
            failures[asset.localIdentifier] = nil
            sent += 1
            left = max(0, left - 1)
        } catch {
            try note(error, asset)
            left = max(0, left - 1)
        }
    }
    /// Keeps trouble with one photo apart from trouble with everything, which is thrown on.
    private func note(_ error: Error, _ asset: PHAsset) throws {
        let mine = error is PhotoError || (error as? PerchError).map { [400, 409, 413, 415, 422].contains($0.status) } ?? false
        guard mine else { throw error }
        failures[asset.localIdentifier] = Failure(id: asset.localIdentifier, modified: asset.changedAt, why: error.localizedDescription, at: .now)
        saveFailures()
    }
    private func saveFailures() { try? JSONEncoder().encode(failures).write(to: Self.file, options: .atomic) }
    func retry() {
        failures = [:]
        saveFailures()
        start()
    }

    /// Sends one photo and waits until the server has it. With `anew`, also one you once deleted from Perch.
    @discardableResult func send(_ asset: PHAsset, anew: Bool = false) async throws -> RemotePhoto? {
        for attempt in 0... {
            let job = try await Stager.job(for: asset)
            do {
                let photo = try await deliver(job, anew: anew)
                job.remove()
                if let photo { Library.shared.learn([photo]) }
                return photo
            } catch let e as PerchError where [410, 422].contains(e.status) && attempt < 2 { continue } catch let e as PerchError where e.status == 415 {
                job.remove()
                throw e
            }
        }
        return nil
    }
    private func deliver(_ job: Job, anew: Bool) async throws -> RemotePhoto? {
        let answer = try await Session.shared.api.begin(job, again: anew)
        guard answer.state == "send", let upload = answer.upload, let need = answer.need else { return answer.photo }
        guard answer.partSize == Stager.pieceSize else { throw PerchError(status: 1, message: "Your Perch needs a newer version of this app") }
        for (role, pieces) in need.sorted(by: { $0.key < $1.key }) {
            for n in pieces {
                try Task.checkCancellation()
                let r = try await piece(job, upload, role, n)
                measure(job.piece(role, n))
                if r.state == "done" { return r.photo }
            }
        }
        throw PerchError(status: 410, message: "The server is missing a piece")
    }

    private func measure(_ file: URL) {
        let size = (try? FileManager.default.attributesOfItem(atPath: file.path)[.size] as? NSNumber)?.intValue ?? 0
        arrivals.append((.now, size, sent))
        arrivals.removeAll { $0.at.timeIntervalSinceNow < -30 }
        guard let first = arrivals.first, let last = arrivals.last else { return }
        let time = last.at.timeIntervalSince(first.at)
        guard time > 3 else { return }
        speed = Double(arrivals.dropFirst().reduce(0) { $0 + $1.bytes }) / time
        let pace = Double(last.sent - first.sent) / time
        eta = pace > 0 && time > 8 ? Double(left) / pace : nil
    }

    /// A short gap in the connection only costs one piece, not the whole photo.
    private func piece(_ job: Job, _ upload: String, _ role: String, _ n: Int) async throws -> BeginAnswer {
        for wait in [1.0, 4.0] {
            do { return try await Session.shared.api.send(job.piece(role, n), upload, role, n) } catch let e as PerchError where e.isConnection {
                try await Task.sleep(for: .seconds(wait))
                await Session.shared.findHome() // perhaps you just left the house
            }
        }
        return try await Session.shared.api.send(job.piece(role, n), upload, role, n)
    }

    // MARK: Leaving the app
    /// Hands ready photos to iOS. It has a short time for this, so it prepares as many as fit.
    func handOver(seconds: Double) async {
        loop?.cancel()
        await loop?.value
        guard allowed, handing == nil else { return }
        let job = Task {
            let until = Date.now.addingTimeInterval(seconds)
            let list = await pending()
            let ready = Set(Stager.waiting().map(\.folder))
            let busy = await Transfers.shared.busy()
            var bytes: Int64 = 0
            var count = busy.count
            let order = list.filter { ready.contains(Stager.folderName($0)) } + list.filter { !ready.contains(Stager.folderName($0)) }
            for asset in order where !busy.contains(Stager.folderName(asset)) {
                if Task.isCancelled || Date.now > until || bytes > 1_500_000_000 || count > 200 { break }
                do {
                    let job = try await Stager.job(for: asset)
                    let answer = try await Session.shared.outsideAPI.begin(job, again: false)
                    if answer.state == "send", let upload = answer.upload, let need = answer.need, answer.partSize == Stager.pieceSize {
                        Transfers.shared.send(job, upload, need, api: Session.shared.outsideAPI, cellular: cellular)
                        bytes += job.bytes
                        count += 1
                    } else {
                        job.remove()
                        if let p = answer.photo { Library.shared.learn([p]) }
                    }
                } catch {
                    do { try note(error, asset) } catch { break }
                }
            }
            withSystem = count
            await Library.shared.saveNow()
        }
        handing = job
        await withTaskCancellationHandler { await job.value } onCancel: { job.cancel() }
        handing = nil
    }
    func transferDone(_ folder: String, photo: RemotePhoto?) {
        Stager.ready(folder)?.remove()
        if let photo { Library.shared.learn([photo]) }
        withSystem = max(0, withSystem - 1)
    }
    func transferFailed(_ folder: String, _ error: PerchError) {
        guard error.status == 415, let job = Stager.ready(folder) else { return } // anything else is simply tried again later
        failures[job.asset] = Failure(id: job.asset, modified: job.modified, why: error.message, at: .now)
        saveFailures()
        job.remove()
    }

    // MARK: When iOS wakes the app
    static let refresh = "app.perch.refresh", backup = "app.perch.backup"
    func schedule() {
        guard on else { return }
        let r = BGAppRefreshTaskRequest(identifier: Self.refresh)
        r.earliestBeginDate = .now.addingTimeInterval(20 * 60)
        try? BGTaskScheduler.shared.submit(r)
        let p = BGProcessingTaskRequest(identifier: Self.backup) // at night on the charger, usually
        p.requiresNetworkConnectivity = true
        p.requiresExternalPower = true
        p.earliestBeginDate = .now.addingTimeInterval(60 * 60)
        try? BGTaskScheduler.shared.submit(p)
    }
    func woken(_ task: BGTask) {
        schedule()
        let work = Task {
            if task is BGProcessingTask {
                inTask = true
                start()
                await loop?.value
                inTask = false
            } else {
                try? await Library.shared.sync()
                await handOver(seconds: 18)
            }
            if !Task.isCancelled { task.setTaskCompleted(success: true) }
        }
        task.expirationHandler = {
            Task { @MainActor in
                work.cancel()
                self.inTask = false
                await self.handOver(seconds: 3)
                task.setTaskCompleted(success: false)
            }
        }
    }
}

/// Uploads that iOS carries on with while the app sleeps.
final class Transfers: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    static let shared = Transfers()
    private let lock = NSLock()
    private var answers: [Int: Data] = [:]
    private var whenDone: (() -> Void)?

    private lazy var session: URLSession = {
        let c = URLSessionConfiguration.background(withIdentifier: "app.perch.uploads")
        c.sessionSendsLaunchEvents = true
        c.isDiscretionary = false
        c.httpMaximumConnectionsPerHost = 3
        c.httpCookieStorage = nil
        c.timeoutIntervalForResource = 2 * 86400
        return URLSession(configuration: c, delegate: self, delegateQueue: nil)
    }()
    func connect() { _ = session }
    func woken(_ done: @escaping () -> Void) {
        lock.withLock { whenDone = done }
        connect()
    }

    func send(_ job: Job, _ upload: String, _ need: [String: [Int]], api: API, cellular: Bool) {
        for (role, pieces) in need {
            for n in pieces {
                var r = api.partRequest(upload, role, n)
                r.allowsCellularAccess = cellular
                let t = session.uploadTask(with: r, fromFile: job.piece(role, n))
                t.taskDescription = job.folder
                t.countOfBytesClientExpectsToSend = Int64(Stager.pieceSize)
                t.resume()
            }
        }
    }
    func busy() async -> Set<String> { Set(await session.allTasks.compactMap(\.taskDescription)) }
    func cancelAll() { Task { await cancelAllAndWait() } }
    func cancelAllAndWait() async { for t in await session.allTasks { t.cancel() } }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        lock.withLock { answers[dataTask.taskIdentifier, default: Data()].append(data) }
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let data = lock.withLock { answers.removeValue(forKey: task.taskIdentifier) } ?? Data()
        guard error == nil, let folder = task.taskDescription else { return }
        do {
            try API.check(data, task.response)
            let answer = try JSONDecoder().decode(BeginAnswer.self, from: data)
            if answer.state == "done" { Task { @MainActor in Backup.shared.transferDone(folder, photo: answer.photo) } }
        } catch let e as PerchError { Task { @MainActor in Backup.shared.transferFailed(folder, e) } } catch {}
    }
    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        let done = lock.withLock { let d = whenDone; whenDone = nil; return d }
        Task { @MainActor in
            await Backup.shared.handOver(seconds: 15) // the next lot
            done?()
        }
    }
}
