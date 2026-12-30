// What the app knows: which Mac it belongs to, whether that can be reached, and what it said last.
import Network
import SwiftUI
import UIKit

enum Page: String, Hashable { case now, chats, groups, mac }
enum Route: Hashable { case chat(String), group(String), usage(String) }

/// Where you are in the app.
@Observable final class Places {
    var tab = Page.now
    var now: [Route] = []
    var chats: [Route] = []
    var groups: [Route] = []
    var mac: [Route] = []
    /// The sheet with a new question.
    var asking = false

    func show(_ page: Page, _ route: Route) {
        tab = page
        switch page {
        case .now: now = [route]
        case .chats: chats = [route]
        case .groups: groups = [route]
        case .mac: mac = [route]
        }
    }
    /// Your message went on in another chat, so that one takes the place of this one.
    func swap(_ old: Route, _ new: Route) {
        if let i = now.lastIndex(of: old) { now[i] = new }
        if let i = chats.lastIndex(of: old) { chats[i] = new }
    }
    /// On top of the page you're looking at.
    func push(_ route: Route) {
        switch tab {
        case .now: now.append(route)
        case .chats: chats.append(route)
        case .groups: groups.append(route)
        case .mac: mac.append(route)
        }
    }
    func reset() { tab = .now; now = []; chats = []; groups = []; mac = []; asking = false }
}

/// One answer of your Mac that stays fresh. It's asked for again when there's news about it, and when the line is back. If the Mac can't be reached, the last one stays.
@Observable final class Feed {
    private(set) var data: JSON?
    private(set) var error: String?
    /// The app on the Mac doesn't have this.
    private(set) var missing = false

    /// For a view's task: it goes on until the view is gone. pause: how long news is collected, in seconds.
    func follow(_ path: String, _ query: [String: String] = [:], on types: Set<String>, pause: Double = 0.3) async {
        let news = Store.shared.news(types)
        await load(path, query)
        for await _ in news {
            try? await Task.sleep(for: .seconds(pause))
            if Task.isCancelled { return }
            await load(path, query)
        }
    }
    func load(_ path: String, _ query: [String: String] = [:]) async {
        do {
            let d = try await Store.shared.get(path, query)
            if Task.isCancelled { return }
            data = d; error = nil; missing = false
        } catch is CancellationError {} catch Trouble.unknown { missing = true; data = nil; error = nil } catch { self.error = error.localizedDescription }
    }
    func clear() { data = nil; error = nil; missing = false }
}

@Observable final class Store {
    static let shared = Store()
    enum Reach { case looking, on, away }

    let go = Places(), about = Feed(), live = Feed(), queue = Feed()
    private(set) var mac: Mac?
    private(set) var reach = Reach.looking
    private(set) var round = 0
    /// Why the phone is no longer connected, for the first page.
    private(set) var note: String?
    /// iOS didn't keep the connection, so it only lasts until the app is closed.
    private(set) var unsaved = false
    /// Something you pressed didn't work.
    var problem: String?
    var hasProblem: Bool { get { problem != nil } set { if !newValue { problem = nil } } }
    /// A code that was opened while the phone is connected already.
    private(set) var offered: PairLink?
    var hasOffer: Bool { get { offered != nil && mac != nil } set { if !newValue, mac != nil { offered = nil } } }
    /// The name of the Mac that takes the place of this one, while the phone waits for its answer.
    private(set) var joining: String?
    /// The first page connects with this one.
    private(set) var pairing: PairLink?

    @ObservationIgnored private var wire: Wire?
    private struct Ear { let types: Set<String>, tell: AsyncStream<JSON>.Continuation }
    @ObservationIgnored private var ears: [UUID: Ear] = [:]
    @ObservationIgnored private let network = NWPathMonitor()
    @ObservationIgnored private var way: String?
    /// Started by the check on the Mac (mac/check/phone.mjs): with a code instead of the camera, and nothing is kept.
    @ObservationIgnored private let test: [String: String]

    private init() {
        var found: [String: String] = [:]
        let words = ProcessInfo.processInfo.arguments
        for name in ["--demo", "--page"] { if let i = words.firstIndex(of: name), i + 1 < words.count { found[name] = words[i + 1] } }
        test = found
        if found["--demo"] == nil, let kept = Keychain.load() { mac = kept; wire = Wire(kept) }
    }

    /// Once, when the app opens.
    func begin() async {
        network.pathUpdateHandler = { path in
            let now = "\(path.status) \(path.availableInterfaces.map(\.name).joined(separator: " "))"
            Task { @MainActor in Store.shared.moved(now) }
        }
        network.start(queue: .global())
        if let text = test["--demo"], mac == nil, let link = PairLink(text) {
            do { try await connect(link) } catch { note = error.localizedDescription; return }
        }
        await openFirst()
    }
    /// Another network: the way that worked may be gone, and another one may work now.
    private func moved(_ now: String) {
        defer { way = now }
        guard let way, way != now, mac != nil else { return }
        wire?.afresh()
        round += 1
    }
    /// For the check: goes straight to a page.
    private func openFirst() async {
        guard let page = test["--page"] else { return }
        switch page {
        case "chat": if let c = try? await get("chats", ["limit": "20"]), let first = c.chats.list.first(where: { $0.lastRole.str == "assistant" }) ?? c.chats.list.first { go.show(.chats, .chat(first["id"].str)) }
        case "group": if let r = try? await get("rooms"), let first = r.list.first { go.show(.groups, .group(first["id"].str)) }
        case "new": go.tab = .groups; go.asking = true
        default: go.tab = Page(rawValue: page) ?? .now
        }
    }

