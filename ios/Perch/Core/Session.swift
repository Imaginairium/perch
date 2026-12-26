import CryptoKit
import Network
import SwiftUI

/// Which Perch this phone is signed in to, and the best way to reach it right now.
@MainActor @Observable final class Session {
    static let shared = Session()

    struct Account: Codable, Equatable { var address: URL; var token: String; var device: String; var home: URL? }
    private(set) var account: Account?
    private(set) var site = SiteSettings()
    /// The home address answers and has proven that it is this Perch.
    private(set) var isHome = false
    private(set) var online = true
    private(set) var metered = false
    var notice: String?
    /// Set when the app and the server are too far apart. Backup waits until one of them is updated.
    private(set) var advice: String?
    private(set) var serverVersion: String?

    private let monitor = NWPathMonitor()
    private init() {
        account = Vault.load()
        if let d = UserDefaults.standard.data(forKey: "site"), let s = try? JSONDecoder().decode(SiteSettings.self, from: d) { site = s }
        monitor.pathUpdateHandler = { path in
            Task { @MainActor in
                let s = Session.shared
                let cameBack = !s.online && path.status == .satisfied
                s.online = path.status == .satisfied
                s.metered = path.isExpensive
                s.isHome = false // another network: ask again before using the home address
                await s.findHome()
                if cameBack || !path.isExpensive { Backup.shared.start() }
            }
        }
        monitor.start(queue: .global(qos: .utility))
        NotificationCenter.default.addObserver(forName: .signedOut, object: nil, queue: .main) { _ in
            Task { @MainActor in
                guard Session.shared.account != nil else { return }
                Session.shared.forget()
                Session.shared.notice = "This iPhone was signed out. Sign in again to go on backing up."
            }
        }
    }

    /// For anything while the app is running.
    var api: API { API(base: isHome ? account?.home ?? address : address, token: account?.token) }
    /// For uploads that iOS carries on with by itself, maybe after you left the house.
    var outsideAPI: API { API(base: address, token: account?.token) }
    var address: URL { account?.address ?? URL(string: "http://localhost")! }

    var tint: Color { Color(hex: site.accent) ?? .accentColor }
    func link(_ f: FileItem) -> String {
        let given = site.publicUrl.flatMap { $0.isEmpty ? nil : $0 }
        let page = "\(given ?? address.absoluteString)/\(f.id)"
        return site.linkTo == "file" && f.embed != true && !f.locked ? "\(page).\(f.ext)" : page
    }

