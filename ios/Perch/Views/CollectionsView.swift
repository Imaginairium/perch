import SwiftUI

/// Photos sorted by themselves: nothing here has to be kept in order by hand.
struct CollectionsView: View {
    @State private var library = Library.shared
    private var albums: [Filter] { Filter.albums.filter { library.shelves[$0] != nil } }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if !library.memories.isEmpty {
                        ScrollView(.horizontal) {
                            LazyHStack(spacing: 12) {
                                ForEach(library.memories) { m in
                                    NavigationLink { Shelved(title: "On this day", source: .memory(m.id)) } label: {
                                        Cover(item: m.items[0], height: 200) {
                                            VStack(alignment: .leading, spacing: 2) { Text("On this day").font(.title2.bold()); Text("\(counted(m.id, "year")) ago, \(counted(m.items.count, "photo"))").font(.subheadline) }
                                            Spacer()
                                        }
                                        .containerRelativeFrame(.horizontal)
                                    }
                                    .buttonStyle(Press())
                                }
                            }
                            .scrollTargetLayout()
                        }
                        .scrollIndicators(.hidden).scrollTargetBehavior(.viewAligned).contentMargins(.horizontal, 16, for: .scrollContent)
                    }
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 12)], spacing: 12) {
                        ForEach(albums) { f in
                            NavigationLink { Shelved(title: f.rawValue, source: .filter(f)) } label: {
                                Cover(item: library.shelves[f]?.cover, height: 118) {
                                    Image(systemName: f.symbol).font(.subheadline.bold()); Text(f.rawValue).font(.subheadline.bold()).lineLimit(1); Spacer(minLength: 4)
                                    Text((library.shelves[f]?.count ?? 0).formatted()).font(.footnote).monospacedDigit()
                                }
                            }
                            .buttonStyle(Press())
                        }
                    }
                    .padding(.horizontal, 16)
                    VStack(spacing: 0) {
                        ForEach(Filter.lists) { f in
                            NavigationLink { Shelved(title: f.rawValue, source: .filter(f)) } label: { line(f.rawValue, f.symbol, library.shelves[f]?.count ?? 0) }
                            Divider().padding(.leading, 52)
                        }
                        NavigationLink { TrashView() } label: { line("Recently deleted", "trash", library.trash.count) }
                    }
                    .buttonStyle(.plain).background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 22)).padding(.horizontal, 16)
                }
                .padding(.vertical, 8)
            }
            .overlay { if library.loaded, library.all.isEmpty { ContentUnavailableView("Nothing to sort yet", systemImage: "square.stack", description: Text("Your photos show up here by themselves.")) } }
            .navigationTitle("Collections")
            .toolbar { NavigationLink { SearchView() } label: { Label("Search", systemImage: "magnifyingglass") } }
            .refreshable { await attempt { try await library.sync() } }
        }
    }
    private func line(_ title: String, _ symbol: String, _ n: Int) -> some View {
        HStack(spacing: 14) {
            Image(systemName: symbol).foregroundStyle(Session.shared.tint).frame(width: 24)
            Text(title)
            Spacer()
            Text(n.formatted()).foregroundStyle(.secondary).monospacedDigit()
            Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 14).frame(minHeight: 52).contentShape(.rect)
    }
}

/// One collection, opened.
struct Shelved: View {
    let title: String
    let source: Source
    @State private var goal: String?
    @State private var picking = false
    var body: some View {
        Gallery(source: source, goal: $goal, picking: $picking) { EmptyView() }
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline).navigationBarBackButtonHidden(picking)
    }
}

struct SearchView: View {
    @State private var typed = ""
    @State private var text = ""
    @State private var goal: String?
    @State private var picking = false
    @State private var shown = true
    var body: some View {
        Group {
            if text.isEmpty { ContentUnavailableView("Search your photos", systemImage: "magnifyingglass", description: Text("Try a month, a year, a name, or a kind such as “videos”.")) } else {
                Gallery(source: .search(text), goal: $goal, picking: $picking) { EmptyView() }
            }
        }
        .navigationTitle("Search").navigationBarTitleDisplayMode(.inline)
        .searchable(text: $typed, isPresented: $shown, placement: .navigationBarDrawer(displayMode: .always), prompt: "March 2024, videos, IMG_1234")
        .task(id: typed) { try? await Task.sleep(for: .milliseconds(250)); if !Task.isCancelled { text = typed.trimmingCharacters(in: .whitespaces) } }
    }
}
