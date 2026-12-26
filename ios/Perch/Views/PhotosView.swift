import Photos
import SwiftUI

struct PhotosView: View {
    @State private var library = Library.shared
    @State private var backup = Backup.shared
    @AppStorage("columns") private var columns = 3
    @State private var picking = false
    @State private var picked: Set<String> = []
    @State private var open: Opened?
    /// The list as it was when a photo was opened, so it is only put together once.
    private struct Opened: Identifiable { let id: String; let items: [Media] }
    @State private var deleting: [Item]?
    @State private var busy: String?
    @Namespace private var space

    private var chosen: [Item] { library.months.lazy.flatMap(\.items).filter { picked.contains($0.id) } }

    var body: some View {
        NavigationStack {
            Group {
                if library.months.isEmpty { empty } else { grid }
            }
            .navigationTitle(library.filter == .all ? "Photos" : library.filter.rawValue)
            .toolbar { bar }
            .toolbar(picking ? .hidden : .automatic, for: .tabBar)
            .confirmationDialog("Delete", isPresented: .init(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), presenting: deleting) { DeleteButtons(items: $0) { _ in stop() } } message: { DeleteButtons.explain($0) }
        }
        .fullScreenCover(item: $open) { o in
            ViewerView(items: o.items, start: o.id).zoomed(o.id, space)
        }
        .overlay { if let busy { Working(text: busy) } }
        .sensoryFeedback(.selection, trigger: picked.count)
    }

    private var grid: some View {
        GeometryReader { g in
            let n = g.size.width > 700 ? columns + 3 : columns
            let side = (g.size.width - CGFloat(n - 1) * 2) / CGFloat(n)
            ScrollView {
                if library.access == .limited { Limited() }
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 2), count: n), spacing: 2, pinnedViews: .sectionHeaders) {
                    ForEach(library.months) { month in
                        Section {
                            ForEach(month.items) { item in
                                Button { tap(item) } label: { Tile(item: item, side: side, picked: picking ? picked.contains(item.id) : nil) }
                                    .buttonStyle(Press()).source(item.id, space)
                                    .contextMenu { if !picking { menu([item]) } }
                                    .accessibilityLabel(label(item)).accessibilityIdentifier("photo")
                            }
                        } header: { header(month) }
                    }
                }
                Text(summary).font(.footnote).foregroundStyle(.secondary).padding(.vertical, 24)
            }
            .refreshable { await attempt { try await library.sync(); backup.start() } }
            .animation(.snappy, value: columns)
            .simultaneousGesture(MagnifyGesture().onEnded { v in
                if v.magnification > 1.15 { columns = max(2, columns - 1) }
                if v.magnification < 0.87 { columns = min(6, columns + 1) }
            })
        }
    }
    private func header(_ m: Month) -> some View {
        HStack {
            Text(m.title).font(.title3.bold())
            Spacer()
            if picking {
                let ids = Set(m.items.map(\.id))
                Button(ids.isSubset(of: picked) ? "Deselect" : "Select all") { if ids.isSubset(of: picked) { picked.subtract(ids) } else { picked.formUnion(ids) } }.font(.subheadline)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 10).background(.bar)
    }
    private var summary: String {
        let all = library.months.reduce(0) { $0 + $1.items.count }
        return library.filter == .all ? "\(counted(all, "item")), \(library.remoteCount.formatted()) in Perch" : counted(all, "item")
    }
    private func label(_ i: Item) -> String {
        let what = i.isVideo ? "Video" : i.isLivePhoto ? "Live Photo" : "Photo"
        let place = i.asset == nil ? "only in Perch" : i.isBackedUp ? "backed up" : "not backed up"
        return "\(what), \(i.date.formatted(date: .long, time: .shortened)), \(place)"
    }

    @ViewBuilder private var empty: some View {
        if !library.loaded { ProgressView() } else if library.access == .notDetermined {
            ContentUnavailableView { Label("Your photos", systemImage: "photo.on.rectangle.angled") } description: { Text("Perch shows the photos on this iPhone next to the ones on your server.") } actions: {
                Button("Allow access to photos") { Task { await library.askAccess(); backup.start() } }.buttonStyle(.borderedProminent).buttonBorderShape(.capsule)
            }
        } else if !library.canRead, library.filter == .all {
            ContentUnavailableView { Label("No access to photos", systemImage: "lock") } description: { Text("Allow it under Settings → Apps → Perch → Photos.") } actions: { Button("Open Settings", action: openSettings).buttonStyle(.bordered) }
        } else {
            ContentUnavailableView(library.filter == .waiting ? "Everything is backed up" : "Nothing here", systemImage: library.filter == .waiting ? "checkmark.icloud" : library.filter.symbol)
        }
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
            ToolbarItem(placement: .topBarLeading) { BackupBadge() }
            ToolbarItemGroup(placement: .topBarTrailing) {
                Menu {
                    Picker("Show", selection: $library.filter) { ForEach(Filter.allCases) { Label($0.rawValue, systemImage: $0.symbol).tag($0) } }
                    Divider()
                    Button("Bigger previews", systemImage: "plus.magnifyingglass") { columns = max(2, columns - 1) }.disabled(columns <= 2)
                    Button("Smaller previews", systemImage: "minus.magnifyingglass") { columns = min(6, columns + 1) }.disabled(columns >= 6)
                } label: { Label("Show", systemImage: library.filter == .all ? "line.3.horizontal.decrease" : "line.3.horizontal.decrease.circle.fill") }
                Button("Select") { withAnimation(.snappy) { picking = true } }.disabled(library.months.isEmpty)
            }
        }
    }
    private func tap(_ i: Item) {
        if !picking { open = Opened(id: i.id, items: library.months.flatMap(\.items).map(Media.photo)) } else if picked.remove(i.id) == nil { picked.insert(i.id) }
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

/// A square preview.
struct Thumb: View {
    let media: Media
    let side: CGFloat
    @State private var image: UIImage?
    @Environment(\.displayScale) private var scale
    var body: some View {
        Rectangle().fill(media.tint ?? Color(.secondarySystemBackground))
            .overlay { if let image { Image(uiImage: image).resizable().scaledToFill().transition(.opacity) } }
            .frame(width: side, height: side).clipped().contentShape(.rect)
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
