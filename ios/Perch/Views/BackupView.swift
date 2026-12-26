import Photos
import SwiftUI

struct BackupView: View {
    @State private var backup = Backup.shared
    @State private var library = Library.shared
    @State private var session = Session.shared
    @State private var settings = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(spacing: 18) {
                        if backup.on, let part = library.safePart(videos: backup.videos) { Ring(part: part) }
                        StatusCard()
                        if library.remoteCount > 0 {
                            Divider()
                            HStack {
                                figure(library.remoteCount.formatted(), "in Perch")
                                if backup.state == .running, backup.speed > 0 { figure("\(Int64(backup.speed).bytes)/s", "speed") }
                                figure(library.remoteBytes.bytes, "stored")
                            }
                        }
                    }
                    .padding(.vertical, 8)
                    Toggle("Back up this iPhone", isOn: .init(get: { backup.on }, set: { on in
                        Task {
                            if on, library.access == .notDetermined { await library.askAccess() }
                            if on, !library.canRead { return Toast.shared.show("Allow access to photos in Settings first", bad: true) }
                            withAnimation(.snappy) { backup.on = on }
                        }
                    }))
                    .accessibilityIdentifier("backup")
                } footer: { Text("New photos and videos go to your own server by themselves, in their original quality. Only you can see them there. Deleting a photo in Apple's Photos app never deletes it from Perch.") }

                if !backup.failures.isEmpty {
                    Section { NavigationLink { FailuresView() } label: { Label("\(counted(backup.failures.count, "photo")) couldn't be backed up", systemImage: "exclamationmark.triangle").foregroundStyle(.orange) } }
                }
                Section {
                    NavigationLink { FreeUpView() } label: { Label("Free up space on this iPhone", systemImage: "iphone.and.arrow.forward.outward") }
                    NavigationLink { HomeAddressView() } label: { LabeledContent { Text(session.account?.home == nil ? "Not set" : session.isHome ? "Connected" : "Not at home") } label: { Label("At home", systemImage: "house") } }
                }
                Section {
                    Toggle("Include videos", isOn: $backup.videos)
                    Toggle("Use mobile data", isOn: $backup.cellular)
                    Toggle("Keep the screen on while backing up", isOn: $backup.keepAwake)
                } footer: { Text("The first backup is quickest with Perch open and the iPhone charging. In between, iOS decides when Perch may work in the background. Swiping Perch away in the app switcher stops that until you open it again.") }
            }
            .navigationTitle("Backup")
            .toolbar { Button("Settings", systemImage: "gearshape") { settings = true } }
            .sheet(isPresented: $settings) { SettingsView() }
            .refreshable { await session.findHome(); await attempt { try await library.sync() }; backup.start() }
        }
    }
    private func figure(_ value: String, _ what: String) -> some View {
        VStack(spacing: 2) { Text(value).font(.headline).monospacedDigit().contentTransition(.numericText()); Text(what).font(.footnote).foregroundStyle(.secondary) }.frame(maxWidth: .infinity)
    }
}

/// How much of this iPhone is safely in Perch.
struct Ring: View {
    let part: Double
    /// Never says 100 before every last photo has arrived.
    private var percent: Int { part >= 1 ? 100 : min(99, Int(part * 100)) }
    var body: some View {
        ZStack {
            Circle().stroke(Session.shared.tint.opacity(0.15), lineWidth: 15)
            Circle().trim(from: 0, to: max(0.001, part)).stroke(Session.shared.tint, style: StrokeStyle(lineWidth: 15, lineCap: .round)).rotationEffect(.degrees(-90))
            VStack(spacing: 0) {
                Text("\(percent)%").font(.system(size: 42, weight: .bold, design: .rounded)).monospacedDigit().contentTransition(.numericText())
                Text("backed up").font(.subheadline).foregroundStyle(.secondary)
            }
        }
        .frame(width: 168, height: 168).padding(8).animation(.snappy(duration: 0.6), value: part)
        .accessibilityElement(children: .ignore).accessibilityLabel("\(percent) percent backed up")
    }
}

func roughly(_ seconds: Double) -> String {
    seconds < 90 ? "about a minute left" : seconds < 5400 ? "about \(Int((seconds / 60).rounded())) minutes left" : "about \(Int((seconds / 3600).rounded())) hours left"
}