    static func clean(_ typed: String) -> [URL] {
        var t = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        while t.hasSuffix("/") { t.removeLast() }
        guard !t.isEmpty else { return [] }
        // Plain http is only tried by itself inside the house, so a password never crosses the internet unprotected by accident.
        let host = URL(string: "http://\(t)")?.host() ?? ""
        let local = !host.contains(".") || host.hasSuffix(".local") || host.hasSuffix(".lan") || host.range(of: #"^(10|127|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\."#, options: .regularExpression) != nil
        let tries = t.contains("://") ? [t] : local ? ["http://\(t)", "https://\(t)"] : ["https://\(t)"]
        return tries.compactMap { URL(string: $0) }.compactMap { u in
            guard let host = u.host(), let scheme = u.scheme?.lowercased(), ["http", "https"].contains(scheme) else { return nil }
            return URL(string: "\(scheme)://\(host.contains(":") ? "[\(host)]" : host)\(u.port.map { ":\($0)" } ?? "")")
        }
    }

    func signIn(address typed: String, password: String) async throws {
        struct Device: Decodable { var id: String; var token: String }
        let choices = Self.clean(typed)
        guard !choices.isEmpty else { throw PerchError(status: 1, message: "Type the address you use to open Perch in a browser") }
        var last: Error?
        for url in choices {
            let api = API(base: url, token: nil)
            do {
                let _: Me = try await api.call("GET", "/api/me", timeout: 12) // is this a Perch at all, before the password goes there
                let d: Device
                do { d = try await api.call("POST", "/api/devices", ["password": password, "name": UIDevice.current.name]) } catch let e as PerchError where e.status == 404 {
                    throw PerchError(status: 404, message: "Your Perch needs an update for this app. Press Update in Dockge, then try again.")
                }
                account = Account(address: url, token: d.token, device: d.id, home: nil)
                Vault.save(account)
                notice = nil
                await refreshSite()
                return
            } catch let e as PerchError where e.isConnection || e.status == 1 { last = e }
        }
        throw last ?? PerchError(message: "Can't reach your Perch")
    }
    func refreshSite() async {
        guard account != nil, let me: Me = try? await api.call("GET", "/api/me") else { return }
        if me.state != "in" { return NotificationCenter.default.post(name: .signedOut, object: nil) }
        site = me.settings
        serverVersion = me.version
        let before = advice
        advice = Versions.advice(me)
        if before != nil, advice == nil { Backup.shared.start() }
        UserDefaults.standard.set(try? JSONEncoder().encode(site), forKey: "site")
    }
    func signOut() async {
        try? await outsideAPI.tell("DELETE", "/api/devices/me")
        forget()
    }
    private func forget() {
        Backup.shared.stop()
        Transfers.shared.cancelAll()
        account = nil
        isHome = false
        Vault.save(nil)
        API.session.configuration.urlCache?.removeAllCachedResponses()
        Pictures.shared.clear()
        Library.shared.forgetServer()
        Files.shared.clear()
    }

    // MARK: Home address
    func setHome(_ typed: String) async throws {
        if typed.trimmingCharacters(in: .whitespaces).isEmpty {
            account?.home = nil
            isHome = false
            return Vault.save(account)
        }
        for url in Self.clean(typed) where await proves(url) {
            account?.home = url
            isHome = true
            return Vault.save(account)
        }
        throw PerchError(message: "Your Perch doesn't answer there. Use the address with its port, such as 192.168.0.20:3400, while you're on your home Wi-Fi.")
    }
    func findHome() async {
        guard let home = account?.home, online else { isHome = false; return }
        let ok = await proves(home)
        if account?.home == home { isHome = ok }
    }
    /// The same number can belong to a stranger's computer on another network. So the server has to show that it knows
    /// this phone, and the phone's key is only sent there afterwards.
    private func proves(_ url: URL) async -> Bool {
        guard let account else { return false }
        struct Hello: Decodable { var proof: String }
        let nonce = UUID().uuidString
        guard let hello: Hello = try? await API(base: url, token: nil).call("GET", "/api/hello?device=\(account.device)&nonce=\(nonce)", timeout: 2.5) else { return false }
        let key = SHA256.hash(data: Data(account.token.utf8)).hex
        return hello.proof == HMAC<SHA256>.authenticationCode(for: Data(nonce.utf8), using: SymmetricKey(data: Data(key.utf8))).hex
    }
}

extension Sequence where Element == UInt8 {
    var hex: String { map { String(format: "%02x", $0) }.joined() }
}
extension Color {
    init?(hex: String?) {
        guard let hex, hex.hasPrefix("#"), let n = Int(hex.dropFirst(), radix: 16), hex.count == 7 else { return nil }
        self.init(red: Double(n >> 16 & 255) / 255, green: Double(n >> 8 & 255) / 255, blue: Double(n & 255) / 255)
    }
}

/// Keeps the sign-in in the Keychain. Some ways of installing an app leave it without one, so there is a protected file as a fallback.
enum Vault {
    private static let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "perch", kSecAttrAccount: "account"]
    private static var file: URL { Folder.support.appendingPathComponent("account") }

    static func load() -> Session.Account? {
        var out: CFTypeRef?
        let q = query.merging([kSecReturnData: true]) { $1 }
        let data = SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? out as? Data : try? Data(contentsOf: file)
        return data.flatMap { try? JSONDecoder().decode(Session.Account.self, from: $0) }
    }
    static func save(_ account: Session.Account?) {
        SecItemDelete(query as CFDictionary)
        try? FileManager.default.removeItem(at: file)
        guard let account, let data = try? JSONEncoder().encode(account) else { return }
        // Readable while the phone is locked, so a backup can go on at night. Never copied to another phone.
        let add = query.merging([kSecValueData: data, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 }
        if SecItemAdd(add as CFDictionary, nil) != errSecSuccess {
            try? data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
    }
}

enum Folder {
    /// Kept between launches, but not in iCloud or computer backups: it can all be fetched again.
    static let support: URL = {
        var url = URL.applicationSupportDirectory.appendingPathComponent("Perch")
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        var v = URLResourceValues()
        v.isExcludedFromBackup = true
        try? url.setResourceValues(v)
        return url
    }()
    static let staging: URL = {
        let url = support.appendingPathComponent("Staging")
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }()
}
