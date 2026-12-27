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

/// One line of the grid. Working these out ahead keeps scrolling smooth, however many photos there are.
struct Row: Identifiable, Equatable {
    enum Kind: Equatable { case day(String, Int), mosaic, line }
    let id: String
    let kind: Kind
    let items: [Item]

    static func dayID(_ date: Date) -> String {
        let c = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return "day\(c.year! * 10000 + c.month! * 100 + c.day!)"
    }
    /// A heading for each day, then its photos. With three in a row, a day opens with a big one.
    static func layout(_ items: [Item], _ n: Int) -> [Row] {
        let calendar = Calendar.current
        let year = calendar.component(.year, from: .now)
        var rows: [Row] = []
        var from = 0
        while from < items.count {
            let date = items[from].date
            let bounds = calendar.dateInterval(of: .day, for: date)
            var to = from + 1
            while to < items.count, let b = bounds, items[to].date >= b.start { to += 1 }
            let title = calendar.isDateInToday(date) ? "Today" : calendar.isDateInYesterday(date) ? "Yesterday"
                : calendar.component(.year, from: date) == year ? date.formatted(.dateTime.weekday(.wide).day().month(.wide)) : date.formatted(.dateTime.day().month(.wide).year())
            let day = Array(items[from..<to])
            rows.append(Row(id: dayID(date), kind: .day(title, day.count), items: day))
            var at = 0
            if n == 3, day.count >= 3 { rows.append(Row(id: "big \(day[0].id)", kind: .mosaic, items: Array(day[0..<3]))); at = 3 }
            while at < day.count {
                let end = min(at + n, day.count)
                rows.append(Row(id: "row \(day[at].id)", kind: .line, items: Array(day[at..<end])))
                at = end
            }
            from = to
        }
        return rows
    }
}

/// Groups that fill themselves.
enum Filter: String, CaseIterable, Identifiable {
    case favorites = "Favorites", videos = "Videos", live = "Live Photos", screenshots = "Screenshots", panoramas = "Panoramas", gifs = "GIFs"
    case cloud = "Only in Perch", waiting = "Not backed up", shared = "Shared with a link"
    static let albums: [Filter] = [.favorites, .videos, .live, .screenshots, .panoramas, .gifs]
    static let lists: [Filter] = [.cloud, .waiting, .shared]
    var id: String { rawValue }
    var symbol: String {
        switch self {
        case .favorites: "heart"
        case .videos: "video"
        case .live: "livephoto"
        case .screenshots: "camera.viewfinder"
        case .panoramas: "pano"
        case .gifs: "square.stack.3d.forward.dottedline"
        case .waiting: "icloud.and.arrow.up"
        case .cloud: "cloud"
        case .shared: "link"
        }
    }
    func takes(_ i: Item) -> Bool {
        switch self {
        case .favorites: i.isFavorite
        case .videos: i.isVideo
        case .live: i.isLivePhoto
        case .screenshots: i.asset.map { $0.mediaSubtypes.contains(.photoScreenshot) } ?? i.remote?.isScreenshot ?? false
        case .panoramas: i.asset.map { $0.mediaSubtypes.contains(.photoPanorama) } ?? i.remote?.isWide ?? false
        case .gifs: i.remote?.kind == "gif" || i.asset?.playbackStyle == .imageAnimated
        case .waiting: i.asset != nil && !i.isBackedUp
        case .cloud: i.asset == nil
        case .shared: i.remote?.shared != nil
        }
    }
}
struct Shelf { var count = 0; var cover: Item? }
/// Photos from today's date in an earlier year.
struct Memory: Identifiable { var id: Int; var items: [Item] }

/// The phone's camera roll and the server's list, side by side.
@MainActor @Observable final class Library: NSObject, PHPhotoLibraryChangeObserver {
    static let shared = Library()

