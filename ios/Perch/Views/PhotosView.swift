import ImageIO
import Photos
import SwiftUI

struct PhotosView: View {
    enum Scale: String, CaseIterable { case years = "Years", months = "Months", all = "All" }
    @State private var library = Library.shared
    @State private var scale = Scale.all
    @State private var goal: String?
    @State private var settings = false
    @State private var picking = false

    var body: some View {
        NavigationStack {
            Group {
                if library.all.isEmpty { empty } else if scale == .all {
                    Gallery(source: .all, goal: $goal, picking: $picking) {
                        VStack(alignment: .leading, spacing: 14) {
                            Text("\(counted(library.all.count, "item")), \(library.remoteCount.formatted()) in Perch").font(.subheadline).foregroundStyle(.secondary)
                            BackupStrip()
                            if library.access == .limited { Limited() }
                        }
                    }
                } else { covers }
            }
            .navigationTitle("Photos")
            .toolbar {
                if !picking {
                    ToolbarItem(placement: .topBarTrailing) { NavigationLink { SearchView() } label: { Label("Search", systemImage: "magnifyingglass") }.disabled(library.all.isEmpty) }
                    ToolbarItem(placement: .topBarTrailing) { Button("Settings", systemImage: "gearshape") { settings = true } }
                }
            }
            .overlay(alignment: .bottom) {
                if !library.all.isEmpty, !picking {
                    Picker("Show", selection: $scale.animation(.snappy)) { ForEach(Scale.allCases, id: \.self) { Text($0.rawValue) } }
                        .pickerStyle(.segmented).frame(width: 250).padding(4).background(.regularMaterial, in: .capsule).shadow(color: .black.opacity(0.14), radius: 10, y: 4).padding(.bottom, 10)
                }
            }
            .sheet(isPresented: $settings) { SettingsView() }
        }
    }

    /// Years and months, each with one of its photos. A tap goes there.
    private var covers: some View {
        ScrollView {
            LazyVStack(spacing: 14) {
                if scale == .months {
                    ForEach(library.months) { m in cover(m.title, m.items.count, m.items[0], height: 190) { open(m.items[0]) } }
                } else {
                    ForEach(years) { y in cover(y.title, y.count, y.cover, height: 230) { withAnimation(.snappy) { scale = .months } } }
                }
            }
            .padding(.horizontal, 16).padding(.top, 6).padding(.bottom, 80)
        }
        .transition(.opacity)
    }
    private struct Year: Identifiable { var id: Int; var count: Int; var cover: Item; var title: String { String(id) } }
    private var years: [Year] {
        var out: [Year] = []
        for m in library.months { if out.last?.id == m.id / 100 { out[out.count - 1].count += m.items.count } else { out.append(Year(id: m.id / 100, count: m.items.count, cover: m.items[0])) } }
        return out
    }
    private func cover(_ title: String, _ count: Int, _ item: Item, height: CGFloat, _ go: @escaping () -> Void) -> some View {
        Button(action: go) { Cover(item: item, height: height) { Text(title).font(.title2.bold()); Spacer(); Text(count.formatted()).font(.subheadline) } }.buttonStyle(Press()).accessibilityLabel("\(title), \(counted(count, "item"))")
    }
    private func open(_ i: Item) { goal = Row.dayID(i.date); withAnimation(.snappy) { scale = .all } }

    @ViewBuilder private var empty: some View {
        if !library.loaded { ProgressView() } else if library.access == .notDetermined {
            ContentUnavailableView { Label("Your photos", systemImage: "photo.on.rectangle.angled") } description: { Text("Perch shows the photos on this iPhone next to the ones on your server.") } actions: {
                Button("Allow access to photos") { Task { await library.askAccess(); Backup.shared.start() } }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule)
            }
        } else if !library.canRead {
            ContentUnavailableView { Label("No access to photos", systemImage: "lock") } description: { Text("Allow it under Settings → Apps → Perch → Photos.") } actions: { Button("Open Settings", action: openSettings).buttonStyle(.bordered) }
        } else { ContentUnavailableView("No photos yet", systemImage: "photo.on.rectangle") }
    }
}