struct StatusCard: View {
    @State private var backup = Backup.shared
    @State private var library = Library.shared
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 14) {
                Image(systemName: look.symbol).font(.system(size: 30, weight: .semibold)).foregroundStyle(look.color)
                    .symbolEffect(.pulse, isActive: backup.state == .running || backup.state == .checking).contentTransition(.symbolEffect(.replace)).frame(width: 44)
                VStack(alignment: .leading, spacing: 2) {
                    Text(look.title).font(.headline).contentTransition(.numericText()).accessibilityIdentifier("status")
                    Text(look.detail).font(.subheadline).foregroundStyle(.secondary)
                }
            }
            if backup.state == .running, backup.sent + backup.left > 0 {
                ProgressView(value: Double(backup.sent), total: Double(backup.sent + backup.left))
                HStack(spacing: 8) { ForEach(backup.now, id: \.localIdentifier) { Thumb(media: .photo(Item(id: $0.localIdentifier, asset: $0)), side: 52).clipShape(.rect(cornerRadius: 10)).transition(.scale.combined(with: .opacity)) } }.frame(height: 52)
            }
        }
        .padding(.vertical, 6).animation(.snappy, value: backup.left).animation(.snappy, value: backup.now)
    }
    private var look: (symbol: String, color: Color, title: String, detail: String) {
        switch backup.state {
        case .off: ("icloud.slash", .secondary, "Backup is off", library.remoteCount > 0 ? "\(counted(library.remoteCount, "item")) already in Perch" : "Your photos are only on this iPhone")
        case .checking: ("arrow.triangle.2.circlepath.icloud", Session.shared.tint, "Checking for new photos", "This takes a moment")
        case .running: ("arrow.up.circle.fill", Session.shared.tint, "Backing up \(counted(backup.left, "item"))", (Session.shared.isHome ? "Straight to your server" : "To \(Session.shared.address.host() ?? "your Perch")") + (backup.eta.map { ", \(roughly($0))" } ?? ""))
        case .done: ("checkmark.circle.fill", .green, "Everything is backed up", backup.lastDone.map { "Checked \($0.formatted(.relative(presentation: .named)))" } ?? "")
        case .waiting(let why): ("pause.circle.fill", .orange, why, backup.left > 0 ? "\(counted(backup.left, "item")) left. It goes on by itself." : "It goes on by itself.")
        }
    }
}
struct FailuresView: View {
    @State private var backup = Backup.shared
    var body: some View {
        List {
            Section {
                ForEach(backup.failures.values.sorted { $0.at > $1.at }) { f in
                    HStack(spacing: 14) {
                        if let a = Library.shared.asset(f.id) { Thumb(media: .photo(Item(id: f.id, asset: a)), side: 56).clipShape(.rect(cornerRadius: 10)) }
                        Text(f.why).font(.subheadline)
                    }
                }
            } footer: { Text("Perch tries these again once a day.") }
        }
        .navigationTitle("Not backed up")
        .toolbar { Button("Try again") { backup.retry() } }
    }
}

struct HomeAddressView: View {
    @State private var text = Session.shared.account?.home?.absoluteString ?? ""
    @State private var busy = false
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        Form {
            Section {
                TextField("192.168.0.20:3400", text: $text).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                Button(busy ? "Checking" : "Save") {
                    busy = true
                    Task { if await attempt({ try await Session.shared.setHome(text) }) { dismiss() }; busy = false }
                }
                .disabled(busy)
            } footer: { Text("On your home Wi-Fi, photos then go straight to your server instead of over the internet, which is much faster. Perch first checks that it is really your server. Everywhere else, and for uploads iOS finishes on its own, it uses your normal address. Leave it empty to turn this off.") }
        }
        .navigationTitle("At home")
    }
}

/// Removes photos from the phone once the server has confirmed it holds every file that belongs to them.
struct FreeUpView: View {
    @State private var library = Library.shared
    @AppStorage("keepDays") private var keepDays = 30
    @AppStorage("keepFavorites") private var keepFavorites = true
    @State private var safe: [PHAsset]?
    @State private var bytes: Int64 = 0
    @State private var problem: String?
    @State private var freed = false

