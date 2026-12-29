// The engine does the work behind the screens: it syncs chats, reads limits and lets the AIs work. It runs as a process of its own.
// If a copy of the app has one running already, this app uses that one, so two never work on the same chats.
import AppKit
import Observation

struct Trouble: LocalizedError { let text: String; init(_ text: String) { self.text = text }; var errorDescription: String? { text } }

enum API {
    static var base = "http://127.0.0.1:4820"
    private static let session: URLSession = { let c = URLSessionConfiguration.ephemeral; c.timeoutIntervalForRequest = 120; c.httpMaximumConnectionsPerHost = 12; return URLSession(configuration: c) }()

    static func url(_ path: String) -> URL { URL(string: "\(base)/api/\(path)")! }
    /// "chat?id=" and a value that may hold anything.
    static func path(_ name: String, _ query: [String: String?]) -> String {
        let q = query.compactMap { k, v in v.map { "\(k)=\($0.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(.init(charactersIn: "-._~"))) ?? "")" } }.sorted()
        return q.isEmpty ? name : "\(name)?\(q.joined(separator: "&"))"
    }
    @discardableResult static func call(_ path: String, _ body: [String: Any]? = nil) async throws -> JSON {
        var r = URLRequest(url: url(path))
        if let body { r.httpMethod = "POST"; r.setValue("application/json", forHTTPHeaderField: "content-type"); r.httpBody = try JSONSerialization.data(withJSONObject: body) }
        return try await send(r)
    }
    /// A file goes to the engine as it is.
    static func upload(_ path: String, file: URL, name: String) async throws -> JSON {
        var r = URLRequest(url: url(path)); r.httpMethod = "POST"; r.timeoutInterval = 600
        r.setValue("application/octet-stream", forHTTPHeaderField: "content-type")
        r.setValue(name.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(.init(charactersIn: "-._~"))), forHTTPHeaderField: "x-file-name")
        r.setValue("1", forHTTPHeaderField: "x-command-center")
        return try answer(await session.upload(for: r, fromFile: file))
    }
    private static func send(_ request: URLRequest) async throws -> JSON {
        var r = request; r.setValue("1", forHTTPHeaderField: "x-command-center")
        do { return try answer(await session.data(for: r)) }
        catch let e as URLError where e.code != .cancelled { throw Trouble("The engine isn’t answering. It starts again by itself.") }
    }
    private static func answer(_ r: (Data, URLResponse)) throws -> JSON {
        let d = JSON(data: r.0) ?? .null, code = (r.1 as? HTTPURLResponse)?.statusCode ?? 0
        if !(200..<300).contains(code) { throw Trouble(d.error.string ?? "Something went wrong. Try again.") }
        return d
    }
    /// Every change, as it happens.
    static func events(_ kind: String) async throws -> URLSession.AsyncBytes {
        var r = URLRequest(url: url("events?view=\(kind)")); r.timeoutInterval = 90
        return try await session.bytes(for: r).0
    }
}

/// Tells every open screen what has changed.
@Observable final class Bus {
    static let shared = Bus()
    private(set) var online = false
    @ObservationIgnored private var ears: [UUID: (JSON) -> Void] = [:]
    @ObservationIgnored private var stream: Task<Void, Never>?
    @ObservationIgnored private var kind: String? = "main"
    @ObservationIgnored private var away: Task<Void, Never>?
    @ObservationIgnored private var begun = false
    @ObservationIgnored private var met = false

    func tell(_ e: JSON) { for f in ears.values { f(e) } }
    func refresh() { tell(.object(["type": .string("refresh")])) }
    func listen(_ f: @escaping (JSON) -> Void) -> UUID { let id = UUID(); ears[id] = f; return id }
    func leave(_ id: UUID) { ears[id] = nil }
    /// One signal for each batch of changes that matter.
    func changes(_ matters: @escaping (JSON) -> Bool) -> AsyncStream<Void> {
        AsyncStream(bufferingPolicy: .bufferingNewest(1)) { c in
            let id = listen { if $0.type.str == "refresh" || matters($0) { c.yield() } }
            c.onTermination = { _ in Task { @MainActor in Bus.shared.leave(id) } }
        }
    }
    /// Who is looking, so the engine knows how often to look around: "main" for the window, "widget" for the strip or the quick question, nil for nobody.
    /// A window that you cover or close still counts for 20 seconds.
    func watch(_ who: String?) {
        away?.cancel(); away = nil
        guard who != kind else { return }
        if kind == "main", begun { away = Task { try? await Task.sleep(for: .seconds(20)); if !Task.isCancelled { kind = who; connect() } } }
        else { kind = who; if begun { connect() } }
    }
    func connect() {
        begun = true
        stream?.cancel(); stream = nil
        guard let kind else { return }
        stream = Task {
            while !Task.isCancelled {
                do {
                    let bytes = try await API.events(kind)
                    online = true; if met { refresh() }; met = true
                    for try await line in bytes.lines where line.hasPrefix("data: ") { if let e = JSON(data: Data(line.dropFirst(6).utf8)) { tell(e) } }
                } catch {}
                if Task.isCancelled { return }
                online = false
                try? await Task.sleep(for: .milliseconds(700))
            }
        }
    }
}