/// A picture with words along the bottom.
struct Cover<Words: View>: View {
    let item: Item?
    let height: CGFloat
    @ViewBuilder let words: Words
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .bottom) {
                if let item { Thumb(media: .photo(item), side: g.size.width, height: height) } else { Color(.secondarySystemBackground) }
                LinearGradient(colors: [.clear, .black.opacity(0.65)], startPoint: .center, endPoint: .bottom)
                HStack(alignment: .firstTextBaseline, spacing: 8) { words }.foregroundStyle(.white).padding(14)
            }
        }
        .frame(height: height).clipShape(.rect(cornerRadius: 22)).contentShape(.rect)
    }
}

/// Shows on the Photos page while there is something to say about the backup.
struct BackupStrip: View {
    @State private var backup = Backup.shared
    var body: some View {
        switch backup.state {
        case .running:
            strip("icloud.and.arrow.up", Session.shared.isHome ? "Backing up at home" : "Backing up", "\(backup.left.formatted()) left") {
                ProgressView(value: Double(backup.sent), total: Double(max(1, backup.sent + backup.left)))
            }
        case .waiting(let why): strip("pause.circle", why, backup.left > 0 ? "\(backup.left.formatted()) left" : "") { EmptyView() }
        default: EmptyView()
        }
    }
    private func strip(_ symbol: String, _ title: String, _ end: String, @ViewBuilder _ more: () -> some View) -> some View {
        HStack(spacing: 12) {
            Image(systemName: symbol).font(.title3.weight(.semibold)).foregroundStyle(Session.shared.tint).symbolEffect(.pulse, isActive: backup.state == .running)
            VStack(alignment: .leading, spacing: 7) {
                HStack(alignment: .firstTextBaseline) { Text(title); Spacer(minLength: 8); Text(end).foregroundStyle(.secondary).monospacedDigit().contentTransition(.numericText()) }.font(.subheadline.weight(.semibold))
                more()
            }
        }
        .padding(14).background(Session.shared.tint.opacity(0.12), in: .rect(cornerRadius: 18)).animation(.snappy, value: backup.left)
    }
}

/// Which photos a grid shows.
enum Source: Hashable, Sendable { case all, filter(Filter), memory(Int), search(String) }

/// Any set of photos as a grid, with everything you can do to them.
struct Gallery<Top: View>: View {
    let source: Source
    @Binding var goal: String?
    @Binding var picking: Bool
    @ViewBuilder let top: Top

    @State private var library = Library.shared
    @AppStorage("columns") private var columns = 3
    @State private var rows: [Row]?
    @State private var items: [Item] = []
    @State private var picked: Set<String> = []
    @State private var open: Opened?
    @State private var deleting: [Item]?
    @State private var busy: String?
    @State private var wide = false
    @Namespace private var space
    /// The list as it was when a photo was opened, so it is only put together once.
    private struct Opened: Identifiable { let id: String; let items: [Media] }
    private struct Need: Equatable { var source: Source; var version: Int; var n: Int }
    private var n: Int { wide ? columns + 3 : columns }
    private var chosen: [Item] { items.filter { picked.contains($0.id) } }
    private let gap: CGFloat = 4

