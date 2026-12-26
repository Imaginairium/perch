import Photos
import SwiftUI

/// Every photo once, wherever it is: on this iPhone, in Perch, or both.
struct Item: Identifiable, Hashable {
    let id: String
    var asset: PHAsset?
    var remote: RemotePhoto?
    /// The phone's version changed after it was backed up.
    var outdated = false

    var date: Date { asset?.creationDate ?? remote?.date ?? .distantPast }
    var isVideo: Bool { asset.map { $0.mediaType == .video } ?? (remote?.kind == "video") }
    var isLivePhoto: Bool { asset.map { $0.mediaSubtypes.contains(.photoLive) } ?? (remote?.has("live") ?? false) }
    var duration: Double? { isVideo ? asset?.duration ?? remote?.duration : nil }
    var isFavorite: Bool { asset?.isFavorite ?? remote?.fav ?? false }
    var isBackedUp: Bool { remote != nil && !outdated }
    static func == (a: Item, b: Item) -> Bool { a.id == b.id && a.outdated == b.outdated && a.remote == b.remote && a.isFavorite == b.isFavorite && a.asset?.modificationDate == b.asset?.modificationDate }
    func hash(into h: inout Hasher) { h.combine(id) }
}
struct Month: Identifiable, Equatable { var id: Int; var title: String; var items: [Item] }

enum Filter: String, CaseIterable, Identifiable {
    case all = "All photos", favorites = "Favorites", videos = "Videos", live = "Live Photos", waiting = "Not backed up", cloud = "Only in Perch"
    var id: String { rawValue }
    var symbol: String {
        switch self {
        case .all: "photo.on.rectangle"
        case .favorites: "heart"
        case .videos: "video"
        case .live: "livephoto"
        case .waiting: "icloud.and.arrow.up"
        case .cloud: "cloud"
        }
    }
    func takes(_ i: Item) -> Bool {
        switch self {
        case .all: true
        case .favorites: i.isFavorite
        case .videos: i.isVideo
        case .live: i.isLivePhoto
        case .waiting: i.asset != nil && !i.isBackedUp
        case .cloud: i.asset == nil
        }
    }
}

/// The phone's camera roll and the server's list, side by side.
@MainActor @Observable final class Library: NSObject, PHPhotoLibraryChangeObserver {
    static let shared = Library()

    private(set) var access = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    private(set) var months: [Month] = []
    private(set) var loaded = false
    var filter = Filter.all { didSet { rebuild(now: true) } }

    @ObservationIgnored private(set) var assets = PHFetchResult<PHAsset>()
    @ObservationIgnored private(set) var remote: [String: RemotePhoto] = [:]
    /// Phone photo -> what the server knows about it, including ones you deleted from Perch.
    @ObservationIgnored private(set) var known: [String: (id: String, modified: Int64)] = [:]
    @ObservationIgnored private var cursor = 0
    @ObservationIgnored private var round = 0
    @ObservationIgnored private var missed = false
    @ObservationIgnored private var building: Task<Void, Never>?
    @ObservationIgnored private var saving: Task<Void, Never>?
    @ObservationIgnored private var syncing: Task<Void, Error>?
    @ObservationIgnored private var observing = false
    @ObservationIgnored private var reading: Task<Void, Never>?
    private(set) var trash: [RemotePhoto] = []
    /// Everything the server has from the phone's camera roll, newest first. Files shows these next to the uploads.
    @ObservationIgnored private(set) var inPerch: [Item] = []
    /// Goes up when inPerch changes, so views needn't compare thousands of photos.
    private(set) var inPerchVersion = 0
    private(set) var remoteCount = 0
    private(set) var remoteBytes: Int64 = 0

    private struct Saved: Codable { var cursor: Int; var photos: [RemotePhoto] }
    private nonisolated static var file: URL { Folder.support.appendingPathComponent("photos.json") }

    override private init() {
        super.init()
        reading = Task { // off the main thread, so a big library doesn't hold up the start
            let saved = await Task.detached(priority: .userInitiated) { (try? Data(contentsOf: Self.file)).flatMap { try? JSONDecoder().decode(Saved.self, from: $0) } }.value
            if let saved, Session.shared.account != nil {
                cursor = saved.cursor
                take(saved.photos)
            }
            fetch()
        }
    }

    /// Waits until what the app remembered from last time has been read.
    func ready() async { await reading?.value }

