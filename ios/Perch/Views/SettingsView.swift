import SwiftUI

/// Light, dark, or whatever the iPhone is set to.
enum Look: String, CaseIterable, Identifiable {
    case auto = "Automatic", light = "Light", dark = "Dark"
    var id: String { rawValue }
    private var style: UIUserInterfaceStyle { switch self { case .auto: .unspecified; case .light: .light; case .dark: .dark } }
    /// Set on the window, so open sheets change along with everything else.
    @MainActor static func apply(animated: Bool = true) {
        let look = UserDefaults.standard.string(forKey: "look").flatMap(Look.init) ?? .auto
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
            for w in scene.windows where w.overrideUserInterfaceStyle != look.style {
                if animated { UIView.transition(with: w, duration: 0.3, options: [.transitionCrossDissolve, .allowUserInteraction]) { w.overrideUserInterfaceStyle = look.style } } else { w.overrideUserInterfaceStyle = look.style }
            }
        }
    }
}

struct SettingsView: View {
    @State private var session = Session.shared
    @AppStorage("look") private var look = Look.auto
    @State private var signingOut = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section("Appearance") {
                    Picker("Appearance", selection: $look) { ForEach(Look.allCases) { Text($0.rawValue).tag($0) } }.pickerStyle(.segmented).listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                }
                Section("Your Perch") {
                    LabeledContent("Address", value: session.address.absoluteString.replacingOccurrences(of: "https://", with: ""))
                    NavigationLink { HomeAddressView() } label: { LabeledContent("At home", value: session.account?.home == nil ? "Not set" : session.isHome ? "Connected" : "Not at home") }
                }
                Section { NavigationLink { AboutView() } label: { LabeledContent { Text(Versions.app) } label: { Label("About Perch", systemImage: "info.circle") } } }
                Section {
                    Button("Sign out", role: .destructive) { signingOut = true }
                        .confirmationDialog("Sign out?", isPresented: $signingOut, titleVisibility: .visible) { Button("Sign out", role: .destructive) { Task { await session.signOut() } } } message: { Text("Backup stops. Everything already in Perch stays there.") }
                }
            }
            .navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
        }
        .onChange(of: look) { Look.apply() }
    }
}

struct AboutView: View {
    @State private var session = Session.shared
    private static let project = "https://github.com/Imaginairium/perch"
    private static let thanks: [(String, String, String)] = [
        ("Zipline", "Inspiration", "https://github.com/diced/zipline"), ("Fireshare", "Inspiration", "https://github.com/ShaneIsrael/fireshare"),
        ("sharp", "Pictures", "https://github.com/lovell/sharp"), ("FFmpeg", "Video", "https://github.com/FFmpeg/FFmpeg"), ("libheif", "iPhone photos", "https://github.com/strukturag/libheif"), ("Fastify", "Server", "https://github.com/fastify/fastify"),
    ]
    private static let news = ["Select several files to copy their links, favorite or delete them", "Paste a copied picture or GIF into Files", "Hold a finger on a picture to see all of it, and GIFs play", "Files scrolls more smoothly with many uploads"]

    var body: some View {
        Form {
            VStack(spacing: 6) {
                Image("Mark").resizable().frame(width: 92, height: 92).clipShape(.rect(cornerRadius: 24)).accessibilityHidden(true)
                Text("Perch").font(.title.bold()).padding(.top, 6)
                Text("App \(Versions.app)\(session.serverVersion.map { ", server \($0)" } ?? "")").font(.subheadline).foregroundStyle(.secondary)
                if let a = session.advice { Text(a).font(.subheadline).foregroundStyle(.orange).multilineTextAlignment(.center) }
            }
            .frame(maxWidth: .infinity).listRowBackground(Color.clear)
            Section {
                VStack(alignment: .leading, spacing: 14) {
                    HStack(spacing: 14) {
                        Image("GitHub").resizable().renderingMode(.template).frame(width: 38, height: 38).accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 1) { Text("Imaginairium/perch").font(.headline); Text("Made in the open on GitHub").font(.subheadline).foregroundStyle(.secondary) }
                    }
                    HStack(spacing: 10) {
                        Link(destination: URL(string: Self.project)!) { Label("View project", systemImage: "star").foregroundStyle(.white).frame(maxWidth: .infinity) }.buttonStyle(.borderedProminent)
                        Link(destination: URL(string: Self.project + "/issues")!) { Label("Report a bug", systemImage: "ladybug").frame(maxWidth: .infinity) }.buttonStyle(.bordered)
                    }
                    .font(.subheadline.weight(.semibold)).buttonBorderShape(.capsule).controlSize(.large).lineLimit(1).minimumScaleFactor(0.8)
                }
                .padding(.vertical, 6)
            }
            Section("New in this version") { ForEach(Self.news, id: \.self) { Label($0, systemImage: "checkmark").labelStyle(.titleAndIcon) } }
            Section("With thanks to") {
                ForEach(Self.thanks, id: \.0) { name, what, link in
                    Link(destination: URL(string: link)!) { LabeledContent(name) { Text(what) } }.foregroundStyle(.primary)
                }
            }
        }
        .navigationTitle("About").navigationBarTitleDisplayMode(.inline)
    }
}
