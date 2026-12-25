import Foundation

/// Talks to one Perch server. A small value, so background work can hold on to a copy.
struct API: Sendable {
    let base: URL
    let token: String?

    static let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 60
        c.httpMaximumConnectionsPerHost = 8
        c.httpCookieStorage = nil // the app signs in with its own key, never with a browser's cookie
        c.urlCache = URLCache(memoryCapacity: 30_000_000, diskCapacity: 600_000_000)
        return URLSession(configuration: c)
    }()

    func url(_ path: String) -> URL { URL(string: base.absoluteString + path)! }

    func request(_ method: String, _ path: String) -> URLRequest {
        var r = URLRequest(url: url(path))
        r.httpMethod = method
        r.setValue("1", forHTTPHeaderField: "X-Perch")
        if let token { r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        return r
    }
    var headers: [String: String] { token.map { ["Authorization": "Bearer \($0)"] } ?? [:] }

    static func check(_ data: Data, _ response: URLResponse?) throws {
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard !(200..<300).contains(status) else { return }
        let said = (try? JSONDecoder().decode([String: String].self, from: data))?["error"]
        if status == 401, said == "Please sign in" { NotificationCenter.default.post(name: .signedOut, object: nil) }
        throw PerchError(status: status, message: said ?? (status >= 500 ? "The server isn't answering properly (\(status))" : "The server said no (\(status))"))
    }
    static func readable(_ error: Error) -> Error {
        guard let e = error as? URLError else { return error }
        if e.code == .cancelled { return CancellationError() }
        return PerchError(message: e.code == .notConnectedToInternet ? "This iPhone is offline" : "Can't reach your Perch")
    }

    func data(_ request: URLRequest) async throws -> Data {
        do {
            let (data, response) = try await Self.session.data(for: request)
            try Self.check(data, response)
            return data
        } catch { throw Self.readable(error) }
    }
    func call<T: Decodable>(_ method: String, _ path: String, _ body: [String: Any]? = nil, timeout: TimeInterval = 60) async throws -> T {
        var r = request(method, path)
        r.timeoutInterval = timeout
        r.cachePolicy = .reloadIgnoringLocalCacheData
        if let body {
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
            r.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let data = try await data(r)
        do { return try JSONDecoder().decode(T.self, from: data) } catch {
            throw PerchError(status: 1, message: "That address answers, but not like a Perch server")
        }
    }
    struct Nothing: Decodable { init(from decoder: Decoder) throws {} }
    func tell(_ method: String, _ path: String, _ body: [String: Any]? = nil) async throws {
        let _: Nothing = try await call(method, path, body)
    }

    // Photos
    struct News: Decodable, Sendable { var photos: [RemotePhoto]; var cursor: Int; var more: Bool; var reset: Bool }
    func photos(since: Int) async throws -> News { try await call("GET", "/api/photos?since=\(since)") }
    func begin(_ job: Job, again: Bool) async throws -> BeginAnswer {
        try await call("POST", "/api/photos/begin", [
            "asset": job.asset, "modified": job.modified, "taken": job.taken, "fav": job.fav, "name": job.name, "again": again,
            "files": job.files.map { ["role": $0.role, "name": $0.name, "size": $0.size, "hash": $0.hash] as [String: Any] },
        ], timeout: 600)
    }
    func partRequest(_ upload: String, _ role: String, _ n: Int) -> URLRequest {
        var r = request("PUT", "/api/photos/up/\(upload)/\(role)/\(n)")
        r.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        return r
    }
    func send(_ file: URL, _ upload: String, _ role: String, _ n: Int) async throws -> BeginAnswer {
        var r = partRequest(upload, role, n)
        r.timeoutInterval = 600 // the last piece waits while the server puts the photo together
        do {
            let (data, response) = try await Self.session.upload(for: r, fromFile: file)
            try Self.check(data, response)
            return try JSONDecoder().decode(BeginAnswer.self, from: data)
        } catch { throw Self.readable(error) }
    }
    func intact(_ ids: [String]) async throws -> [String] {
        struct Answer: Decodable { var ids: [String] }
        let a: Answer = try await call("POST", "/api/photos/intact", ["ids": ids], timeout: 300)
        return a.ids
    }
    struct Shared: Decodable, Sendable { var item: FileItem }
    func share(_ id: String) async throws -> FileItem {
        let a: Shared = try await call("POST", "/api/photos/\(id)/share", [:], timeout: 900)
        return a.item
    }

    /// Sends one file to Files, like ShareX does. The body is written to disk first, so long videos don't fill the memory.
    func upload(_ file: URL, name: String, id: String, progress: @escaping @Sendable (Double) -> Void) async throws -> FileItem {
        let mark = "perch-\(UUID().uuidString)"
        let body = FileManager.default.temporaryDirectory.appendingPathComponent(mark)
        defer { try? FileManager.default.removeItem(at: body) }
        let safe = name.replacingOccurrences(of: "\"", with: "'").components(separatedBy: .newlines).joined(separator: " ")
        try await Task.detached {
            FileManager.default.createFile(atPath: body.path, contents: Data("--\(mark)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(safe)\"\r\nContent-Type: application/octet-stream\r\n\r\n".utf8))
            let out = try FileHandle(forWritingTo: body)
            defer { try? out.close() }
            try out.seekToEnd()
            let source = try FileHandle(forReadingFrom: file)
            defer { try? source.close() }
            while try autoreleasepool(invoking: {
                guard let chunk = try source.read(upToCount: 1 << 20), !chunk.isEmpty else { return false }
                try out.write(contentsOf: chunk)
                return true
            }) {}
            try out.write(contentsOf: Data("\r\n--\(mark)--\r\n".utf8))
        }.value
        var r = request("POST", "/api/upload")
        r.setValue("multipart/form-data; boundary=\(mark)", forHTTPHeaderField: "Content-Type")
        r.setValue(id, forHTTPHeaderField: "X-Upload-Id")
        r.timeoutInterval = 600
        do {
            let (data, response) = try await Self.session.upload(for: r, fromFile: body, delegate: Watch(progress))
            try Self.check(data, response)
            return try JSONDecoder().decode(Shared.self, from: data).item
        } catch { throw Self.readable(error) }
    }
    private final class Watch: NSObject, URLSessionTaskDelegate {
        let tell: @Sendable (Double) -> Void
        init(_ tell: @escaping @Sendable (Double) -> Void) { self.tell = tell }
        func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
            tell(Double(totalBytesSent) / Double(max(1, totalBytesExpectedToSend)))
        }
    }
}
extension Notification.Name { static let signedOut = Notification.Name("perch.signedOut") }