    var body: some View {
        GeometryReader { g in
            let side = max(1, (g.size.width - 24 - CGFloat(n - 1) * gap) / CGFloat(n))
            ScrollViewReader { reader in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: gap) {
                        top.padding(.horizontal, 4).padding(.bottom, 4)
                        ForEach(rows ?? []) { row($0, side) }
                    }
                    .padding(.horizontal, 12).padding(.bottom, 80)
                }
                .refreshable { await attempt { try await library.sync(); Backup.shared.start() } }
                .onChange(of: rows == nil, initial: true) { jump(reader) }
                .onChange(of: goal) { jump(reader) }
            }
            .overlay { if rows?.isEmpty == true { ContentUnavailableView(nothing, systemImage: "photo.on.rectangle") } }
            .simultaneousGesture(MagnifyGesture().onEnded { v in
                if v.magnification > 1.15 { columns = max(2, columns - 1) }
                if v.magnification < 0.87 { columns = min(6, columns + 1) }
            })
            .onChange(of: g.size.width > 700, initial: true) { _, w in wide = w }
        }
        .task(id: Need(source: source, version: library.version, n: n)) { await lay() }
        .toolbar { bar }
        .toolbar(picking ? .hidden : .automatic, for: .tabBar)
        .confirmationDialog("Delete", isPresented: .init(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), presenting: deleting) { DeleteButtons(items: $0) { _ in stop() } } message: { DeleteButtons.explain($0) }
        .fullScreenCover(item: $open) { o in ViewerView(items: o.items, start: o.id).zoomed(o.id, space) }
        .overlay { if let busy { Working(text: busy) } }
        .sensoryFeedback(.selection, trigger: picked.count)
    }
    private var nothing: String { if case .search(let t) = source { "Nothing for “\(t)”" } else if source == .filter(.waiting) { "Everything is backed up" } else { "Nothing here" } }
    private func jump(_ reader: ScrollViewProxy) {
        guard let g = goal, rows != nil else { return }
        reader.scrollTo(g, anchor: .top)
        goal = nil
    }
    private func lay() async {
        let (all, months, memories, source, n) = (library.all, library.months, library.memories, source, n)
        let next = await Task.detached(priority: .userInitiated) {
            let list: [Item] = switch source {
            case .all: all
            case .filter(let f): all.filter(f.takes)
            case .memory(let ago): memories.first { $0.id == ago }?.items ?? []
            case .search(let t): find(t, all, months)
            }
            return (list, Row.layout(list, n))
        }.value
        if Task.isCancelled { return }
        let first = rows == nil
        withAnimation(first || next.0.count > 3000 ? nil : .snappy) { items = next.0; rows = next.1 }
        if first, source == .all { DispatchQueue.main.async { Speed.shown(items.count) } } // once they are on screen
    }

    @ViewBuilder private func row(_ r: Row, _ side: CGFloat) -> some View {
        switch r.kind {
        case .day(let title, let count):
            HStack(alignment: .firstTextBaseline) {
                Text(title).font(.title3.bold())
                Spacer()
                if picking {
                    let ids = Set(r.items.map(\.id))
                    Button(ids.isSubset(of: picked) ? "Deselect" : "Select all") { if ids.isSubset(of: picked) { picked.subtract(ids) } else { picked.formUnion(ids) } }.font(.subheadline)
                } else if count > 1 { Text(counted(count, "item")).font(.subheadline).foregroundStyle(.secondary) }
            }
            .padding(.horizontal, 4).padding(.top, 14).padding(.bottom, 4)
        case .mosaic:
            HStack(spacing: gap) {
                tile(r.items[0], side * 2 + gap)
                VStack(spacing: gap) { tile(r.items[1], side); tile(r.items[2], side) }
            }
        case .line: HStack(spacing: gap) { ForEach(r.items) { tile($0, side) } }
        }
    }
    private func tile(_ item: Item, _ side: CGFloat) -> some View {
        Button { tap(item) } label: { Tile(item: item, side: side, picked: picking ? picked.contains(item.id) : nil).clipShape(.rect(cornerRadius: n > 4 ? 6 : 12)) }
            .buttonStyle(Press()).source(item.id, space)
            .contextMenu { if !picking { menu([item]) } } preview: { Peek(media: .photo(item)) }
            .accessibilityLabel(label(item)).accessibilityIdentifier("photo")
    }
    private func label(_ i: Item) -> String {
        let what = i.isVideo ? "Video" : i.isLivePhoto ? "Live Photo" : "Photo"
        let place = i.asset == nil ? "only in Perch" : i.isBackedUp ? "backed up" : "not backed up"
        return "\(what), \(i.date.formatted(date: .long, time: .shortened)), \(place)"
    }

    @ToolbarContentBuilder private var bar: some ToolbarContent {
        if picking {
            ToolbarItem(placement: .topBarLeading) { Text(picked.isEmpty ? "Choose photos" : "\(picked.count) selected").font(.headline).contentTransition(.numericText()) }
            ToolbarItem(placement: .topBarTrailing) { Button("Done", action: stop) }
            ToolbarItemGroup(placement: .bottomBar) {
                Group {
                    Button("Copy links", systemImage: "link") { links(chosen) }
                    Spacer()
                    Button("Favorite", systemImage: "heart") { let c = chosen; Task { await attempt { try await library.setFavorite(c, !c.allSatisfy(\.isFavorite)) }; stop() } }
                    Spacer()
                    Button("Save to iPhone", systemImage: "square.and.arrow.down") { save(chosen) }.disabled(!chosen.contains { $0.asset == nil })
                    Spacer()
                    Button("Delete", systemImage: "trash", role: .destructive) { deleting = chosen }
                }
                .disabled(picked.isEmpty)
            }
        } else {
            ToolbarItem(placement: .topBarTrailing) {
                Menu("More", systemImage: "ellipsis.circle") {
                    Button("Select", systemImage: "checkmark.circle") { withAnimation(.snappy) { picking = true } }.disabled(items.isEmpty)
                    Divider()
                    Button("Bigger previews", systemImage: "plus.magnifyingglass") { columns = max(2, columns - 1) }.disabled(columns <= 2)
                    Button("Smaller previews", systemImage: "minus.magnifyingglass") { columns = min(6, columns + 1) }.disabled(columns >= 6)
                }
            }
        }
    }
    private func tap(_ i: Item) {
        if !picking { open = Opened(id: i.id, items: items.map(Media.photo)) } else if picked.remove(i.id) == nil { picked.insert(i.id) }
    }
    private func stop() { withAnimation(.snappy) { picking = false; picked = [] } }

    @ViewBuilder private func menu(_ items: [Item]) -> some View {
        Button("Copy link", systemImage: "link") { links(items) }
        Button(items[0].isFavorite ? "Remove from favorites" : "Add to favorites", systemImage: items[0].isFavorite ? "heart.slash" : "heart") { Task { await attempt { try await library.setFavorite(items, !items[0].isFavorite) } } }
        if items[0].asset == nil { Button("Save to iPhone", systemImage: "square.and.arrow.down") { save(items) } }
        Button("Select", systemImage: "checkmark.circle") { withAnimation(.snappy) { picking = true; picked = [items[0].id] } }
        Divider()
        Button("Delete…", systemImage: "trash", role: .destructive) { deleting = items }
    }
    private func links(_ items: [Item]) {
        Task {
            await attempt {
                defer { busy = nil }
                var made: [String] = []
                for (n, i) in items.enumerated() {
                    busy = items.count == 1 ? "Making a link" : "Making links, \(n + 1) of \(items.count)"
                    made.append(try await publicLink(i))
                }
                copy(made.joined(separator: "\n"), made.count == 1 ? "Link copied" : "\(made.count) links copied")
                stop()
            }
        }
    }
    private func save(_ items: [Item]) {
        let list = items.filter { $0.asset == nil }.compactMap(\.remote)
        Task {
            await attempt {
                defer { busy = nil }
                try await library.saveToPhone(list) { busy = list.count == 1 ? "Saving to iPhone" : "Saving to iPhone, \($0 + 1) of \(list.count)" }
                Toast.shared.show("Saved to iPhone")
                stop()
            }
        }
    }
}

