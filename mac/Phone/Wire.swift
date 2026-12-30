// The line to your Mac. The phone talks to one computer only, and knows it by the key in the code you scanned: whoever answers with another key gets nothing.
import CryptoKit
import Foundation
import Security

/// The code on your Mac, read.
nonisolated struct PairLink: Equatable, Sendable {
    let hosts: [String], port: Int, seal: String, code: String, name: String

    init?(_ text: String) {
        guard let u = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines)), u.scheme == "aicommandcenter", u.host == "pair" else { return nil }
        var parts: [String: String] = [:]
        for q in u.queryItems ?? [] { parts[q.name] = q.value ?? "" }
        let hosts = (parts["h"] ?? "").split(separator: ",").map(String.init).filter { $0.wholeMatch(of: /[A-Za-z0-9.\-]+/) != nil }
        guard !hosts.isEmpty, let port = Int(parts["p"] ?? ""), (1...65535).contains(port), let seal = parts["f"], seal.count == 43, let code = parts["c"], !code.isEmpty else { return nil }
        self.hosts = hosts; self.port = port; self.seal = seal; self.code = code
        let name = parts["n"] ?? ""; self.name = name.isEmpty ? "your Mac" : name
    }
}

/// Your Mac, as the phone remembers it. seal: how it's recognized. token: how it recognizes this phone.
nonisolated struct Mac: Codable, Equatable, Sendable {
    let id: String, seal: String, token: String, since: Date
    var name: String, hosts: [String], port: Int
    /// The address that worked last.
    var last: String?
    /// That one first.
    var ways: [String] { guard let last else { return hosts }; return [last] + hosts.filter { $0 != last } }
}

/// Kept where iOS keeps passwords, only on this iPhone.
nonisolated enum Keychain {
    private static func place() -> [String: Any] { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "AI Command Center", kSecAttrAccount as String: "mac"] }

    @discardableResult static func save(_ mac: Mac) -> Bool {
        guard let data = try? JSONEncoder().encode(mac) else { return false }
        SecItemDelete(place() as CFDictionary)
        var item = place()
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }
    static func load() -> Mac? {
        var ask = place()
        ask[kSecReturnData as String] = true
        ask[kSecMatchLimit as String] = kSecMatchLimitOne
        var found: CFTypeRef?
        guard SecItemCopyMatching(ask as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
        return try? JSONDecoder().decode(Mac.self, from: data)
    }
    static func clear() { SecItemDelete(place() as CFDictionary) }
}

/// What can go wrong, in words for the screen.
nonisolated enum Trouble: LocalizedError, Equatable {
    /// Nobody answers. / It broke off after something was sent. / You removed this phone on the Mac. / The app on the Mac doesn't know this yet. / The Mac says why.
    case away, unsure, removed, unknown, said(String)

    /// The Mac could be reached, and trying again won't change what it says.
    static func answered(_ e: Error) -> Bool { if let t = e as? Trouble { return t != .away && t != .unsure }; return false }

    var errorDescription: String? {
        switch self {
        case .away: return "Your Mac can’t be reached right now."
        case .unsure: return "The connection broke off. Check whether it arrived before you send it again."
        case .removed: return "This iPhone was removed on your Mac."
        case .unknown: return "The app on your Mac can’t do this yet. Update it there."
        case .said(let why): return why
        }
    }
}

/// Lets exactly one key pass.
private nonisolated final class Gate: NSObject, URLSessionDelegate, Sendable {
    private let seal: String
    init(_ seal: String) { self.seal = seal }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge, completionHandler: @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust, let found = challenge.protectionSpace.serverTrust else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        // Reading the key asks another part of iOS, which can take long to answer. Not here, because until this is over the session can't even stop what's under way.
        nonisolated(unsafe) let trust = found
        let seal = seal
        DispatchQueue.global(qos: .userInitiated).async {
            guard let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate], let own = chain.first, Gate.seal(of: SecCertificateCopyData(own) as Data) == seal else {
                completionHandler(.cancelAuthenticationChallenge, nil)
                return
            }
            completionHandler(.useCredential, URLCredential(trust: trust))
        }
    }
    private static func seal(of bytes: Data) -> String {
        let hash = Data(SHA256.hash(data: bytes))
        return hash.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}

final class Wire {
    private var hosts: [String]
    /// Where the app on the Mac listens. It takes another place if something else has taken this one.
    private(set) var port: Int
    private let token: String?, seal: String
    private var session: URLSession
    /// The address that works right now.
    private(set) var host: String?
    private var looking: Task<Way, Error>?
    private nonisolated struct Way: Sendable { let host: String, port: Int }
    private nonisolated enum Knock: Sendable { case here(Way), other(String), nobody }

