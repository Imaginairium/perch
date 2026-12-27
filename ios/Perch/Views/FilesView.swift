import PhotosUI
import SwiftUI

/// Uploads from the iPhone and from the PC stay apart, until you ask for everything.
enum Origin: String, CaseIterable { case phone = "iPhone", pc = "PC", all = "Everything" }

struct FilesView: View {
    @State private var files = Files.shared
    @State private var library = Library.shared
    @AppStorage("origin") private var origin = Origin.phone
    @State private var kind = "all"
    @State private var search = ""
    @State private var shown: [Media] = []
    @State private var picked: [PhotosPickerItem] = []
    @State private var pickPhotos = false
    @State private var pickFiles = false
    @State private var open: Opened?
    @State private var deleting: [Media]?
    @State private var picking = false
    @State private var chosen: Set<String> = []
    @State private var busy: String?
    @State private var canSplit = false
    @Namespace private var space
    private struct Opened: Identifiable { let id: String; let items: [Media] }

    /// What decides which files are on screen.
    private struct Choice: Equatable { var origin: Origin; var kind: String; var search: String; var files: [FileItem]; var photos: Int }
    private var selected: [Media] { shown.filter { chosen.contains($0.id) } }

    private func choose() {
        func takes(_ kindOf: String, _ fav: Bool, _ name: String) -> Bool {
            (kind == "all" || kind == "link" || (kind == "fav" ? fav : kindOf == kind)) && (search.isEmpty || name.localizedCaseInsensitiveContains(search))
        }
        canSplit = files.items.allSatisfy { $0.source != nil } // servers before 0.9 don't say where a file came from
        let from = canSplit ? origin : .all
        let uploads = files.items.filter { (from == .all || $0.source == (from == .pc ? "pc" : "phone")) && takes($0.kind, $0.fav, $0.name) }
        var photos: [Item] = []
        if canSplit, from != .pc, kind != "link" {
            let there = Set(files.items.lazy.filter { from == .all || $0.source == "phone" }.map(\.id)) // a shared photo is there once, as the copy with the link
            photos = library.inPerch.filter { i in
                guard let p = i.remote, p.shared.map(there.contains) != true else { return false }
                return takes(p.kind, p.fav, p.name)
            }
        }
        // Both lists are newest first already.
        var all: [Media] = []
        all.reserveCapacity(uploads.count + photos.count)
        var (u, p) = (0, 0)
        while u < uploads.count || p < photos.count {
            if p == photos.count || (u < uploads.count && uploads[u].date >= photos[p].date) { all.append(.file(uploads[u])); u += 1 } else { all.append(.photo(photos[p])); p += 1 }
        }
        shown = all
    }