/// Finds photos by month ("March 2024"), year, name or kind ("video", "screenshot").
func find(_ text: String, _ all: [Item], _ months: [Month]) -> [Item] {
    let t = text.trimmingCharacters(in: .whitespaces)
    guard !t.isEmpty else { return [] }
    let words = t.localizedLowercase
    if words.count > 2, let f = Filter.allCases.first(where: { $0.rawValue.localizedLowercase.hasPrefix(words) }) { return all.filter(f.takes) }
    let dated = months.filter { $0.title.localizedCaseInsensitiveContains(t) }
    if !dated.isEmpty { return dated.flatMap(\.items) }
    return all.filter { $0.remote?.name.localizedCaseInsensitiveContains(t) == true }
}

/// Backs the photo up first if needed, then makes a copy without the location that anyone with the link can open.
@MainActor func publicLink(_ i: Item) async throws -> String {
    var photo = i.isBackedUp ? i.remote : nil
    if photo == nil, let a = i.asset { photo = try await Backup.shared.send(a, anew: true) }
    guard let photo else { throw PhotoError(message: "This photo isn't in Perch yet") }
    let f = try await Session.shared.api.share(photo.id)
    Files.shared.add(f)
    try? await Library.shared.sync()
    return Session.shared.link(f)
}
@MainActor func openSettings() { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) }

