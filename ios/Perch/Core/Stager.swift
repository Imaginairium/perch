import CryptoKit
import Photos
import UIKit
import UniformTypeIdentifiers

/// A photo made ready to send: its files cut into pieces in a folder, with checksums.
struct Job: Codable, Sendable {
    var folder: String
    var asset: String
    var modified: Int64
    var taken: Int64
    var fav: Bool
    var name: String
    var files: [OutgoingFile]

    var url: URL { Folder.staging.appendingPathComponent(folder) }
    var bytes: Int64 { files.reduce(0) { $0 + $1.size } }
    func piece(_ role: String, _ n: Int) -> URL { url.appendingPathComponent("\(role).\(n)") }
    func remove() { try? FileManager.default.removeItem(at: url) }
}

/// Something is wrong with this one photo. The others can go on.
struct PhotoError: LocalizedError { var message: String; var errorDescription: String? { message } }

enum Stager {
    static let pieceSize = 16 * 1024 * 1024
    /// What the server can show. Anything else is sent as a picture of it, together with the file itself.
    private static let shown = [UTType.jpeg, .png, .gif, .webP, .heic, .heif, .mpeg4Movie, .quickTimeMovie, .appleProtectedMPEG4Video] + [UTType("public.avif"), UTType("com.apple.m4v-video")].compactMap { $0 }

    static func folderName(_ asset: PHAsset) -> String {
        SHA256.hash(data: Data("\(asset.localIdentifier) \(asset.changedAt)".utf8)).prefix(12).hex
    }
    static func ready(_ folder: String) -> Job? {
        (try? Data(contentsOf: Folder.staging.appendingPathComponent(folder).appendingPathComponent("job.json"))).flatMap { try? JSONDecoder().decode(Job.self, from: $0) }
    }
    /// Everything made ready earlier and not sent yet.
    static func waiting() -> [Job] {
        ((try? FileManager.default.contentsOfDirectory(atPath: Folder.staging.path)) ?? []).compactMap(ready)
    }
    /// Removes leftovers: half-made folders, and photos that were deleted or changed since.
    static func tidy(keep: Set<String>) {
        for name in (try? FileManager.default.contentsOfDirectory(atPath: Folder.staging.path)) ?? [] where !keep.contains(name) {
            try? FileManager.default.removeItem(at: Folder.staging.appendingPathComponent(name))
        }
    }

    static func job(for asset: PHAsset) async throws -> Job {
        let folder = folderName(asset)
        if let old = ready(folder), complete(old) { return old }
        let dir = Folder.staging.appendingPathComponent(folder)
        try? FileManager.default.removeItem(at: dir)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        do {
            let (name, files) = try await write(asset, to: dir)
            let job = Job(folder: folder, asset: asset.localIdentifier, modified: asset.changedAt, taken: (asset.creationDate ?? .now).ms, fav: asset.isFavorite, name: name, files: files)
            try JSONEncoder().encode(job).write(to: dir.appendingPathComponent("job.json"), options: .atomic)
            return job
        } catch {
            try? FileManager.default.removeItem(at: dir)
            throw error
        }
    }
    private static func complete(_ job: Job) -> Bool {
        job.files.allSatisfy { f in (0..<pieces(f.size)).allSatisfy { FileManager.default.fileExists(atPath: job.piece(f.role, $0).path) } }
    }
    static func pieces(_ size: Int64) -> Int { Int((size + Int64(pieceSize) - 1) / Int64(pieceSize)) }

    private static func write(_ asset: PHAsset, to dir: URL) async throws -> (String, [OutgoingFile]) {
        let all = PHAssetResource.assetResources(for: asset)
        func pick(_ types: PHAssetResourceType...) -> PHAssetResource? { types.lazy.compactMap { t in all.first { $0.type == t } }.first }
        let video = asset.mediaType == .video
        let original = video ? pick(.video) : pick(.photo)
        let edited = video ? pick(.fullSizeVideo) : pick(.fullSizePhoto)
        guard let main = edited ?? original else { throw PhotoError(message: "iOS didn't hand over this file") }
        let name = original?.originalFilename ?? main.originalFilename
        var files: [OutgoingFile] = []
        func add(_ role: String, _ r: PHAssetResource) async throws {
            files.append(try await copy(r, role: role, name: r === main && r !== original ? named(name, like: r.originalFilename) : r.originalFilename, to: dir))
        }

        let type = UTType(main.uniformTypeIdentifier)
        let ok = type.map { t in shown.contains { t.conforms(to: $0) } } ?? false
        if ok { try await add("main", main) } else {
            guard !video else { throw PhotoError(message: "Perch can't show this kind of video") }
            let jpeg = try await render(asset)
            var out = PieceWriter(dir: dir, role: "main")
            try out.write(jpeg)
            files.append(try out.finish(name: named(name, like: "x.jpg")))
            if edited != nil { try await add("raw", main) }
        }
        if let original, original !== main || !ok { try await add("original", original) }
        if asset.mediaSubtypes.contains(.photoLive), let clip = pick(.fullSizePairedVideo, .pairedVideo) { try await add("live", clip) }
        if let raw = pick(.alternatePhoto), !files.contains(where: { $0.role == "raw" }) { try await add("raw", raw) }
        return (name, files)
    }
    private static func named(_ name: String, like other: String) -> String {
        "\((name as NSString).deletingPathExtension).\((other as NSString).pathExtension)"
    }

