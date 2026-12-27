import AVKit
import ImageIO
import Photos
import PhotosUI
import SwiftUI

/// Anything the viewer can show: a photo of yours, or an upload from Files.
enum Media: Identifiable, Hashable {
    case photo(Item), file(FileItem)
    var id: String { switch self { case .photo(let i): i.id; case .file(let f): f.id } }
    var asset: PHAsset? { if case .photo(let i) = self { i.asset } else { nil } }
    var remote: RemotePhoto? { if case .photo(let i) = self { i.remote } else { nil } }
    var item: Item? { if case .photo(let i) = self { i } else { nil } }
    var file: FileItem? { if case .file(let f) = self { f } else { nil } }
    /// Changes when the picture itself changes.
    var version: Int64 { asset?.changedAt ?? 0 }
    var isVideo: Bool { item?.isVideo ?? (file?.kind == "video") }
    var isGif: Bool { asset == nil && (remote?.kind ?? file?.kind) == "gif" }
    /// Width divided by height.
    var ratio: CGFloat {
        let (w, h) = asset.map { ($0.pixelWidth, $0.pixelHeight) } ?? remote.map { ($0.w, $0.h) } ?? file.map { ($0.w, $0.h) } ?? (1, 1)
        return w > 0 && h > 0 ? CGFloat(w) / CGFloat(h) : 1
    }
    var date: Date { item?.date ?? file!.date }
    var isFavorite: Bool { item?.isFavorite ?? file!.fav }
    var tint: Color? { asset == nil ? Color(hex: remote?.color ?? file?.color) : nil }
    var thumbPath: String? { remote.map { "/api/photos/\($0.id)/thumb" } ?? file.map { "/-/thumb/\($0.id).webp" } }
    var fullPath: String? {
        remote.map { $0.kind == "image" ? "/api/photos/\($0.id)/view" : "/api/photos/\($0.id)/file" }
            ?? file.map { $0.kind == "video" ? "/-/watch/\($0.id)" : "/\($0.id).\($0.ext)" }
    }
}

struct ViewerView: View {
    @State var items: [Media]
    @State private var current: String
    @State private var chrome = true
    @State private var info = false
    @State private var stamp = 0
    @State private var deleting = false
    @State private var busy: String?
    @State private var sharing: Sharing?
    @State private var library = Library.shared
    @State private var files = Files.shared
    @Environment(\.dismiss) private var dismiss
    private struct Sharing: Identifiable { let id = UUID(); var things: [Any] }

    init(items: [Media], start: String) { _items = State(initialValue: items); _current = State(initialValue: start) }

    /// The newest version of what's on screen, which may have been backed up or renamed meanwhile.
    private var media: Media? {
        guard let old = items.first(where: { $0.id == current }) else { return nil }
        switch old {
        case .file(let f): return .file(files.items.first { $0.id == f.id } ?? f)
        case .photo(var i):
            let p = i.asset.flatMap { library.photo(for: $0) } ?? i.remote.flatMap { library.remote[$0.id] }
            _ = library.version // look again when the library changes
            if let a = i.asset { i.asset = PHAsset.fetchAssets(withLocalIdentifiers: [a.localIdentifier], options: nil).firstObject ?? a }
            i.remote = p?.isLive == true ? p : nil
            i.outdated = i.asset.map { a in i.remote != nil && library.known[a.localIdentifier]?.modified != a.changedAt } ?? false
            return .photo(i)
        }
    }

    var body: some View {
        NavigationStack {
            Pager(items: items, stamp: stamp, current: $current) { withAnimation(.easeInOut(duration: 0.2)) { chrome.toggle() } }
                .ignoresSafeArea()
                .background(.black, ignoresSafeAreaEdges: .all)
                .overlay(alignment: .top) { if chrome, let media { marks(media).transition(.opacity) } }
                .overlay(alignment: .bottom) { if chrome, items.count > 1, media?.isVideo != true { Filmstrip(items: items, stamp: stamp, current: $current).padding(.bottom, 10).transition(.opacity) } }
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { if let media { bar(media) } }
                .toolbar(chrome ? .visible : .hidden, for: .navigationBar, .bottomBar)
                .statusBarHidden(!chrome)
        }
        .preferredColorScheme(.dark)
        .tint(Session.shared.tint)
        .overlay { if let busy { Working(text: busy) } }
        .overlay(alignment: .bottom) { ToastView().padding(.bottom, 70) }
        .sheet(isPresented: $info) { if let media { InfoView(media: media).presentationDetents([.medium, .large]) } }
        .sheet(item: $sharing) { ShareSheet(things: $0.things).presentationDetents([.medium, .large]) }
    }

