import CoreTransferable
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

/// The uploads you also see under Files on the site.
@MainActor @Observable final class Files {
    static let shared = Files()
    private(set) var items: [FileItem] = []
    private(set) var loaded = false
    var error: String?
    struct Sending: Identifiable { var id = UUID().uuidString; var name: String; var progress = 0.0 }
    private(set) var sending: [Sending] = []

    func clear() { items = []; loaded = false }
    func refresh() async {
        do {
            let list: [FileItem] = try await Session.shared.api.call("GET", "/api/items")
            withAnimation(.snappy) { items = list; loaded = true; error = nil }
        } catch is CancellationError {} catch { self.error = error.localizedDescription }
    }
    func add(_ f: FileItem) { if !items.contains(where: { $0.id == f.id }) { withAnimation(.snappy) { items.insert(f, at: 0) } } }

    /// Uploads a file and returns it. Pictures lose their location first, because Files are meant for sharing.
    func upload(_ file: URL, name: String) async throws -> FileItem {
        let s = Sending(name: name)
        withAnimation(.snappy) { sending.append(s) }
        defer { withAnimation(.snappy) { sending.removeAll { $0.id == s.id } } }
        let hold = UIApplication.shared.beginBackgroundTask()
        defer { UIApplication.shared.endBackgroundTask(hold) }
        let (ready, ext) = try await Task.detached { try Self.cleaned(file) }.value
        defer { if ready != file { try? FileManager.default.removeItem(at: ready) } }
        let shown = ext.map { "\((name as NSString).deletingPathExtension).\($0)" } ?? name
        for attempt in 0... {
            do {
                let f = try await Session.shared.api.upload(ready, name: shown, id: s.id) { p in
                    Task { @MainActor in if let i = self.sending.firstIndex(where: { $0.id == s.id }) { self.sending[i].progress = p } }
                }
                add(f)
                return f
            } catch let e as PerchError where e.isConnection && attempt < 3 { try await Task.sleep(for: .seconds(2 << attempt)) }
        }
        throw CancellationError()
    }
    /// HEIC becomes JPEG, so everyone can open it. JPEGs are written again without location. Other files stay as they are.
    private nonisolated static func cleaned(_ file: URL) throws -> (URL, String?) {
        guard let src = CGImageSourceCreateWithURL(file as CFURL, nil), let type = CGImageSourceGetType(src).flatMap({ UTType($0 as String) }) else { return (file, nil) }
        let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let strip: [CFString: Any] = [kCGImagePropertyGPSDictionary: kCFNull!]
        let keepsData = type.conforms(to: .jpeg)
        guard keepsData || type.conforms(to: .heic) || type.conforms(to: .heif) || type.conforms(to: .tiff) || type.conforms(to: .rawImage) else { return (file, nil) }
        guard let to = CGImageDestinationCreateWithURL(out as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { return (file, nil) }
        CGImageDestinationAddImageFromSource(to, src, 0, strip.merging([kCGImageDestinationLossyCompressionQuality: 0.93]) { $1 } as CFDictionary)
        guard CGImageDestinationFinalize(to) else { throw PhotoError(message: "This picture couldn't be read") }
        return (out, "jpg")
    }

    func edit(_ f: FileItem, _ patch: [String: Any]) async throws {
        let new: FileItem = try await Session.shared.api.call("PATCH", "/api/items/\(f.id)", patch)
        if let i = items.firstIndex(where: { $0.id == f.id }) { withAnimation(.snappy) { items[i] = new } }
    }
    func delete(_ list: [FileItem]) async throws {
        let ids = list.map(\.id)
        try await Session.shared.api.tell("POST", "/api/delete", ["ids": ids])
        withAnimation(.snappy) { items.removeAll { ids.contains($0.id) } }
    }
}

/// A picked photo or video, copied to a place the app may read.
struct Picked: Transferable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .movie) { try Self(copy: $0.file) }
        FileRepresentation(importedContentType: .image) { try Self(copy: $0.file) }
    }
    init(copy file: URL) throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        url = dir.appendingPathComponent(file.lastPathComponent)
        try FileManager.default.copyItem(at: file, to: url)
    }
}