    private static func render(_ asset: PHAsset) async throws -> Data {
        let o = PHImageRequestOptions()
        o.deliveryMode = .highQualityFormat
        o.isNetworkAccessAllowed = true
        o.version = .current
        let image: UIImage? = await withCheckedContinuation { done in
            PHImageManager.default().requestImage(for: asset, targetSize: PHImageManagerMaximumSize, contentMode: .default, options: o) { image, _ in done.resume(returning: image) }
        }
        guard let data = image?.jpegData(compressionQuality: 0.95) else { throw PhotoError(message: "iOS couldn't open this picture") }
        return data
    }

    /// Reads a file out of the photo library once: it is cut, saved and checksummed on the way.
    private static func copy(_ r: PHAssetResource, role: String, name: String, to dir: URL) async throws -> OutgoingFile {
        let o = PHAssetResourceRequestOptions()
        o.isNetworkAccessAllowed = true // originals may still be in iCloud
        let box = Box(PieceWriter(dir: dir, role: role))
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { done in
                box.request = PHAssetResourceManager.default().requestData(for: r, options: o) { data in
                    if box.error == nil { do { try box.writer.write(data) } catch { box.error = error } }
                } completionHandler: { error in
                    do {
                        if box.cancelled { throw CancellationError() }
                        if let e = box.error { throw e }
                        if let error { throw problem(error) }
                        done.resume(returning: try box.writer.finish(name: name))
                    } catch { done.resume(throwing: error) }
                }
                if box.cancelled { PHAssetResourceManager.default().cancelDataRequest(box.request) }
            }
        } onCancel: {
            box.cancelled = true
            PHAssetResourceManager.default().cancelDataRequest(box.request)
        }
    }
    private static func problem(_ error: Error) -> Error {
        if (error as? PHPhotosError)?.code == .networkAccessRequired || (error as NSError).domain == NSURLErrorDomain { return PhotoError(message: "The original is still in iCloud and couldn't be fetched") }
        return PhotoError(message: "iOS couldn't read this file: \(error.localizedDescription)")
    }
    private final class Box: @unchecked Sendable {
        var writer: PieceWriter
        var request: PHAssetResourceDataRequestID = PHInvalidAssetResourceDataRequestID
        var error: Error?
        var cancelled = false
        init(_ w: PieceWriter) { writer = w }
    }
}

struct PieceWriter {
    let dir: URL
    let role: String
    private var hash = SHA256()
    private var size: Int64 = 0
    private var handle: FileHandle?
    private var room = 0
    private var n = 0
    init(dir: URL, role: String) { self.dir = dir; self.role = role }

    mutating func write(_ data: Data) throws {
        hash.update(data: data)
        size += Int64(data.count)
        var rest = data[...]
        while !rest.isEmpty {
            if room == 0 {
                try handle?.close()
                let url = dir.appendingPathComponent("\(role).\(n)")
                guard FileManager.default.createFile(atPath: url.path, contents: nil) else { throw PerchError(status: 1, message: "This iPhone is out of space") }
                handle = try FileHandle(forWritingTo: url)
                n += 1
                room = Stager.pieceSize
            }
            let part = rest.prefix(room)
            do { try handle!.write(contentsOf: part) } catch { throw PerchError(status: 1, message: "This iPhone is out of space") }
            room -= part.count
            rest = rest.dropFirst(part.count)
        }
    }
    mutating func finish(name: String) throws -> OutgoingFile {
        try handle?.close()
        handle = nil
        guard size > 0 else { throw PhotoError(message: "This file is empty") }
        return OutgoingFile(role: role, name: name, size: size, hash: hash.finalize().hex)
    }
}