    /// What kind of photo this is, and whether it is safe.
    private func marks(_ m: Media) -> some View {
        HStack {
            if m.item?.isLivePhoto == true { mark("Live", "livephoto") }
            if m.isGif { mark("GIF", "square.stack.3d.forward.dottedline") }
            Spacer()
            if let i = m.item { i.isBackedUp ? mark("In Perch", "checkmark.icloud") : mark("Not backed up", "icloud.slash") }
        }
        .padding(.horizontal, 14).padding(.top, 8).allowsHitTesting(false)
    }
    private func mark(_ t: String, _ symbol: String) -> some View {
        Label(t, systemImage: symbol).font(.footnote.weight(.semibold)).foregroundStyle(.white).padding(.horizontal, 10).padding(.vertical, 6).background(.black.opacity(0.55), in: .capsule)
    }

    @ToolbarContentBuilder private func bar(_ m: Media) -> some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) { Button("Close", systemImage: "xmark") { dismiss() } }
        ToolbarItem(placement: .principal) {
            VStack(spacing: 0) {
                Text(m.file?.name ?? m.date.formatted(date: .abbreviated, time: .omitted)).font(.subheadline.bold()).lineLimit(1)
                Text(m.file == nil ? m.date.formatted(date: .omitted, time: .shortened) : m.date.formatted(date: .abbreviated, time: .shortened)).font(.caption2).foregroundStyle(.secondary)
            }
        }
        ToolbarItem(placement: .topBarTrailing) { Button("Info", systemImage: "info.circle") { info = true } }
        ToolbarItemGroup(placement: .bottomBar) {
            Button("Share", systemImage: "square.and.arrow.up") { share(m) }
            Spacer()
            Button { link(m) } label: { HStack(spacing: 6) { Image(systemName: "link"); Text("Copy link") }.font(.subheadline.bold()).foregroundStyle(.white).padding(.horizontal, 6) } // a Label would lose its words here
                .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).accessibilityLabel("Copy link")
            Spacer()
            Button(m.isFavorite ? "Remove from favorites" : "Favorite", systemImage: m.isFavorite ? "heart.fill" : "heart") {
                Task {
                    await attempt {
                        if let i = m.item { try await library.setFavorite([i], !i.isFavorite) } else if let f = m.file { try await files.edit(f, ["fav": !f.fav]) }
                    }
                }
            }
            .contentTransition(.symbolEffect(.replace))
            Spacer()
            Button("Delete", systemImage: "trash", role: .destructive) { deleting = true }
                .confirmationDialog("Delete", isPresented: $deleting) {
                    if let i = m.item { DeleteButtons(items: [i], done: gone) } else if let f = m.file {
                        Button("Delete", role: .destructive) { Task { if await attempt({ try await files.delete([f]) }) { gone([]) } } }
                    }
                } message: { if let i = m.item { DeleteButtons.explain([i]) } else { Text("Its link stops working right away.") } }
        }
    }
    private func gone(_: [Item]) {
        guard let at = items.firstIndex(where: { $0.id == current }) else { return }
        if case .photo(let i) = items[at], let a = i.asset, library.asset(a.localIdentifier) != nil { return } // still on the phone
        if case .photo(var i) = items[at], i.asset != nil, let p = media?.remote { // the phone's copy went, Perch still has it
            i.asset = nil; i.remote = p; i.outdated = false
            items[at] = .photo(i)
            stamp += 1
            return
        }
        if items.count == 1 { return dismiss() }
        let next = items[at + 1 < items.count ? at + 1 : at - 1].id
        items.remove(at: at)
        stamp += 1
        current = next
    }
    private func link(_ m: Media) {
        if let f = m.file { return copy(Session.shared.link(f)) }
        guard let i = m.item else { return }
        Task { await attempt { busy = "Making a link"; defer { busy = nil }; copy(try await publicLink(i)) } }
    }
    private func share(_ m: Media) {
        if let f = m.file, let url = URL(string: Session.shared.link(f)) { sharing = Sharing(things: [url]); return }
        Task {
            await attempt {
                busy = "Getting the original"
                defer { busy = nil }
                let url: URL
                if let a = m.asset { url = try await Pictures.shared.export(a) } else if let p = m.remote { url = try await Pictures.shared.download(p, role: nil) } else { return }
                sharing = Sharing(things: [url])
            }
        }
    }
}

