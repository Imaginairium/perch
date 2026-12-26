import PhotosUI
import SwiftUI

struct FilesView: View {
    @State private var files = Files.shared
    @State private var kind = "all"
    @State private var search = ""
    @State private var picked: [PhotosPickerItem] = []
    @State private var pickPhotos = false
    @State private var pickFiles = false
    @State private var open: FileItem?
    @State private var deleting: FileItem?
    @Namespace private var space

    private var shown: [FileItem] {
        files.items.filter { (kind == "all" || (kind == "fav" ? $0.fav : $0.kind == kind)) && (search.isEmpty || $0.name.localizedCaseInsensitiveContains(search)) }
    }

    var body: some View {
        NavigationStack {
            GeometryReader { g in
                let n = max(2, Int(g.size.width / 180))
                let side = (g.size.width - 32 - CGFloat(n - 1) * 12) / CGFloat(n)
                ScrollView {
                    ForEach(files.sending) { s in
                        VStack(alignment: .leading, spacing: 8) { Text(s.name).font(.subheadline).lineLimit(1); ProgressView(value: s.progress) }
                            .padding(14).background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 16)).padding(.horizontal, 16)
                    }
                    LazyVGrid(columns: Array(repeating: GridItem(.fixed(side), spacing: 12), count: n), spacing: 16) {
                        ForEach(shown) { f in
                            Button { open = f } label: { card(f, side) }.buttonStyle(Press()).contextMenu { menu(f) }
                        }
                    }
                    .padding(16)
                }
                .refreshable { await files.refresh() }
                .overlay { if shown.isEmpty, files.sending.isEmpty { empty } }
            }
            .navigationTitle("Files")
            .searchable(text: $search, prompt: "Search names")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        Picker("Show", selection: $kind) {
                            Text("All files").tag("all"); Text("Favorites").tag("fav"); Text("Images").tag("image"); Text("GIFs").tag("gif"); Text("Videos").tag("video")
                        }
                    } label: { Label("Show", systemImage: kind == "all" ? "line.3.horizontal.decrease" : "line.3.horizontal.decrease.circle.fill") }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button("Photos", systemImage: "photo") { pickPhotos = true }
                        Button("Files", systemImage: "folder") { pickFiles = true }
                    } label: { Label("Upload", systemImage: "plus") }
                }
            }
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
            .confirmationDialog("Delete this file?", isPresented: .init(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { f in
                Button("Delete", role: .destructive) { Task { await attempt { try await files.delete([f]) } } }
            } message: { _ in Text("Its link stops working right away.") }
        }
        .task { await files.refresh() }
        .fullScreenCover(item: $open) { f in ViewerView(items: shown.map(Media.file), start: f.id).zoomed(f.id, space) }
    }

    @ViewBuilder private var empty: some View {
        if let e = files.error {
            ContentUnavailableView { Label("Can't load your files", systemImage: "wifi.exclamationmark") } description: { Text(e) } actions: { Button("Try again") { Task { await files.refresh() } }.buttonStyle(.bordered) }
        } else if !files.loaded { ProgressView() } else if files.items.isEmpty {
            ContentUnavailableView("No files yet", systemImage: "link", description: Text("Upload something with + and its link is copied, ready to paste."))
        } else { ContentUnavailableView("Nothing matches", systemImage: "magnifyingglass") }
    }
    private func card(_ f: FileItem, _ side: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Thumb(media: .file(f), side: side).clipShape(.rect(cornerRadius: 16)).source(f.id, space)
                .overlay(alignment: .bottomTrailing) {
                    HStack(spacing: 5) {
                        if f.fav { Image(systemName: "heart.fill") }
                        if f.locked { Image(systemName: "lock.fill") }
                        if f.kind == "gif" { Text("GIF") }
                        if f.kind == "video" { Text(clock(f.duration ?? 0)).monospacedDigit() }
                    }
                    .font(.caption2.bold()).foregroundStyle(.white).padding(.horizontal, 8).padding(.vertical, 4)
                    .background(.black.opacity(f.fav || f.locked || f.kind != "image" ? 0.55 : 0), in: .capsule).padding(8)
                }
            Text(f.name).font(.subheadline.weight(.medium)).lineLimit(1)
            Text("\(f.size.bytes), \(f.date.formatted(.relative(presentation: .named)))").font(.caption).foregroundStyle(.secondary).lineLimit(1)
        }
        .frame(width: side)
    }
    @ViewBuilder private func menu(_ f: FileItem) -> some View {
        Button("Copy link", systemImage: "link") { copy(Session.shared.link(f)) }
        if let url = URL(string: Session.shared.link(f)) { ShareLink(item: url) }
        Button(f.fav ? "Remove from favorites" : "Add to favorites", systemImage: f.fav ? "heart.slash" : "heart") { Task { await attempt { try await files.edit(f, ["fav": !f.fav]) } } }
        Divider()
        Button("Delete…", systemImage: "trash", role: .destructive) { deleting = f }
    }
    private func send(_ list: [() async throws -> URL]) {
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