    var body: some View {
        NavigationStack {
            GeometryReader { g in
                let n = max(2, Int(g.size.width / 180))
                let side = max(1, (g.size.width - 32 - CGFloat(n - 1) * 12) / CGFloat(n))
                ScrollView {
                    if canSplit {
                        Picker("Uploaded from", selection: $origin) { ForEach(Origin.allCases, id: \.self) { Text($0.rawValue).tag($0) } }
                            .pickerStyle(.segmented).padding(.horizontal, 16).padding(.top, 8)
                    }
                    ForEach(files.sending) { s in
                        VStack(alignment: .leading, spacing: 8) { Text(s.name).font(.subheadline).lineLimit(1); ProgressView(value: s.progress) }
                            .padding(14).background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 16)).padding(.horizontal, 16)
                    }
                    LazyVGrid(columns: Array(repeating: GridItem(.fixed(side), spacing: 12), count: n), spacing: 16) {
                        ForEach(shown) { m in
                            card(m, side)
                        }
                    }
                    .padding(16)
                    if !shown.isEmpty { Text("\(counted(shown.count, "file")), \(shown.reduce(Int64(0)) { $0 + ($1.file?.size ?? $1.remote?.allBytes ?? 0) }.bytes)").font(.footnote).foregroundStyle(.secondary).padding(.bottom, 20) }
                    if shown.isEmpty, files.sending.isEmpty { empty.padding(.top, 60) }
                }
                .refreshable { await files.refresh(); try? await library.sync() }
            }
            .navigationTitle("Files")
            .searchable(text: $search, prompt: "Search names")
            .toolbar { if picking { pickingBar } else {
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        Picker("Show", selection: $kind) {
                            Text("All files").tag("all"); Text("Favorites").tag("fav"); Text("With a link").tag("link"); Text("Images").tag("image"); Text("GIFs").tag("gif"); Text("Videos").tag("video")
                        }
                    } label: { Label("Show", systemImage: kind == "all" ? "line.3.horizontal.decrease" : "line.3.horizontal.decrease.circle.fill") }
                }
                ToolbarItem(placement: .topBarTrailing) { Button("Select", systemImage: "checkmark.circle") { withAnimation(.snappy) { picking = true } }.disabled(shown.isEmpty) }
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button("Paste", systemImage: "doc.on.clipboard", action: paste)
                        Button("Photos", systemImage: "photo") { pickPhotos = true }
                        Button("Files", systemImage: "folder") { pickFiles = true }
                    } label: { Label("Upload", systemImage: "plus") }
                }
            } }
            .toolbar(picking ? .hidden : .automatic, for: .tabBar)
            .photosPicker(isPresented: $pickPhotos, selection: $picked, matching: .any(of: [.images, .videos]), preferredItemEncoding: .current)
            .fileImporter(isPresented: $pickFiles, allowedContentTypes: [.image, .movie], allowsMultipleSelection: true) { result in
                guard case .success(let urls) = result else { return }
                send(urls.map { url in {
                    let ok = url.startAccessingSecurityScopedResource()
                    defer { if ok { url.stopAccessingSecurityScopedResource() } }
                    return try Picked(copy: url).url
                } })
            }
            .onChange(of: picked) { _, list in
                guard !list.isEmpty else { return }
                picked = []
                send(list.map { p in {
                    guard let f = try await p.loadTransferable(type: Picked.self) else { throw PhotoError(message: "This file couldn't be opened") }
                    return f.url
                } })
            }
            .confirmationDialog(deleting?.count == 1 ? "Delete this file?" : "Delete \(deleting?.count ?? 0) files?", isPresented: .init(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { list in
                Button("Delete from Perch", role: .destructive) { delete(list) }
            } message: { list in
                Text((list.contains { $0.file != nil } ? "Links to \(list.count == 1 ? "it" : "them") stop working right away. " : "") + "Perch keeps deleted files for \(counted(Session.shared.site.trashDays ?? 7, "day")).")
            }
        }
        .task { await files.refresh() }
        .onChange(of: Choice(origin: origin, kind: kind, search: search, files: files.items, photos: library.inPerchVersion), initial: true) { choose() }
        .fullScreenCover(item: $open) { o in ViewerView(items: o.items, start: o.id).zoomed(o.id, space) }
        .overlay { if let busy { Working(text: busy) } }
        .sensoryFeedback(.selection, trigger: chosen.count)
    }

    @ViewBuilder private var empty: some View {
        if let e = files.error {
            ContentUnavailableView { Label("Can't load your files", systemImage: "wifi.exclamationmark") } description: { Text(e) } actions: { Button("Try again") { Task { await files.refresh() } }.buttonStyle(.bordered) }
        } else if !files.loaded { ProgressView() } else if kind == "all", search.isEmpty {
            ContentUnavailableView(origin == .pc && canSplit ? "Nothing from your PC yet" : "No files yet", systemImage: "link", description: Text(origin == .pc && canSplit ? "What you upload with ShareX or the site shows up here." : "Upload something with + and its link is copied, ready to paste."))
        } else { ContentUnavailableView("Nothing matches", systemImage: "magnifyingglass") }
    }
    private func card(_ m: Media, _ side: CGFloat) -> some View {
        let kind = m.file?.kind ?? m.remote?.kind ?? "image"
        let locked = m.file?.locked ?? false
        return VStack(alignment: .leading, spacing: 6) {
            Button { tap(m) } label: {
                Thumb(media: m, side: side, height: side * 0.75).clipShape(.rect(cornerRadius: 18))
                .overlay(alignment: .bottomTrailing) {
                    HStack(spacing: 5) {
                        if m.isFavorite { Image(systemName: "heart.fill") }
                        if locked { Image(systemName: "lock.fill") }
                        if kind == "gif" { Text("GIF") }
                        if kind == "video" { Text(clock(m.file?.duration ?? m.remote?.duration ?? 0)).monospacedDigit() }
                    }
                    .font(.caption2.bold()).foregroundStyle(.white).padding(.horizontal, 8).padding(.vertical, 4)
                    .background(.black.opacity(m.isFavorite || locked || kind != "image" ? 0.55 : 0), in: .capsule).padding(8)
                }
            }
            .overlay(alignment: .topTrailing) {
                if picking {
                    Image(systemName: chosen.contains(m.id) ? "checkmark.circle.fill" : "circle").symbolRenderingMode(.palette).foregroundStyle(.white, Session.shared.tint)
                        .font(.title2).shadow(radius: 2).contentTransition(.symbolEffect(.replace)).padding(8).allowsHitTesting(false)
                }
            }
            .opacity(picking && !chosen.contains(m.id) ? 0.75 : 1)
            .contextMenu { if !picking { menu(m) } } preview: { Peek(media: m) }
            .accessibilityAddTraits(picking && chosen.contains(m.id) ? .isSelected : [])
            .buttonStyle(Press()).source(m.id, space).accessibilityLabel(m.file?.name ?? m.remote?.name ?? "File").accessibilityIdentifier("file")
            HStack(spacing: 6) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(m.file?.name ?? m.remote?.name ?? "").font(.subheadline.weight(.semibold)).lineLimit(1)
                    HStack(spacing: 4) {
                        if canSplit { Image(systemName: m.file?.source == "pc" ? "desktopcomputer" : "iphone").accessibilityLabel(m.file?.source == "pc" ? "From your PC" : "From your iPhone") }
                        Text(m.date.formatted(.relative(presentation: .named))).lineLimit(1)
                    }
                    .font(.caption).foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
                if let f = m.file, !picking {
                    Button { copy(Session.shared.link(f)) } label: { Image(systemName: "link").font(.subheadline.bold()).frame(width: 38, height: 38).background(Session.shared.tint.opacity(0.14), in: .circle) }
                        .buttonStyle(.plain).foregroundStyle(Session.shared.tint).accessibilityLabel("Copy link to \(f.name)")
                }
            }
        }
        .frame(width: side)
    }
    @ViewBuilder private func menu(_ m: Media) -> some View {
        if let f = m.file {
            Button("Copy link", systemImage: "link") { copy(Session.shared.link(f)) }
            if let url = URL(string: Session.shared.link(f)) { ShareLink(item: url) }
            Button(f.fav ? "Remove from favorites" : "Add to favorites", systemImage: f.fav ? "heart.slash" : "heart") { Task { await attempt { try await files.edit(f, ["fav": !f.fav]) } } }
            if let source = f.source {
                Button(source == "phone" ? "Move to PC uploads" : "Move to iPhone uploads", systemImage: source == "phone" ? "desktopcomputer" : "iphone") {
                    Task { await attempt { try await files.edit(f, ["source": source == "phone" ? "pc" : "phone"]) } }
                }
            }
        } else if let i = m.item {
            Button("Copy link", systemImage: "link") { Task { await attempt { copy(try await publicLink(i)) } } }
            Button(i.isFavorite ? "Remove from favorites" : "Add to favorites", systemImage: i.isFavorite ? "heart.slash" : "heart") { Task { await attempt { try await library.setFavorite([i], !i.isFavorite) } } }
        }
        Button("Select", systemImage: "checkmark.circle") { withAnimation(.snappy) { picking = true; chosen = [m.id] } }
        Divider()
        Button("Delete…", systemImage: "trash", role: .destructive) { deleting = [m] }
    }

    // MARK: Several at once
    @ToolbarContentBuilder private var pickingBar: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            let all = !shown.isEmpty && chosen.count == shown.count
            Button(all ? "Deselect all" : "Select all") { chosen = all ? [] : Set(shown.map(\.id)) }
        }
        ToolbarItem(placement: .principal) { Text(chosen.isEmpty ? "Choose files" : "\(chosen.count.formatted()) selected").font(.headline).contentTransition(.numericText()) }
        ToolbarItem(placement: .topBarTrailing) { Button("Done", action: stop) }
        ToolbarItemGroup(placement: .bottomBar) {
            Group {
                Button("Copy links", systemImage: "link") { links(selected) }
                Spacer()
                Button("Favorite", systemImage: "heart") { favorite(selected) }
                Spacer()
                Button("Delete", systemImage: "trash", role: .destructive) { deleting = selected }
            }
            .disabled(chosen.isEmpty)
        }
    }
    private func tap(_ m: Media) {
        if !picking { open = Opened(id: m.id, items: shown) } else if chosen.remove(m.id) == nil { chosen.insert(m.id) }
    }
    private func stop() { withAnimation(.snappy) { picking = false; chosen = [] } }
    private func links(_ list: [Media]) {
        Task {
            await attempt {
                defer { busy = nil }
                var made: [String] = []
                for (n, m) in list.enumerated() {
                    if let f = m.file { made.append(Session.shared.link(f)) } else if let i = m.item {
                        busy = "Making links, \(n + 1) of \(list.count)"
                        made.append(try await publicLink(i))
                    }
                }
                copy(made.joined(separator: "\n"), made.count == 1 ? "Link copied" : "\(made.count) links copied")
                stop()
            }
        }
    }
    private func favorite(_ list: [Media]) {
        let on = !list.allSatisfy(\.isFavorite)
        Task {
            await attempt {
                busy = "Saving"
                defer { busy = nil }
                for f in list.compactMap(\.file) where f.fav != on { try await files.edit(f, ["fav": on]) }
                let photos = list.compactMap(\.item)
                if !photos.isEmpty { try await library.setFavorite(photos, on) }
                stop()
            }
        }
    }
    private func delete(_ list: [Media]) {
        Task {
            await attempt {
                let (uploads, photos) = (list.compactMap(\.file), list.compactMap(\.remote))
                if !uploads.isEmpty { try await files.delete(uploads) }
                if !photos.isEmpty { try await library.deleteFromPerch(photos) }
                stop()
            }
        }
    }
    private func paste() {
        let list = Clipboard.files()
        if list.isEmpty { Toast.shared.show("Copy a picture, GIF or video first", bad: true) } else { send(list) }
    }
    private func send(_ list: [() async throws -> URL]) {
        if origin == .pc { origin = .phone } // so you see it arrive
        Task {
            var links: [String] = []
            for get in list {
                await attempt {
                    let url = try await get()
                    defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
                    links.append(Session.shared.link(try await files.upload(url, name: url.lastPathComponent)))
                }
            }
            if !links.isEmpty { copy(links.joined(separator: "\n"), links.count == 1 ? "Uploaded. Link copied." : "Uploaded. \(links.count) links copied.") }
        }
    }
}