struct ShareSheet: UIViewControllerRepresentable {
    let things: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: things, applicationActivities: nil) }
    func updateUIViewController(_ c: UIActivityViewController, context: Context) {}
}

struct InfoView: View {
    let media: Media
    @State private var name = ""
    var body: some View {
        NavigationStack {
            Form {
                if let f = media.file {
                    Section { TextField("Name", text: $name).onSubmit { Task { await attempt { try await Files.shared.edit(f, ["name": name]) } } } }
                    Section {
                        row("Type", f.ext.uppercased()); row("Size", f.size.bytes); row("Dimensions", "\(f.w) × \(f.h)")
                        if let d = f.duration { row("Length", clock(d)) }
                        row("Uploaded", f.date.formatted(date: .long, time: .shortened)); row("Opened", counted(f.opens, "time"))
                        row("Link", Session.shared.link(f))
                    }
                } else if let i = media.item {
                    Section {
                        row("Taken", i.date.formatted(date: .long, time: .shortened))
                        if let a = i.asset { row("Dimensions", "\(a.pixelWidth) × \(a.pixelHeight)") } else if let p = i.remote { row("Dimensions", "\(p.w) × \(p.h)") }
                        if let d = i.duration { row("Length", clock(d)) }
                        if let p = i.remote { row("Name", "\(p.name).\(p.ext)"); row("Size", p.allBytes.bytes) }
                    }
                    Section("Where it is") {
                        Label(i.asset == nil ? "Not on this iPhone" : "On this iPhone", systemImage: i.asset == nil ? "iphone.slash" : "iphone")
                        if let p = i.remote {
                            Label(i.outdated ? "An older version is in Perch" : "In Perch since \(Date(timeIntervalSince1970: p.added / 1000).formatted(date: .abbreviated, time: .omitted))", systemImage: "checkmark.icloud")
                            Label(p.shared == nil ? "Only you can see it" : "Shared with a link", systemImage: p.shared == nil ? "lock" : "link")
                        } else { Label("Not backed up", systemImage: "icloud.slash") }
                    }
                }
            }
            .navigationTitle("Info").navigationBarTitleDisplayMode(.inline)
        }
        .onAppear { name = media.file?.name ?? "" }
    }
    private func row(_ t: String, _ v: String) -> some View { LabeledContent(t) { Text(v).textSelection(.enabled) } }
}

/// The photos next to this one. Tap one, or slide along to leaf through quickly.
struct Filmstrip: View {
    let items: [Media]
    let stamp: Int
    @Binding var current: String
    @State private var at = 0
    @State private var from: Int?
    var body: some View {
        HStack(spacing: 4) {
            ForEach(-7...7, id: \.self) { step in
                let i = at + step
                if items.indices.contains(i) {
                    Thumb(media: items[i], side: step == 0 ? 50 : 30, height: 44).clipShape(.rect(cornerRadius: 7))
                        .overlay { if step == 0 { RoundedRectangle(cornerRadius: 7).stroke(.white, lineWidth: 2) } }
                        .padding(.horizontal, step == 0 ? 5 : 0).id(items[i].id)
                        .onTapGesture { current = items[i].id }
                } else { Color.clear.frame(width: 30, height: 44) }
            }
        }
        .frame(maxWidth: .infinity).frame(height: 48).clipped().contentShape(.rect)
        .gesture(DragGesture(minimumDistance: 8).onChanged { v in
            if from == nil { from = at }
            let to = min(max(from! - Int(v.translation.width / 22), 0), items.count - 1)
            if to != at { at = to; current = items[to].id }
        }.onEnded { _ in from = nil })
        .sensoryFeedback(.selection, trigger: at)
        .onChange(of: "\(current) \(stamp)", initial: true) {
            if items.indices.contains(at), items[at].id == current { return }
            // Nearly always the one next to it, so look there before going through everything.
            if let near = [at + 1, at - 1].first(where: { items.indices.contains($0) && items[$0].id == current }) ?? items.firstIndex(where: { $0.id == current }) { withAnimation(.snappy(duration: 0.2)) { at = near } }
        }
        .accessibilityHidden(true)
    }
}

