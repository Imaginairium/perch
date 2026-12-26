import AppIntents
import UIKit

/// For the Shortcuts app and Siri. With "Show in Share Sheet" turned on in a shortcut, it also works from other apps.
struct UploadIntent: AppIntent {
    static let title: LocalizedStringResource = "Upload to Perch"
    static let description = IntentDescription("Uploads pictures or videos to Files and copies their links.")
    @Parameter(title: "Files", supportedTypeIdentifiers: ["public.image", "public.movie"]) var files: [IntentFile]
    static var parameterSummary: some ParameterSummary { Summary("Upload \(\.$files) to Perch") }

    @MainActor func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        guard Session.shared.account != nil else { throw PhotoError(message: "Open Perch and sign in first") }
        var links: [String] = []
        for f in files {
            let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: tmp) }
            if let url = f.fileURL {
                let open = url.startAccessingSecurityScopedResource()
                defer { if open { url.stopAccessingSecurityScopedResource() } }
                try FileManager.default.copyItem(at: url, to: tmp)
            } else { try f.data.write(to: tmp) }
            links.append(Session.shared.link(try await Files.shared.upload(tmp, name: f.filename)))
        }
        let text = links.joined(separator: "\n")
        UIPasteboard.general.string = text
        return .result(value: text, dialog: links.count == 1 ? "Uploaded. The link is copied." : "Uploaded \(links.count) files. The links are copied.")
    }
}

struct PerchShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: UploadIntent(), phrases: ["Upload to \(.applicationName)"], shortTitle: "Upload to Perch", systemImageName: "square.and.arrow.up")
    }
}