    // ---- Connecting ----
    /// From the camera, the clipboard or a link that was opened. Says whether it's a code of a Mac.
    @discardableResult func open(_ text: String) -> Bool {
        guard let link = PairLink(text) else { return false }
        if mac == nil { pairing = link } else { offered = link }
        return true
    }
    /// The Mac it's connected to stays until the new one has answered.
    func takeOffer(_ link: PairLink) {
        offered = nil
        guard joining == nil else { return }
        joining = link.name
        Task {
            do { try await connect(link) } catch is CancellationError {} catch { problem = error.localizedDescription }
            joining = nil
        }
    }
    func connect(_ link: PairLink) async throws {
        let new = try await Wire.pair(link, as: UIDevice.current.name)
        if mac != nil { forget(nil); round += 1 }
        note = nil; pairing = nil
        unsaved = test["--demo"] == nil && !Keychain.save(new)
        wire?.close()
        wire = Wire(new); reach = .looking; mac = new
    }
    func stopPairing() { pairing = nil }
    /// why: nil if you wanted it yourself.
    func forget(_ why: String?) {
        if test["--demo"] == nil { Keychain.clear() }
        wire?.close(); wire = nil
        mac = nil; note = why; unsaved = false; offered = nil
        for f in [about, live, queue] { f.clear() }
        Pictures.shared.clear()
        go.reset()
    }
    /// Your Mac may have another name by now, more addresses, or another place where it listens.
    func noteAbout() {
        guard var new = mac else { return }
        let hosts = about.data?.addresses.list.map(\.str).filter { !$0.isEmpty } ?? []
        if !hosts.isEmpty { new.hosts = hosts }
        if let name = about.data?.mac.string, !name.isEmpty { new.name = name }
        new.last = wire?.host ?? new.last; new.port = wire?.port ?? new.port
        guard new != mac else { return }
        mac = new
        wire?.use(new.ways)
        if test["--demo"] == nil { unsaved = !Keychain.save(new) }
    }

    private static let gone = "This iPhone was removed on your Mac. To use it again, scan a new code there."

    // ---- The line ----
    /// Listens for news as long as the app is open, and comes back by itself when the line breaks.
    func stayConnected() async {
        var pause = 1.0
        while !Task.isCancelled, let wire {
            // Always looks around first: the Mac may be asleep, or somewhere else on the network.
            wire.lost()
            do {
                let bytes = try await wire.news()
                reach = .on; pause = 1; noteAbout()
                hear(.object(["type": .string("back")]))
                for try await line in bytes.lines { if let e = Wire.event(line) { hear(e) } }
                if Task.isCancelled { return }
                reach = .looking
            } catch Trouble.removed {
                if wire === self.wire { forget(Store.gone) }
                return
            } catch {
                if Task.isCancelled { return }
                // The line broke: look once more before saying so.
                reach = reach == .on ? .looking : .away
            }
            try? await Task.sleep(for: .seconds(pause))
            pause = min(pause * 2, 5)
        }
    }
    func tryAgain() { wire?.afresh(); reach = .looking; round += 1 }
    private func hear(_ e: JSON) {
        let type = e.type.str
        for ear in ears.values where type == "back" || ear.types.contains(type) { ear.tell.yield(e) }
    }
    /// What's new of these kinds, and “back” whenever something may have been missed. all: every single one, otherwise only that there was something.
    func news(_ types: Set<String>, all: Bool = false) -> AsyncStream<JSON> {
        let key = UUID()
        let (stream, tell) = AsyncStream.makeStream(of: JSON.self, bufferingPolicy: all ? .unbounded : .bufferingNewest(1))
        ears[key] = Ear(types: types, tell: tell)
        tell.onTermination = { _ in Task { @MainActor in Store.shared.ears[key] = nil } }
        return stream
    }

    // ---- Asking and doing ----
    func get(_ path: String, _ query: [String: String] = [:]) async throws -> JSON {
        try await with { wire in try await wire.call("GET", path, query: query) }
    }
    @discardableResult func post(_ path: String, _ body: [String: Any] = [:]) async throws -> JSON {
        let data = try JSONSerialization.data(withJSONObject: body)
        return try await with { wire in try await wire.call("POST", path, body: data) }
    }
    func picture(_ path: String) async throws -> Data {
        try await with { wire in try await wire.bytes("GET", "attachment", query: ["path": path]) }
    }
    private func with<T>(_ ask: (Wire) async throws -> T) async throws -> T {
        guard let wire else { throw Trouble.away }
        do { return try await ask(wire) } catch Trouble.removed {
            if wire === self.wire { forget(Store.gone) }
            throw Trouble.removed
        }
    }
    /// For buttons: if it doesn't work, a message says why.
    func act(_ path: String, _ body: [String: Any] = [:]) {
        Task { do { try await post(path, body) } catch is CancellationError {} catch { problem = error.localizedDescription } }
    }

    // ---- The AIs ----
    var ais: [JSON] { about.data?.ais.list ?? [] }
    var ready: [String] { ais.filter { $0.ready.isTrue }.map { $0["id"].str } }
    func ai(_ id: String) -> JSON { ais.first { $0["id"].str == id } ?? .null }
}