/// Loads a path, remembers the answer, and loads it again when something about it changes.
@Observable final class Feed {
    private(set) var data: JSON?
    private(set) var error: String?
    @ObservationIgnored private var path: String?
    @ObservationIgnored private let topics: Set<String>
    @ObservationIgnored private static var kept: [String: JSON] = [:]

    init(_ topics: String...) { self.topics = Set(topics) }
    /// For a view's task(id:): it follows the path until the view goes away or asks for another one.
    func follow(_ path: String?) async {
        self.path = path; error = nil; data = path.flatMap { Feed.kept[$0] }
        guard path != nil else { return }
        let changes = Bus.shared.changes { [topics] in topics.contains($0.type.str) }
        await load()
        for await _ in changes { try? await Task.sleep(for: .milliseconds(120)); if Task.isCancelled { return }; await load() }
    }
    func load() async {
        guard let path else { return }
        do { let d = try await API.call(path); guard self.path == path else { return }; if Feed.kept.count > 60 { Feed.kept.removeAll() }; Feed.kept[path] = d; error = nil; if d != data { data = d } }
        catch is CancellationError {} catch let e as URLError where e.code == .cancelled {}
        catch { if self.path == path { self.error = error.localizedDescription } }
    }
}

/// Starts the engine, keeps it running, and brings its messages for what’s around the window: the widget, the Dock and notifications.
final class Engine {
    static let shared = Engine()
    static let demo = CommandLine.arguments.contains("--demo")
    var heard: (JSON) -> Void = { _ in }
    /// True if another copy of the app runs the engine. That copy then shows the notices and updates itself.
    private(set) var borrowed = false
    private var process: Process?, input: FileHandle?, began = Date.distantPast, crashes = 0, quitting = false

    func start() async throws {
        if !Engine.demo, ProcessInfo.processInfo.environment["ACC_HOME"] == nil, (try? await API.call("live")) != nil { borrowed = true; Task { await takeOver() }; return }
        borrowed = false
        try await run()
    }
    /// When the copy that runs the engine quits, this app needs one of its own.
    private func takeOver() async {
        repeat { try? await Task.sleep(for: .seconds(2)); if quitting { return } } while Bus.shared.online
        if (try? await API.call("live")) != nil { return await takeOver() }
        borrowed = false; do { try await run() } catch { ended() }
    }
    private func run() async throws {
        let engine = Bundle.main.resourceURL!.appending(path: "engine"), p = Process(), out = Pipe(), err = Pipe(), inn = Pipe()
        p.executableURL = Bundle.main.bundleURL.appending(path: "Contents/Helpers/node")
        p.arguments = ["--no-warnings", engine.appending(path: "bin/engine.mjs").path]
        p.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
        var env = ProcessInfo.processInfo.environment
        env["ACC_NODE"] = p.executableURL!.path
        // The app itself, as a new version would replace it.
        if !Engine.demo, Bundle.main.bundleIdentifier == Mover.id { env["ACC_BUNDLE"] = Bundle.main.bundlePath }
        if Engine.demo { env["ACC_DEMO_APP"] = "1"; env["ACC_PORT"] = env["ACC_PORT"] ?? "4860" }
        p.environment = env; p.standardInput = inn; p.standardOutput = out; p.standardError = err
        // Writing to an engine that has just ended is an error, not the end of the app.
        _ = fcntl(inn.fileHandleForWriting.fileDescriptor, F_SETNOSIGPIPE, 1)
        input = inn.fileHandleForWriting; process = p; began = .now
        let problem = Said()
        err.fileHandleForReading.readabilityHandler = { h in let d = h.availableData; if d.isEmpty { h.readabilityHandler = nil } else { problem.add(d) } }
        let port: Int = try await withCheckedThrowingContinuation { ready in
            let first = First(ready)
            let lines = Lines { m in Task { @MainActor in if let n = m.port.double { first.done(.success(Int(n))) } else { self.heard(m) } } }
            out.fileHandleForReading.readabilityHandler = { h in let d = h.availableData; if d.isEmpty { h.readabilityHandler = nil } else { lines.add(d) } }
            p.terminationHandler = { _ in Task { @MainActor in
                if !first.done(.failure(Trouble(problem.end))) { self.ended() }
            } }
            // Only now, so that an engine that ends at once is heard, too.
            do { try p.run() } catch { first.done(.failure(error)) }
        }
        API.base = "http://127.0.0.1:\(port)"
        // Nothing waits for this: a shell can take its time, or hang.
        Task { let path = await Engine.shellPath(); if process === p { say(["path": path]) } }
    }
    private func ended() {
        input = nil
        guard !quitting else { return }
        // It's always started again, a little later each time. One that ran for ten minutes starts the count anew.
        if Date.now.timeIntervalSince(began) > 600 { crashes = 0 }
        crashes += 1
        Task { try? await Task.sleep(for: .seconds(min(60, 0.8 * Double(crashes * crashes)))); if quitting { return }; do { try await run() } catch { ended() } }
    }
    func say(_ message: [String: Any]) {
        guard let input, var d = try? JSONSerialization.data(withJSONObject: message) else { return }
        d.append(10); try? input.write(contentsOf: d)
    }
    func stop() { quitting = true; try? input?.close(); process?.terminate() }