    // MARK: The phone
    var canRead: Bool { access == .authorized || access == .limited }
    func askAccess() async {
        access = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
        fetch()
    }
    func checkAccess() {
        let now = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        if now != access { access = now; fetch() }
    }
    private func fetch() {
        if canRead {
            if !observing { PHPhotoLibrary.shared().register(self); observing = true }
            let o = PHFetchOptions()
            o.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
            o.includeAssetSourceTypes = [.typeUserLibrary]
            assets = PHAsset.fetchAssets(with: o)
        }
        rebuild(now: true)
    }
    nonisolated func photoLibraryDidChange(_ change: PHChange) {
        Task { @MainActor in
            guard let details = change.changeDetails(for: self.assets) else { return }
            self.assets = details.fetchResultAfterChanges
            self.rebuild()
            Backup.shared.start()
        }
    }
    func asset(_ id: String) -> PHAsset? { PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject }

    // MARK: The server
    func sync() async throws {
        if let syncing { return try await syncing.value }
        let job = Task {
            await ready()
            var more = true
            while more {
                let news = try await Session.shared.api.photos(since: cursor)
                if news.reset { remote = [:]; known = [:] }
                take(news.photos)
                cursor = news.cursor
                more = news.more
                rebuild()
            }
            save()
        }
        syncing = job
        defer { syncing = nil }
        try await job.value
    }
    /// Something the server just told us. The next sync brings the same again, which does no harm.
    func learn(_ photos: [RemotePhoto]) {
        take(photos)
        rebuild()
        save()
    }
    private func take(_ photos: [RemotePhoto]) {
        guard !photos.isEmpty else { return }
        for p in photos {
            remote[p.id]?.assets.forEach { if known[$0.asset]?.id == p.id { known[$0.asset] = nil } }
            remote[p.id] = p
            for a in p.assets { known[a.asset] = (p.id, a.modified) }
        }
    }
    func forgetServer() {
        cursor = 0
        remote = [:]
        known = [:]
        trash = []
        remoteCount = 0
        remoteBytes = 0
        saving?.cancel()
        try? FileManager.default.removeItem(at: Self.file)
        rebuild(now: true)
    }
    private func save() {
        saving?.cancel()
        saving = Task {
            try? await Task.sleep(for: .seconds(1))
            if !Task.isCancelled { await saveNow() }
        }
    }
    func saveNow() async {
        guard Session.shared.account != nil else { return }
        let s = Saved(cursor: cursor, photos: Array(remote.values))
        await Task.detached { try? JSONEncoder().encode(s).write(to: Self.file, options: .atomic) }.value
    }
    func photo(for asset: PHAsset) -> RemotePhoto? { known[asset.localIdentifier].flatMap { remote[$0.id] } }