    private(set) var access = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    /// Every photo, newest first. Views follow the version, because comparing thousands of photos takes time.
    var all: [Item] { _ = version; return everything }
    @ObservationIgnored private var everything: [Item] = []
    private(set) var version = 0
    private(set) var months: [Month] = []
    private(set) var shelves: [Filter: Shelf] = [:]
    private(set) var memories: [Memory] = []
    private(set) var phoneCount = 0
    private(set) var phoneSafe = 0
    private(set) var phoneVideos = 0
    private(set) var safeVideos = 0
    /// How much of this iPhone is in Perch, from 0 to 1. Videos only count when they are backed up too.
    func safePart(videos: Bool) -> Double? {
        let all = phoneCount - (videos ? 0 : phoneVideos), safe = phoneSafe - (videos ? 0 : safeVideos)
        return all > 0 ? Double(safe) / Double(all) : nil
    }
    private(set) var loaded = false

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
            let (a, r, k, old) = (assets, remote, known, all)
            let before = inPerch
            let next = await Task.detached(priority: .userInitiated) {
                let alive = r.values.filter(\.isLive)
                let built = Self.build(a, r, k)
                let there = alive.map { Item(id: $0.id, remote: $0) }.sorted { $0.date > $1.date }
                return (built: built == old ? nil : Self.sort(built), there: there == before ? nil : there, count: alive.count, bytes: alive.reduce(Int64(0)) { $0 + $1.allBytes },
                        trash: r.values.filter { $0.deleted != nil && !$0.purged }.sorted { $0.deleted! > $1.deleted! })
            }.value
            if mine != round { return } // a newer one took over
            building = nil
            remoteCount = next.count
            if let t = next.there { inPerch = t; inPerchVersion += 1 }
            remoteBytes = next.bytes
            if trash != next.trash { trash = next.trash }
            if let b = next.built {
                everything = b.all
                // Working out where thousands of tiles move to would make scrolling stutter.
                withAnimation(b.all.count < 3000 ? .snappy(duration: 0.35) : nil) {
                    version += 1
                    months = b.months
                    shelves = b.shelves
                    memories = b.memories
                    phoneCount = b.phone
                    phoneSafe = b.safe
                    phoneVideos = b.videos
                    safeVideos = b.safeVideos
                }
            }
            loaded = true
            if missed { rebuild() }
        }
    }
    /// Puts what just arrived on screen without the usual second of waiting.
    func catchUp() async {
        if building != nil { rebuild(now: true) }
        await building?.value
    }
    private nonisolated static func build(_ assets: PHFetchResult<PHAsset>, _ remote: [String: RemotePhoto], _ known: [String: (id: String, modified: Int64)]) -> [Item] {
        var here = Set<String>()
        var list: [Item] = []
        list.reserveCapacity(assets.count + remote.count)
        assets.enumerateObjects { asset, _, _ in
            let k = known[asset.localIdentifier]
            let p = k.flatMap { remote[$0.id] }
            if let p { here.insert(p.id) }
            let live = p?.isLive == true ? p : nil
            list.append(Item(id: asset.localIdentifier, asset: asset, remote: live, outdated: live != nil && k!.modified != asset.changedAt))
        }
        for p in remote.values where p.isLive && !here.contains(p.id) { list.append(Item(id: p.id, remote: p)) }
        var dated: [(item: Item, date: Date)] = list.map { ($0, $0.date) } // reading a date is slow, so only once each
        dated.sort { a, b in
            if a.date == b.date { return a.item.id < b.item.id }
            return a.date > b.date
        }
        return dated.map(\.item)
    }
    private struct Sorted { var all: [Item]; var months: [Month] = []; var shelves: [Filter: Shelf] = [:]; var memories: [Memory] = []; var phone = 0; var safe = 0; var videos = 0; var safeVideos = 0 }
    /// Everything the pages show, worked out in one pass.
    private nonisolated static func sort(_ all: [Item]) -> Sorted {
        var out = Sorted(all: all)
        let calendar = Calendar.current
        let today = calendar.dateComponents([.year, .month, .day], from: .now)
        var bounds: DateInterval?
        for item in all {
            let date = item.date
            if item.asset != nil {
                let safe = item.isBackedUp ? 1 : 0
                out.phone += 1
                out.safe += safe
                if item.isVideo { out.videos += 1; out.safeVideos += safe }
            }
            for f in Filter.allCases where f.takes(item) {
                out.shelves[f, default: Shelf(cover: item)].count += 1
            }
            if let b = bounds, date >= b.start, date < b.end { out.months[out.months.count - 1].items.append(item) } else {
                bounds = calendar.dateInterval(of: .month, for: date)
                let c = calendar.dateComponents([.year, .month], from: date)
                out.months.append(Month(id: c.year! * 100 + c.month!, title: date.formatted(.dateTime.month(.wide).year()), items: [item]))
            }
            if out.months.last!.id % 100 == today.month, calendar.component(.day, from: date) == today.day {
                let ago = today.year! - out.months.last!.id / 100
                if ago > 0 { if out.memories.last?.id == ago { out.memories[out.memories.count - 1].items.append(item) } else { out.memories.append(Memory(id: ago, items: [item])) } }
            }
        }
        return out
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