// MARK: Pages
/// Swipes between any number of photos. Only the pages next to the current one exist.
struct Pager: UIViewControllerRepresentable {
    let items: [Media]
    /// Goes up when the list changes, which is quicker to compare than thousands of photos.
    let stamp: Int
    @Binding var current: String
    let onTap: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeUIViewController(context: Context) -> UIPageViewController {
        let c = UIPageViewController(transitionStyle: .scroll, navigationOrientation: .horizontal, options: [.interPageSpacing: 24])
        c.dataSource = context.coordinator
        c.delegate = context.coordinator
        c.view.backgroundColor = .clear
        context.coordinator.show(c)
        return c
    }
    func updateUIViewController(_ c: UIPageViewController, context: Context) {
        context.coordinator.take(self)
        context.coordinator.show(c)
    }
    final class Coordinator: NSObject, UIPageViewControllerDataSource, UIPageViewControllerDelegate {
        var parent: Pager
        private var at: [String: Int] = [:]
        init(_ p: Pager) { parent = p; super.init(); index() }
        func take(_ p: Pager) { let same = p.stamp == parent.stamp; parent = p; if !same { index() } }
        private func index() { at = Dictionary(parent.items.enumerated().map { ($1.id, $0) }) { a, _ in a } }
        func page(_ i: Int) -> PageController? { parent.items.indices.contains(i) ? PageController(parent.items[i]) { [weak self] in self?.parent.onTap() } : nil }
        func show(_ c: UIPageViewController) {
            let now = (c.viewControllers?.first as? PageController)?.media
            guard let i = at[parent.current], now?.id != parent.current || (now?.asset == nil) != (parent.items[i].asset == nil), let p = page(i) else { return }
            c.setViewControllers([p], direction: .forward, animated: false)
        }
        func pageViewController(_ c: UIPageViewController, viewControllerBefore v: UIViewController) -> UIViewController? { at[(v as! PageController).media.id].flatMap { page($0 - 1) } }
        func pageViewController(_ c: UIPageViewController, viewControllerAfter v: UIViewController) -> UIViewController? { at[(v as! PageController).media.id].flatMap { page($0 + 1) } }
        func pageViewController(_ c: UIPageViewController, didFinishAnimating: Bool, previousViewControllers: [UIViewController], transitionCompleted done: Bool) {
            if done, let p = c.viewControllers?.first as? PageController { parent.current = p.media.id }
        }
    }
}

final class PageController: UIViewController, UIScrollViewDelegate {
    let media: Media
    private let onTap: () -> Void
    private let scroll = UIScrollView()
    private let picture = UIImageView()
    private var live: PHLivePhotoView?
    private var player: AVPlayerViewController?
    private var loading: Task<Void, Never>?
    private var visible = false

    init(_ m: Media, onTap: @escaping () -> Void) { media = m; self.onTap = onTap; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { fatalError() }
    deinit { loading?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        scroll.frame = view.bounds
        scroll.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        scroll.delegate = self
        scroll.maximumZoomScale = media.isVideo ? 1 : 6
        scroll.showsVerticalScrollIndicator = false
        scroll.showsHorizontalScrollIndicator = false
        scroll.contentInsetAdjustmentBehavior = .never
        picture.contentMode = .scaleAspectFit
        picture.isAccessibilityElement = true
        picture.accessibilityLabel = media.isVideo ? "Video" : "Photo"
        scroll.addSubview(picture)
        view.addSubview(scroll)
        let double = UITapGestureRecognizer(target: self, action: #selector(zoom))
        double.numberOfTapsRequired = 2
        let single = UITapGestureRecognizer(target: self, action: #selector(tap))
        single.require(toFail: double)
        view.addGestureRecognizer(double)
        if !media.isVideo { view.addGestureRecognizer(single) }
        loading = Task { [weak self] in await self?.load() }
    }
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        if scroll.zoomScale == 1 { picture.frame = scroll.bounds; live?.frame = picture.bounds; scroll.contentSize = scroll.bounds.size }
    }
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        visible = true
        if media.isVideo { Task { await play() } } else if media.item?.isLivePhoto == true { Task { await loadLive() } }
    }
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        visible = false
        player?.player?.pause()
        scroll.setZoomScale(1, animated: false)
    }