    /// Apps opened from the Finder don't get the Terminal's PATH, so the login shell is asked for it. After five seconds the answer is none, whatever the shell or something it started is still doing.
    nonisolated private static func shellPath() async -> String {
        await withCheckedContinuation { done in
            let answer = Once(done)
            DispatchQueue.global().async {
                let p = Process(), out = Pipe(), text = Said()
                p.executableURL = URL(filePath: ProcessInfo.processInfo.environment["SHELL"] ?? "/bin/zsh")
                p.arguments = ["-ilc", "printf \"__ACC__%s__ACC__\" \"$PATH\""]
                p.standardOutput = out; p.standardError = FileHandle.nullDevice; p.standardInput = FileHandle.nullDevice
                out.fileHandleForReading.readabilityHandler = { h in
                    let d = h.availableData; text.add(d)
                    let said = text.all.components(separatedBy: "__ACC__")
                    if said.count > 2 { answer.give(said[1]) } else if d.isEmpty { answer.give("") }
                    if d.isEmpty || said.count > 2 { h.readabilityHandler = nil }
                }
                guard (try? p.run()) != nil else { return answer.give("") }
                DispatchQueue.global().asyncAfter(deadline: .now() + 5) { answer.give(""); out.fileHandleForReading.readabilityHandler = nil; if p.isRunning { kill(p.processIdentifier, SIGKILL) } }
            }
        }
    }
}

/// The engine's first word: its port, or why it didn't start. Only one of them counts.
private final class First {
    private var wait: CheckedContinuation<Int, Error>?
    init(_ w: CheckedContinuation<Int, Error>) { wait = w }
    @discardableResult func done(_ r: Result<Int, Error>) -> Bool { guard let w = wait else { return false }; wait = nil; w.resume(with: r); return true }
}
/// An answer that's given once, by whoever is first.
nonisolated private final class Once: @unchecked Sendable {
    private var wait: CheckedContinuation<String, Never>?; private let lock = NSLock()
    init(_ w: CheckedContinuation<String, Never>) { wait = w }
    func give(_ s: String) { let w = lock.withLock { let w = wait; wait = nil; return w }; w?.resume(returning: s) }
}
/// Cuts what comes in into lines of JSON.
nonisolated private final class Lines: @unchecked Sendable {
    private var rest = Data(); private let tell: @Sendable (JSON) -> Void
    init(_ tell: @escaping @Sendable (JSON) -> Void) { self.tell = tell }
    func add(_ d: Data) { rest.append(d); while let i = rest.firstIndex(of: 10) { let line = Data(rest[rest.startIndex..<i]); rest = Data(rest[(i + 1)...]); if let m = JSON(data: line) { tell(m) } } }
}
nonisolated private final class Said: @unchecked Sendable {
    private var text = ""; private let lock = NSLock()
    func add(_ d: Data) { lock.withLock { text = String((text + String(decoding: d, as: UTF8.self)).suffix(20_000)) } }
    var all: String { lock.withLock { text } }
    var end: String { lock.withLock { let t = text.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n").suffix(6).joined(separator: "\n"); return t.isEmpty ? "The engine stopped." : t } }
}