    init(hosts: [String], port: Int, seal: String, token: String?) {
        self.hosts = hosts; self.port = port; self.token = token; self.seal = seal
        session = Wire.line(seal)
    }
    private static func line(_ seal: String) -> URLSession {
        let how = URLSessionConfiguration.ephemeral
        how.urlCache = nil; how.httpShouldSetCookies = false; how.timeoutIntervalForRequest = 20
        return URLSession(configuration: how, delegate: Gate(seal), delegateQueue: nil)
    }
    /// What's under way on it may end. Not at once, because the app would quit if something still wanted to start on it a moment later.
    private static func retire(_ old: URLSession) { Task { try? await Task.sleep(for: .seconds(60)); old.finishTasksAndInvalidate() } }
    convenience init(_ mac: Mac) { self.init(hosts: mac.ways, port: mac.port, seal: mac.seal, token: mac.token) }
    private var closed = false
    /// Stops everything that's under way.
    func close() {
        guard !closed else { return }
        closed = true; looking?.cancel()
        session.getAllTasks { all in for t in all { t.cancel() } }
        Wire.retire(session)
    }
    func use(_ hosts: [String]) { self.hosts = hosts }
    /// The network has changed, so the way that worked may be gone.
    func lost() { host = nil }
    /// How long a try may take, in seconds. A busy Mac can need more than ten to answer, and giving up too early would start from nothing every time. So each try waits longer than the last.
    private var patience = 7.0
    /// Somewhere else, or you pressed Try Again: quick tries first.
    func afresh() { host = nil; patience = 7 }

