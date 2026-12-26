import SwiftUI

struct RootView: View {
    @State private var session = Session.shared
    @State private var tab = "photos"
    @State private var opened: String?

    var body: some View {
        Group {
            if session.account == nil { SignInView().transition(.opacity) } else {
                TabView(selection: $tab) {
                    PhotosView().tabItem { Label("Photos", systemImage: "photo.on.rectangle.angled") }.tag("photos")
                    CollectionsView().tabItem { Label("Collections", systemImage: "square.stack") }.tag("collections")
                    FilesView().tabItem { Label("Files", systemImage: "link") }.tag("files")
                    BackupView().tabItem { Label("Backup", systemImage: "arrow.triangle.2.circlepath.icloud") }.tag("backup")
                }
                .transition(.opacity)
            }
        }
        .tint(session.tint)
        .onAppear { Look.apply(animated: false) }
        .animation(.snappy, value: session.account == nil)
        .overlay(alignment: .bottom) { ToastView().padding(.bottom, 70) }
        .onOpenURL { url in // "Open in Perch" from another app
            guard url.isFileURL, session.account != nil else { return }
            tab = "files"
            let open = url.startAccessingSecurityScopedResource()
            Task {
                defer { if open { url.stopAccessingSecurityScopedResource() }; try? FileManager.default.removeItem(at: url) }
                await attempt { let f = try await Files.shared.upload(url, name: url.lastPathComponent); copy(session.link(f)) }
            }
        }
    }
}

/// Short messages at the bottom of the screen.
@MainActor @Observable final class Toast {
    static let shared = Toast()
    private(set) var text: String?
    private(set) var bad = false
    private var timer: Task<Void, Never>?
    func show(_ t: String, bad: Bool = false) {
        withAnimation(.bouncy) { text = t; self.bad = bad }
        timer?.cancel()
        timer = Task {
            try? await Task.sleep(for: .seconds(bad ? 5 : 2.5))
            if !Task.isCancelled { withAnimation(.snappy) { text = nil } }
        }
    }
}
struct ToastView: View {
    @State private var toast = Toast.shared
    var body: some View {
        if let t = toast.text {
            Label(t, systemImage: toast.bad ? "exclamationmark.triangle.fill" : "checkmark.circle.fill")
                .font(.subheadline.weight(.medium))
                .padding(.horizontal, 18).padding(.vertical, 12)
                .background(.regularMaterial, in: .capsule)
                .shadow(color: .black.opacity(0.18), radius: 14, y: 4)
                .padding(.horizontal, 20)
                .transition(.move(edge: .bottom).combined(with: .opacity).combined(with: .scale(scale: 0.9)))
                .accessibilityAddTraits(.isStaticText)
                .allowsHitTesting(false)
        }
    }
}
@MainActor func copy(_ link: String, _ said: String = "Link copied") {
    UIPasteboard.general.string = link
    UINotificationFeedbackGenerator().notificationOccurred(.success)
    Toast.shared.show(said)
}
/// Does something that can fail, and says so if it does.
@MainActor @discardableResult func attempt(_ job: () async throws -> Void) async -> Bool {
    do { try await job(); return true } catch is CancellationError {} catch { Toast.shared.show(error.localizedDescription, bad: true) }
    return false
}

struct SignInView: View {
    @AppStorage("lastAddress") private var address = ""
    @State private var password = ""
    @State private var busy = false
    @State private var wrong: String?
    @State private var shake = 0
    @FocusState private var focus: Int?

    var body: some View {
        ScrollView {
            VStack(spacing: 22) {
                Image("Mark").resizable().frame(width: 92, height: 92).clipShape(.rect(cornerRadius: 24)).padding(.top, 60).accessibilityHidden(true)
                VStack(spacing: 8) {
                    Text("Welcome to Perch").font(.largeTitle.bold())
                    Text("Sign in to your own Perch to back up your photos and share links.").foregroundStyle(.secondary).multilineTextAlignment(.center)
                }
                VStack(spacing: 12) {
                    TextField("Address, such as perch.example.com", text: $address)
                        .textContentType(.URL).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .submitLabel(.next).focused($focus, equals: 0).onSubmit { focus = 1 }.accessibilityIdentifier("address").modifier(Box())
                    SecureField("Password", text: $password).textContentType(.password).submitLabel(.go).focused($focus, equals: 1).onSubmit(go).accessibilityIdentifier("password").modifier(Box())
                }
                .keyframeAnimator(initialValue: 0.0, trigger: shake) { v, x in v.offset(x: x) } keyframes: { _ in
                    KeyframeTrack { for x in [-9.0, 8, -5, 3, 0] { LinearKeyframe(x, duration: 0.07) } }
                }
                if let text = wrong ?? Session.shared.notice { Text(text).font(.callout).foregroundStyle(wrong == nil ? Color.secondary : .red).multilineTextAlignment(.center) }
                Button(action: go) {
                    ZStack { Text("Sign in").opacity(busy ? 0 : 1); if busy { ProgressView().tint(.white) } }.font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6)
                }
                .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).controlSize(.large).disabled(busy || address.isEmpty || password.isEmpty)
            }
            .padding(24).frame(maxWidth: 480).frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
    }
    private struct Box: ViewModifier {
        func body(content: Content) -> some View { content.padding(16).background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 16)) }
    }
    private func go() {
        guard !busy, !address.isEmpty, !password.isEmpty else { return }
        busy = true
        wrong = nil
        Task {
            do {
                try await Session.shared.signIn(address: address, password: password)
                focus = nil
                try? await Library.shared.sync()
            } catch { wrong = error.localizedDescription; shake += 1 }
            busy = false
        }
    }
}