    private func load() async {
        if let a = media.asset {
            for await i in Pictures.shared.full(a) { picture.image = i }
            return
        }
        if let t = media.thumbPath { picture.image = await Pictures.shared.thumb(path: t) }
        guard !media.isVideo, let path = media.fullPath, !Task.isCancelled else { return }
        if media.isGif {
            let api = Session.shared.api
            guard let data = try? await api.data(api.request("GET", path)) else { return }
            _ = CGAnimateImageDataWithBlock(data as CFData, nil) { [weak self] _, frame, stop in
                guard let self else { stop.pointee = true; return }
                self.picture.image = UIImage(cgImage: frame)
            }
        } else if let i = await Pictures.shared.remote(path, side: 3200) { picture.image = i }
    }

    // Videos
    private func play() async {
        if player == nil {
            var item: AVPlayerItem?
            if let a = media.asset {
                let o = PHVideoRequestOptions()
                o.isNetworkAccessAllowed = true
                o.deliveryMode = .automatic
                item = await once { done in PHImageManager.default().requestPlayerItem(forVideo: a, options: o) { i, _ in done(i) } }
            } else if let path = media.fullPath {
                let api = Session.shared.api
                item = AVPlayerItem(asset: AVURLAsset(url: api.url(path), options: ["AVURLAssetHTTPHeaderFieldsKey": api.headers]))
            }
            guard let item, player == nil else { return }
            let p = AVPlayerViewController()
            p.player = AVPlayer(playerItem: item)
            p.view.backgroundColor = .clear
            p.view.frame = view.bounds
            p.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            addChild(p)
            view.addSubview(p.view)
            p.didMove(toParent: self)
            player = p
        }
        guard visible else { return }
        try? AVAudioSession.sharedInstance().setCategory(.playback)
        player?.player?.play()
    }

    // Live Photos: press and hold to play
    private func loadLive() async {
        guard live == nil else { return }
        var photo: PHLivePhoto?
        if let a = media.asset {
            let o = PHLivePhotoRequestOptions()
            o.isNetworkAccessAllowed = true
            o.deliveryMode = .highQualityFormat
            photo = await once { done in PHImageManager.default().requestLivePhoto(for: a, targetSize: CGSize(width: 2400, height: 2400), contentMode: .aspectFit, options: o) { p, _ in done(p) } }
        } else if let p = media.remote {
            try? await Task.sleep(for: .seconds(0.7)) // not while someone is flicking past
            guard visible, let still = try? await Pictures.shared.download(p, role: nil), let clip = try? await Pictures.shared.download(p, role: "live") else { return }
            photo = await once { done in
                PHLivePhoto.request(withResourceFileURLs: [still, clip], placeholderImage: nil, targetSize: .zero, contentMode: .aspectFit) { p, info in
                    if (info[PHLivePhotoInfoIsDegradedKey] as? Bool) != true { done(p) }
                }
            }
            for f in [still, clip] { try? FileManager.default.removeItem(at: f.deletingLastPathComponent()) }
        }
        guard let photo, live == nil else { return }
        let v = PHLivePhotoView(frame: picture.bounds)
        v.contentMode = .scaleAspectFit
        v.livePhoto = photo
        picture.isUserInteractionEnabled = true
        picture.addSubview(v)
        live = v
        if visible { v.startPlayback(with: .hint) }
    }

    @objc private func tap() { onTap() }
    @objc private func zoom(_ g: UITapGestureRecognizer) {
        guard !media.isVideo else { return }
        if scroll.zoomScale > 1 { return scroll.setZoomScale(1, animated: true) }
        let p = g.location(in: picture)
        let s = CGSize(width: scroll.bounds.width / 2.5, height: scroll.bounds.height / 2.5)
        scroll.zoom(to: CGRect(x: p.x - s.width / 2, y: p.y - s.height / 2, width: s.width, height: s.height), animated: true)
    }
    func viewForZooming(in s: UIScrollView) -> UIView? { media.isVideo ? nil : picture }
}

/// Waits for the first answer. iOS sometimes calls back more than once, which would otherwise crash the app.
func once<T>(_ ask: (@escaping (T?) -> Void) -> Void) async -> T? {
    await withCheckedContinuation { go in
        let lock = NSLock()
        var said = false
        ask { value in
            let first = lock.withLock { defer { said = true }; return !said }
            if first { go.resume(returning: value) }
        }
    }
}