    // ---- Which address answers? ----
    func reach() async throws -> String {
        if closed { throw Trouble.away }
        if let host { return host }
        if let looking { return try await looking.value.host }
        // Always on new connections: iOS would go on waiting for one that got stuck, and the Mac would seem to be gone although it's back.
        let all = hosts, port = port, wait = patience, fresh = Wire.line(seal)
        let search = Task { try await Wire.race(all, port, wait, fresh) }
        looking = search
        defer { looking = nil }
        let found: Way
        do { found = try await search.value } catch { Wire.retire(fresh); patience = min(wait * 2, 20); throw closed ? Trouble.away : error }
        if closed { Wire.retire(fresh); throw Trouble.away }
        Wire.retire(session); session = fresh; patience = 7
        host = found.host; self.port = found.port
        hosts = [found.host] + hosts.filter { $0 != found.host }
        return found.host
    }
    /// First at the place that's known. If a computer is there, but the app isn't, it may have moved: then the other places it uses are tried, too.
    private nonisolated static func race(_ hosts: [String], _ port: Int, _ wait: Double, _ session: URLSession) async throws -> Way {
        let (known, awake) = try await knock(hosts.map { Way(host: $0, port: port) }, wait, session)
        if let known { return known }
        let moved = awake.flatMap { host in (4850...4869).filter { $0 != port }.map { Way(host: host, port: $0) } }
        guard let found = try await knock(moved, wait, session).here else { throw Trouble.away }
        return found
    }
    /// All of them at the same time. The first in the list gets a short head start. awake: where something else answered, or said that nobody is there.
    private nonisolated static func knock(_ ways: [Way], _ wait: Double, _ session: URLSession) async throws -> (here: Way?, awake: [String]) {
        try await withThrowingTaskGroup(of: Knock.self) { group in
            for (i, way) in ways.enumerated() {
                group.addTask {
                    if i > 0 { try await Task.sleep(for: .milliseconds(200)) }
                    guard let url = Wire.url(way.host, way.port, "about", [:]) else { return .nobody }
                    var look = URLRequest(url: url)
                    look.timeoutInterval = wait
                    let ask = look
                    // Any answer will do. Only your Mac has the key to give one.
                    do { try await answer(ask, wait, session); return .here(way) } catch let e as URLError {
                        // It broke off right away. The next one may work.
                        if e.code == .networkConnectionLost, (try? await answer(ask, wait, session)) != nil { return .here(way) }
                        let silent: [URLError.Code] = [.timedOut, .cannotFindHost, .dnsLookupFailed, .notConnectedToInternet]
                        return silent.contains(e.code) ? .nobody : .other(way.host)
                    } catch { return .nobody }
                }
            }
            var awake: [String] = []
            while let k = try await group.next() {
                switch k {
                case .here(let way): group.cancelAll(); return (way, awake)
                case .other(let host): awake.append(host)
                case .nobody: break
                }
            }
            return (nil, awake)
        }
    }
    /// Waits for any answer, but never longer than this. iOS stops its own clock while it checks the key, so it could wait forever.
    private nonisolated static func answer(_ ask: URLRequest, _ wait: Double, _ session: URLSession) async throws {
        try await withThrowingTaskGroup(of: Void.self) { group in
            group.addTask { _ = try await session.data(for: ask) }
            group.addTask { try await Task.sleep(for: .seconds(wait)); throw URLError(.timedOut) }
            defer { group.cancelAll() }
            try await group.next()
        }
    }
    private nonisolated static func url(_ host: String, _ port: Int, _ path: String, _ query: [String: String]) -> URL? {
        var u = URLComponents()
        u.scheme = "https"; u.host = host; u.port = port; u.path = "/" + path
        if !query.isEmpty {
            u.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
            u.percentEncodedQuery = u.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        }
        return u.url
    }
    private func request(_ host: String, _ method: String, _ path: String, _ query: [String: String], _ body: Data?) throws -> URLRequest {
        guard let url = Wire.url(host, port, path, query) else { throw Trouble.unknown }
        var r = URLRequest(url: url)
        r.httpMethod = method
        if let token { r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body { r.httpBody = body; r.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        return r
    }

    // ---- Asking and sending ----
    func call(_ method: String, _ path: String, query: [String: String] = [:], body: Data? = nil) async throws -> JSON {
        let data = try await bytes(method, path, query: query, body: body)
        guard let answer = JSON(data: data) else { throw Trouble.said("Your Mac’s answer can’t be read.") }
        return answer
    }
    func bytes(_ method: String, _ path: String, query: [String: String] = [:], body: Data? = nil) async throws -> Data {
        let first = host != nil
        do { return try await once(method, path, query, body) } catch let e as URLError {
            if Task.isCancelled { throw CancellationError() }
            // The address may have changed since. A question can be asked again, and what never went out can be sent again.
            let never: [URLError.Code] = [.cannotConnectToHost, .cannotFindHost, .dnsLookupFailed, .notConnectedToInternet]
            if first, method == "GET" || never.contains(e.code) {
                do { return try await once(method, path, query, body) } catch is URLError { throw Task.isCancelled ? CancellationError() : Trouble.away }
            }
            throw method == "GET" || never.contains(e.code) ? Trouble.away : Trouble.unsure
        }
    }
    private func once(_ method: String, _ path: String, _ query: [String: String], _ body: Data?) async throws -> Data {
        let host = try await reach()
        do {
            let (data, response) = try await session.data(for: request(host, method, path, query, body))
            try Wire.check(response, data)
            return data
        } catch let e as URLError {
            if self.host == host { self.host = nil }
            throw e
        }
    }
    private static func check(_ response: URLResponse, _ data: Data?) throws {
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        if code == 200 { return }
        if code == 401 { throw Trouble.removed }
        if code == 404 { throw Trouble.unknown }
        let why = data.flatMap { JSON(data: $0) }?.error.string
        throw Trouble.said(why ?? "Something went wrong on your Mac. Try again.")
    }

    // ---- News ----
    /// Opens the line on which the Mac tells what's new. It says something at least every 20 seconds, so silence means that it's gone.
    func news() async throws -> URLSession.AsyncBytes {
        let host = try await reach()
        do {
            var r = try request(host, "GET", "events", [:], nil)
            r.timeoutInterval = 45
            let (bytes, response) = try await session.bytes(for: r)
            try Wire.check(response, nil)
            return bytes
        } catch is URLError {
            if self.host == host { self.host = nil }
            throw Task.isCancelled ? CancellationError() : Trouble.away
        }
    }
    static func event(_ line: String) -> JSON? { line.hasPrefix("data: ") ? JSON(data: Data(line.dropFirst(6).utf8)) : nil }

    // ---- Adding this phone ----
    /// The first time iOS asks whether the app may use your network, and nothing works until you've answered. So it keeps trying for a while.
    static func pair(_ link: PairLink, as name: String) async throws -> Mac {
        let wire = Wire(hosts: link.hosts, port: link.port, seal: link.seal, token: nil)
        defer { wire.close() }
        return try await withTaskCancellationHandler { try await add(wire, link, name) } onCancel: { Task { @MainActor in wire.close() } }
    }
    private static func add(_ wire: Wire, _ link: PairLink, _ name: String) async throws -> Mac {
        let end = Date.now.addingTimeInterval(25)
        while wire.host == nil {
            try Task.checkCancellation()
            do { _ = try await wire.reach() } catch Trouble.away {
                if Date.now > end { throw Trouble.away }
                try await Task.sleep(for: .seconds(1))
            }
        }
        let body = try JSONSerialization.data(withJSONObject: ["code": link.code, "name": name])
        let r = try await wire.call("POST", "pair", body: body)
        guard let token = r.token.string, let id = r["id"].string else { throw Trouble.said("Your Mac’s answer can’t be read.") }
        return Mac(id: id, seal: link.seal, token: token, since: .now, name: r.mac.string ?? link.name, hosts: link.hosts, port: wire.port, last: wire.host)
    }
}