    // MARK: Side by side
    /// While thousands of photos arrive, the grid is only put together again about once a second.
    private func rebuild(now: Bool = false) {
        if now { building?.cancel(); building = nil }
        guard building == nil else { missed = true; return }
        round += 1
        let mine = round
        building = Task {
            if !now { try? await Task.sleep(for: .seconds(remote.count + assets.count > 5000 ? 3 : 1)) }
            if Task.isCancelled { return }
            missed = false // whatever changes from here on needs another round
            let (a, r, k, f, old) = (assets, remote, known, filter, months)
            let before = inPerch
            let next = await Task.detached(priority: .userInitiated) {
                let alive = r.values.filter(\.isLive)
                let built = Self.build(a, r, k, f)
                let there = alive.map { Item(id: $0.id, remote: $0) }.sorted { $0.date > $1.date }
                return (months: built == old ? nil : built, there: there == before ? nil : there, count: alive.count, bytes: alive.reduce(Int64(0)) { $0 + $1.allBytes },
                        trash: r.values.filter { $0.deleted != nil && !$0.purged }.sorted { $0.deleted! > $1.deleted! })
            }.value
            if mine != round { return } // a newer one took over
            building = nil
            remoteCount = next.count
            if let t = next.there { inPerch = t; inPerchVersion += 1 }
            remoteBytes = next.bytes
            if trash != next.trash { trash = next.trash }
            if let m = next.months {
                // Working out where thousands of tiles move to would make scrolling stutter.
                if next.count + a.count < 3000 { withAnimation(.snappy(duration: 0.35)) { months = m } } else { months = m }
            }
            loaded = true
            if missed { rebuild() }
        }
    }
    private nonisolated static func build(_ assets: PHFetchResult<PHAsset>, _ remote: [String: RemotePhoto], _ known: [String: (id: String, modified: Int64)], _ filter: Filter) -> [Month] {
        var here = Set<String>()
        var list: [Item] = []
        list.reserveCapacity(assets.count)
        assets.enumerateObjects { asset, _, _ in
            let k = known[asset.localIdentifier]
            let p = k.flatMap { remote[$0.id] }
            if let p { here.insert(p.id) }
            let live = p?.isLive == true ? p : nil
            let item = Item(id: asset.localIdentifier, asset: asset, remote: live, outdated: live != nil && k!.modified != asset.changedAt)
            if filter.takes(item) { list.append(item) }
        }
        for p in remote.values where p.isLive && !here.contains(p.id) {
            let item = Item(id: p.id, remote: p)
            if filter.takes(item) { list.append(item) }
        }
        let dated = list.map { ($0, $0.date) }.sorted { $0.1 > $1.1 }
        let calendar = Calendar.current
        let year = calendar.component(.year, from: .now)
        var months: [Month] = []
        var bounds: DateInterval?
        for (item, date) in dated {
            if let b = bounds, b.contains(date), date < b.end { months[months.count - 1].items.append(item); continue }
            bounds = calendar.dateInterval(of: .month, for: date)
            let c = calendar.dateComponents([.year, .month], from: date)
            let title = c.year == year ? date.formatted(.dateTime.month(.wide)) : date.formatted(.dateTime.month(.wide).year())
            months.append(Month(id: c.year! * 100 + c.month!, title: title, items: [item]))
        }
        return months
    }

    // MARK: Changes you make
    func setFavorite(_ items: [Item], _ on: Bool) async throws {
        let mine = items.compactMap(\.asset).filter { $0.canPerform(.properties) && $0.isFavorite != on }
        if !mine.isEmpty {
            try await PHPhotoLibrary.shared().performChanges { mine.forEach { PHAssetChangeRequest(for: $0).isFavorite = on } }
        }
        for p in items.compactMap(\.remote) where p.fav != on {
            let new: RemotePhoto = try await Session.shared.api.call("PATCH", "/api/photos/\(p.id)", ["fav": on])
            learn([new])
        }
    }
    func deleteFromPhone(_ assets: [PHAsset]) async throws {
        guard !assets.isEmpty else { return }
        do {
            try await PHPhotoLibrary.shared().performChanges { PHAssetChangeRequest.deleteAssets(assets as NSArray) }
        } catch let e as PHPhotosError where e.code == .userCancelled { throw CancellationError() }
    }
    func deleteFromPerch(_ photos: [RemotePhoto]) async throws { try await ask("delete", photos.map(\.id)) }
    func restore(_ photos: [RemotePhoto]) async throws { try await ask("restore", photos.map(\.id)) }
    func erase(_ photos: [RemotePhoto]) async throws { try await ask("erase", photos.map(\.id)) }
    private func ask(_ what: String, _ ids: [String]) async throws {
        guard !ids.isEmpty else { return }
        try await Session.shared.api.tell("POST", "/api/photos/\(what)", ["ids": ids])
        try await sync()
        rebuild(now: true)
    }

    /// Puts photos from Perch back in the camera roll, Live Photos included.
    func saveToPhone(_ photos: [RemotePhoto], progress: @escaping (Int) -> Void) async throws {
        for (n, p) in photos.enumerated() {
            progress(n)
            let main = try await Pictures.shared.download(p, role: nil)
            let live = p.has("live") ? try await Pictures.shared.download(p, role: "live") : nil
            defer { for f in [main, live] { if let f { try? FileManager.default.removeItem(at: f) } } }
            try await PHPhotoLibrary.shared().performChanges {
                let r = PHAssetCreationRequest.forAsset()
                let o = PHAssetResourceCreationOptions()
                o.originalFilename = "\(p.name).\(p.ext)"
                r.addResource(with: p.kind == "video" ? .video : .photo, fileURL: main, options: o)
                if let live { r.addResource(with: .pairedVideo, fileURL: live, options: nil) }
                r.creationDate = p.date
                r.isFavorite = p.fav
            }
        }
    }
}

extension PHAsset {
    var changedAt: Int64 { (modificationDate ?? creationDate ?? .distantPast).ms }
}