struct DeleteButtons: View {
    let items: [Item]
    let done: ([Item]) -> Void
    private var here: [PHAsset] { items.compactMap(\.asset) }
    private var there: [RemotePhoto] { items.compactMap(\.remote) }
    var body: some View {
        if !here.isEmpty, !there.isEmpty {
            Button("Delete from iPhone and Perch", role: .destructive) { go { try await Library.shared.deleteFromPhone(here); try await Library.shared.deleteFromPerch(there) } }
            Button("Delete from iPhone only", role: .destructive) { go { try await Library.shared.deleteFromPhone(here) } }
            Button("Delete from Perch only", role: .destructive) { go { try await Library.shared.deleteFromPerch(there) } }
        } else if here.isEmpty {
            Button("Delete from Perch", role: .destructive) { go { try await Library.shared.deleteFromPerch(there) } }
        } else {
            Button("Delete from iPhone", role: .destructive) { go { try await Library.shared.deleteFromPhone(here) } }
        }
    }
    private func go(_ job: @escaping () async throws -> Void) { Task { if await attempt(job) { done(items) } } }
    static func explain(_ items: [Item]) -> Text {
        let days = Session.shared.site.trashDays ?? 7
        let lost = items.filter { $0.asset != nil && !$0.isBackedUp }.count
        return Text((lost > 0 ? "\(lost == items.count ? "This is" : "\(lost.formatted()) of these are") not backed up. " : "") + "Perch keeps deleted photos for \(counted(days, "day")), the iPhone for about 30.")
    }
}

struct Working: View {
    let text: String
    var body: some View {
        VStack(spacing: 14) { ProgressView().controlSize(.large); Text(text).font(.subheadline).monospacedDigit() }
            .padding(28).background(.regularMaterial, in: .rect(cornerRadius: 24)).frame(maxWidth: .infinity, maxHeight: .infinity).background(.black.opacity(0.15))
            .transition(.opacity)
    }
}
struct Limited: View {
    var body: some View {
        HStack {
            Text("Perch only sees the photos you picked.").font(.subheadline)
            Spacer()
            Button("Change", action: openSettings).font(.subheadline.bold())
        }
        .padding(14).background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 14)).padding(12)
    }
}

