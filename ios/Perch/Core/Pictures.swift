import ImageIO
import Photos
import UIKit

/// Small previews and full pictures, from the phone when it has them and from the server otherwise.
final class Pictures: @unchecked Sendable {
    static let shared = Pictures()
    let phone = PHCachingImageManager()
    private let small = NSCache<NSString, UIImage>()
    private init() { small.totalCostLimit = 150_000_000 }
    func clear() { small.removeAllObjects() }

    func cached(_ key: String) -> UIImage? { small.object(forKey: key as NSString) }

    /// First a quick rough one, then the sharp one.
    func thumb(_ asset: PHAsset, side: CGFloat) -> AsyncStream<UIImage> {
        AsyncStream { out in
            let o = PHImageRequestOptions()
            o.deliveryMode = .opportunistic
            o.resizeMode = .fast
            o.isNetworkAccessAllowed = true
            let id = phone.requestImage(for: asset, targetSize: CGSize(width: side, height: side), contentMode: .aspectFill, options: o) { image, info in
                if let image { out.yield(image) }
                if (info?[PHImageResultIsDegradedKey] as? Bool) != true { out.finish() }
            }
            out.onTermination = { [phone] _ in phone.cancelImageRequest(id) }
        }
    }
    func thumb(path: String) async -> UIImage? {
        if let c = cached(path) { return c }
        guard let image = await remote(path, side: 720) else { return nil }
        small.setObject(image, forKey: path as NSString, cost: Int(image.size.width * image.size.height * image.scale * image.scale * 4))
        return image
    }
    func remote(_ path: String, side: CGFloat) async -> UIImage? {
        let api = await Session.shared.api
        guard let data = try? await api.data(api.request("GET", path)) else { return nil }
        return await Task.detached(priority: .userInitiated) { Self.decode(data, side: side) }.value
    }
    /// Decodes straight to the size that is needed, off the main thread.
    static func decode(_ data: Data, side: CGFloat) -> UIImage? {
        guard let src = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary) else { return nil }
        let o: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: side, kCGImageSourceShouldCacheImmediately: true]
        return CGImageSourceCreateThumbnailAtIndex(src, 0, o as CFDictionary).map { UIImage(cgImage: $0) }
    }
    func full(_ asset: PHAsset) -> AsyncStream<UIImage> {
        AsyncStream { out in
            let o = PHImageRequestOptions()
            o.deliveryMode = .opportunistic
            o.isNetworkAccessAllowed = true
            let id = phone.requestImage(for: asset, targetSize: CGSize(width: 3200, height: 3200), contentMode: .aspectFit, options: o) { image, info in
                if let image { out.yield(image) }
                if (info?[PHImageResultIsDegradedKey] as? Bool) != true { out.finish() }
            }
            out.onTermination = { [phone] _ in phone.cancelImageRequest(id) }
        }
    }

    /// Fetches an original (or, with a role, a file that belongs to it) into a temporary file.
    func download(_ p: RemotePhoto, role: String?) async throws -> URL {
        let ext = role.flatMap { r in p.parts.first { $0.role == r }?.ext } ?? p.ext
        return try await download(role.map { "/api/photos/\(p.id)/part/\($0)" } ?? "/api/photos/\(p.id)/file", name: p.name, ext: ext, size: role == nil ? p.size : p.parts.first { $0.role == role }?.size)
    }
    func download(_ path: String, name: String, ext: String, size: Int64? = nil) async throws -> URL {
        let api = await Session.shared.api
        var r = api.request("GET", path)
        r.cachePolicy = .reloadIgnoringLocalCacheData
        do {
            let (tmp, response) = try await API.session.download(for: r)
            if (response as? HTTPURLResponse)?.statusCode != 200 {
                defer { try? FileManager.default.removeItem(at: tmp) }
                try API.check((try? Data(contentsOf: tmp)) ?? Data(), response)
            }
            let got = (try FileManager.default.attributesOfItem(atPath: tmp.path)[.size] as? NSNumber)?.int64Value
            if let size, got != size { throw PerchError(message: "The download was cut off") }
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let safe = name.replacingOccurrences(of: "/", with: "-")
            let out = dir.appendingPathComponent("\(safe.isEmpty ? "Photo" : safe).\(ext)")
            try FileManager.default.moveItem(at: tmp, to: out)
            return out
        } catch { throw API.readable(error) }
    }
    /// The phone's own file, for the share sheet.
    func export(_ asset: PHAsset) async throws -> URL {
        let all = PHAssetResource.assetResources(for: asset)
        let order: [PHAssetResourceType] = asset.mediaType == .video ? [.fullSizeVideo, .video] : [.fullSizePhoto, .photo]
        guard let r = order.lazy.compactMap({ t in all.first { $0.type == t } }).first else { throw PhotoError(message: "iOS didn't hand over this file") }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let out = dir.appendingPathComponent(r.originalFilename)
        let o = PHAssetResourceRequestOptions()
        o.isNetworkAccessAllowed = true
        try await PHAssetResourceManager.default().writeData(for: r, toFile: out, options: o)
        return out
    }
}
