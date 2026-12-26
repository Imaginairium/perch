import Foundation

/// A photo in the private library on the server.
struct RemotePhoto: Codable, Identifiable, Hashable, Sendable {
    struct Part: Codable, Hashable, Sendable { var role: String; var ext: String; var size: Int64 }
    /// Which photo on a phone this is, and when that one was last changed (milliseconds).
    struct Link: Codable, Hashable, Sendable { var asset: String; var modified: Int64 }
    var id: String
    var ext: String
    var kind: String
    var name: String
    var size: Int64
    var w: Int
    var h: Int
    var duration: Double?
    var color: String?
    var fav: Bool
    var taken: Double
    var added: Double
    var deleted: Double?
    var purged: Bool
    /// The file in Files that was made for its public link.
    var shared: String?
    var parts: [Part]
    var assets: [Link]

    var isLive: Bool { deleted == nil && !purged }
    var date: Date { Date(timeIntervalSince1970: taken / 1000) }
    var allBytes: Int64 { size + parts.reduce(0) { $0 + $1.size } }
    /// iPhones only save screenshots as PNG.
    var isScreenshot: Bool { ext == "png" && name.hasPrefix("IMG_") }
    var isWide: Bool { kind == "image" && h > 0 && w * 2 > h * 5 }
    func has(_ role: String) -> Bool { parts.contains { $0.role == role } }
}

/// An upload in Files: from ShareX, the website or this app.
struct FileItem: Codable, Identifiable, Hashable, Sendable {
    var id: String
    var ext: String
    var kind: String
    var name: String
    var size: Int64
    var w: Int
    var h: Int
    var duration: Double?
    var color: String?
    var fav: Bool
    var opens: Int
    var created: Double
    var locked: Bool
    var embed: Bool?
    /// "phone" or "pc". Servers before 0.9 don't say.
    var source: String?
    var date: Date { Date(timeIntervalSince1970: created / 1000) }
}

struct SiteSettings: Codable, Sendable {
    var siteName: String?
    var accent: String?
    var linkTo: String?
    var publicUrl: String?
    var trashDays: Int?
}
struct Me: Codable, Sendable { var state: String; var settings: SiteSettings; var version: String?; var oldestApp: String? }

/// The app and the server update separately. Each says what it needs from the other, so you hear about it in plain words.
enum Versions {
    static let app = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
    /// The oldest Perch server this app works with. Raise it when the app starts to use something new there.
    static let oldestServer = "0.8.0"
    static func older(_ a: String, than b: String) -> Bool { a.compare(b, options: .numeric) == .orderedAscending }
    static func advice(_ me: Me) -> String? {
        if let v = me.version, older(v, than: oldestServer) { return "Your Perch (\(v)) needs an update for this app. Press Update in Dockge." }
        if let v = me.oldestApp, older(app, than: v) { return "Your Perch needs a newer version of this app. Update it in FlareStore." }
        return nil
    }
}

/// One file that belongs to a photo, on its way to the server.
struct OutgoingFile: Codable, Sendable { var role: String; var name: String; var size: Int64; var hash: String }
struct BeginAnswer: Decodable, Sendable {
    var state: String
    var photo: RemotePhoto?
    var upload: String?
    var partSize: Int?
    var need: [String: [Int]]?
}

struct PerchError: LocalizedError, Sendable {
    var status = 0
    var message: String
    var errorDescription: String? { message }
    /// Trouble with the connection, not with this photo.
    var isConnection: Bool { status == 0 || status == 502 || status == 503 || status == 504 }
}

extension Int64 {
    var bytes: String { ByteCountFormatter.string(fromByteCount: self, countStyle: .file) }
}
extension Date {
    var ms: Int64 { Int64((timeIntervalSince1970 * 1000).rounded()) }
}
func clock(_ seconds: Double) -> String {
    let s = Int(seconds.rounded())
    return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
}
func counted(_ n: Int, _ one: String, _ more: String? = nil) -> String {
    "\(n.formatted()) \(n == 1 ? one : more ?? one + "s")"
}