struct Tile: View {
    let item: Item
    let side: CGFloat
    let picked: Bool?
    var body: some View {
        Thumb(media: .photo(item), side: side)
            .overlay(alignment: .bottom) {
                HStack(spacing: 4) {
                    if item.isFavorite { Image(systemName: "heart.fill") }
                    Spacer()
                    if let d = item.duration { Text(clock(d)).monospacedDigit() }
                    if item.isLivePhoto { Image(systemName: "livephoto") }
                    if item.asset == nil { Image(systemName: "cloud.fill") } else if !item.isBackedUp { Image(systemName: "icloud.slash") }
                }
                .font(.caption2.weight(.semibold)).foregroundStyle(.white).padding(6)
                .background(LinearGradient(colors: [.clear, .black.opacity(0.45)], startPoint: .top, endPoint: .bottom))
            }
            .overlay {
                if let picked {
                    Color.white.opacity(picked ? 0.25 : 0)
                    Image(systemName: picked ? "checkmark.circle.fill" : "circle").symbolRenderingMode(.palette).foregroundStyle(.white, Session.shared.tint)
                        .font(.title3).shadow(radius: 2).contentTransition(.symbolEffect(.replace)).padding(7).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
                }
            }
            .scaleEffect(picked == true ? 0.94 : 1).animation(.snappy(duration: 0.25), value: picked)
    }
}
struct Press: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.scaleEffect(configuration.isPressed ? 0.96 : 1).animation(.snappy(duration: 0.2), value: configuration.isPressed)
    }
}

/// What you see while holding a finger on a picture: all of it, and GIFs play.
struct Peek: View {
    let media: Media
    @State private var image: UIImage?
    @State private var player = GifPlayer()
    private var size: CGSize {
        let ratio = min(max(media.ratio, 0.5), 2.2)
        return ratio > 0.8 ? CGSize(width: 340, height: 340 / ratio) : CGSize(width: 430 * ratio, height: 430)
    }
    var body: some View {
        Rectangle().fill(media.tint ?? Color(.secondarySystemBackground))
            .overlay { if let i = player.frame ?? image { Image(uiImage: i).resizable().scaledToFill() } }
            .frame(width: size.width, height: size.height).clipped()
            .task {
                if let a = media.asset { for await i in Pictures.shared.thumb(a, side: 1100) { image = i }; return }
                if let t = media.thumbPath { image = await Pictures.shared.thumb(path: t) }
                if media.isGif, let path = media.fullPath { await player.play(path) }
            }
            .onDisappear { player.stop() }
    }
}
@MainActor @Observable final class GifPlayer {
    private(set) var frame: UIImage?
    @ObservationIgnored private var stopped = false
    func stop() { stopped = true }
    func play(_ path: String) async {
        let api = Session.shared.api
        guard let data = try? await api.data(api.request("GET", path)), !stopped else { return }
        _ = CGAnimateImageDataWithBlock(data as CFData, nil) { [weak self] _, picture, stop in
            MainActor.assumeIsolated { // it always calls back on the main thread
                guard let self, !self.stopped else { stop.pointee = true; return }
                self.frame = UIImage(cgImage: picture)
            }
        }
    }
}

/// A preview, square unless it gets a height.
struct Thumb: View {
    let media: Media
    let side: CGFloat
    var height: CGFloat?
    @State private var image: UIImage?
    @Environment(\.displayScale) private var scale
    var body: some View {
        Rectangle().fill(media.tint ?? Color(.secondarySystemBackground))
            .overlay { if let image { Image(uiImage: image).resizable().scaledToFill().transition(.opacity) } }
            .frame(width: side, height: height ?? side).clipped().contentShape(.rect)
            .task(id: "\(media.id) \(media.version)") {
                if let a = media.asset {
                    for await i in Pictures.shared.thumb(a, side: side * scale) { image = i }
                } else if let path = media.thumbPath {
                    if let c = Pictures.shared.cached(path) { image = c; return }
                    let i = await Pictures.shared.thumb(path: path)
                    if !Task.isCancelled { withAnimation(.easeOut(duration: 0.2)) { image = i } }
                }
            }
    }
}

extension View {
    /// The picture grows out of its tile on iOS 18 and later.
    @ViewBuilder func source(_ id: String, _ space: Namespace.ID) -> some View {
        if #available(iOS 18, *) { matchedTransitionSource(id: id, in: space) } else { self }
    }
    @ViewBuilder func zoomed(_ id: String, _ space: Namespace.ID) -> some View {
        if #available(iOS 18, *) { navigationTransition(.zoom(sourceID: id, in: space)) } else { self }
    }
}