    var body: some View {
        Form {
            Section {
                VStack(spacing: 10) {
                    if let safe {
                        Text(bytes.bytes).font(.system(size: 44, weight: .bold, design: .rounded)).contentTransition(.numericText())
                        Text(freed ? "Freed once you empty Recently Deleted in the Photos app" : safe.isEmpty ? "Nothing to remove right now" : "\(counted(safe.count, "item")) can go. Perch has them all.").foregroundStyle(.secondary).multilineTextAlignment(.center)
                    } else if let problem { Text(problem).foregroundStyle(.secondary) } else { ProgressView(); Text("Checking with your server").foregroundStyle(.secondary) }
                }
                .frame(maxWidth: .infinity).padding(.vertical, 18)
            }
            Section {
                Picker("Keep on this iPhone", selection: $keepDays) { Text("Nothing").tag(0); Text("Last 7 days").tag(7); Text("Last 30 days").tag(30); Text("Last 6 months").tag(182); Text("Last year").tag(365) }
                Toggle("Keep favorites", isOn: $keepFavorites)
            }
            Section {
                Button("Remove from this iPhone", role: .destructive) {
                    guard let list = safe else { return }
                    Task { if await attempt({ try await remove(list) }) { withAnimation { freed = true; safe = [] } } }
                }
                .disabled(safe?.isEmpty ?? true)
            } footer: { Text("They stay in Perch, and you still see them here. If you use iCloud Photos, this also removes them from iCloud and your other Apple devices. Make sure your server's data folder is backed up too: after this it holds the only copy.") }
        }
        .navigationTitle("Free up space").navigationBarTitleDisplayMode(.inline)
        .task(id: "\(keepDays) \(keepFavorites)") { await check() }
    }
    private func candidates() async -> [(PHAsset, RemotePhoto)] {
        let (assets, known, remote) = (library.assets, library.known, library.remote)
        let (limit, favorites) = (Date.now.addingTimeInterval(-Double(keepDays) * 86400), keepFavorites)
        return await Task.detached {
            var out: [(PHAsset, RemotePhoto)] = []
            assets.enumerateObjects { a, _, _ in
                guard a.creationDate ?? .now < limit || limit.timeIntervalSinceNow > -60, !(favorites && a.isFavorite), a.canPerform(.delete),
                      let k = known[a.localIdentifier], k.modified == a.changedAt, let p = remote[k.id], p.isLive else { return }
                if a.mediaSubtypes.contains(.photoLive), !p.has("live") { return }
                out.append((a, p))
            }
            return out
        }.value
    }
    private func check() async {
        safe = nil
        problem = nil
        freed = false
        do {
            try await library.sync()
            let list = await candidates()
            let ids = Array(Set(list.map(\.1.id)))
            var good = Set<String>()
            for s in stride(from: 0, to: ids.count, by: 500) { good.formUnion(try await Session.shared.api.intact(Array(ids[s..<min(s + 500, ids.count)]))) }
            try Task.checkCancellation()
            let ok = list.filter { good.contains($0.1.id) }
            withAnimation { bytes = ok.reduce(0) { $0 + $1.1.allBytes }; safe = ok.map(\.0) }
        } catch is CancellationError {} catch { problem = error.localizedDescription }
    }
    /// Checks once more right before anything goes, in case something changed while the page was open.
    private func remove(_ list: [PHAsset]) async throws {
        try await library.sync()
        let mine = Set(list.map(\.localIdentifier))
        let now = await candidates().filter { mine.contains($0.0.localIdentifier) }
        var good = Set<String>()
        for s in stride(from: 0, to: now.count, by: 500) { good.formUnion(try await Session.shared.api.intact(now[s..<min(s + 500, now.count)].map(\.1.id))) }
        let ok = now.filter { good.contains($0.1.id) }.map(\.0)
        guard ok.count == list.count else {
            await check()
            throw PhotoError(message: "Some photos changed meanwhile. Look again and try once more.")
        }
        try await library.deleteFromPhone(ok)
    }
}

struct TrashView: View {
    @State private var library = Library.shared
    @State private var erasing: [RemotePhoto]?
    var body: some View {
        Group {
            if library.trash.isEmpty { ContentUnavailableView("Nothing deleted", systemImage: "trash", description: Text("Photos you delete from Perch wait here for \(counted(Session.shared.site.trashDays ?? 7, "day")).")) } else {
                List(library.trash) { p in
                    HStack(spacing: 14) {
                        Thumb(media: .photo(Item(id: p.id, remote: p)), side: 60).clipShape(.rect(cornerRadius: 10))
                        VStack(alignment: .leading, spacing: 2) { Text(p.name).lineLimit(1); Text(p.date.formatted(date: .abbreviated, time: .omitted)).font(.caption).foregroundStyle(.secondary) }
                        Spacer()
                        Button("Restore") { Task { await attempt { try await library.restore([p]) } } }.buttonStyle(.bordered).buttonBorderShape(.capsule).controlSize(.small)
                    }
                    .swipeActions { Button("Erase", role: .destructive) { erasing = [p] } }
                }
                .toolbar {
                    Menu("All", systemImage: "ellipsis.circle") {
                        Button("Restore all", systemImage: "arrow.uturn.backward") { let all = library.trash; Task { await attempt { try await library.restore(all) } } }
                        Button("Erase all…", systemImage: "trash", role: .destructive) { erasing = library.trash }
                    }
                }
            }
        }
        .navigationTitle("Recently deleted").navigationBarTitleDisplayMode(.inline)
        .confirmationDialog("Erase for good?", isPresented: .init(get: { erasing != nil }, set: { if !$0 { erasing = nil } }), titleVisibility: .visible, presenting: erasing) { list in
            Button("Erase \(counted(list.count, "photo"))", role: .destructive) { Task { await attempt { try await library.erase(list) } } }
        } message: { _ in Text("This can't be undone.") }
    }
}
