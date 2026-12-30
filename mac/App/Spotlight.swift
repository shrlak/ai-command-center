// Your chats and groups in the Mac's own search (⌘Space). Spotlight keeps what it needs for that on this Mac only.
// A chat that goes, goes from there too, and switching this off in Settings takes out everything.
import AppKit
import CoreSpotlight
import Observation
import UniformTypeIdentifiers

@Observable final class Spotlight {
    static let shared = Spotlight()
    private(set) var on = UserDefaults.standard.object(forKey: "spotlight") as? Bool ?? true
    @ObservationIgnored private var work: Task<Void, Never>?
    @ObservationIgnored private let shelf = Findable()
    @ObservationIgnored private let asks = Asks()
    /// The sample chats and hidden tests stay out of your search.
    private static let allowed = !Engine.demo && Snapshot.folder == nil && CSSearchableIndex.isIndexingAvailable()

    func start() {
        guard Spotlight.allowed else { return }
        CSSearchableIndex.default().indexDelegate = asks
        turnTo(on)
    }
    func turn(_ next: Bool) {
        on = next
        guard Spotlight.allowed else { return }
        UserDefaults.standard.set(next, forKey: "spotlight"); turnTo(next)
    }
    /// Spotlight lost its index and wants everything again.
    fileprivate func again() { guard on, Spotlight.allowed else { return }; next { await self.shelf.forget(); await self.follow() } }

    /// The chat or group behind what you picked.
    static func route(_ a: NSUserActivity) -> Route? { a.activityType == CSSearchableItemActionType ? (a.userInfo?[CSSearchableItemActivityIdentifier] as? String).flatMap(Route.init(spot:)) : nil }

    private func turnTo(_ on: Bool) { next { if on { await self.follow() } else { await self.shelf.clear() } } }
    /// One thing after the other: what's running stops first.
    private func next(_ run: @escaping () async -> Void) {
        let old = work; old?.cancel()
        work = Task(priority: .utility) { await old?.value; if !Task.isCancelled { await run() } }
    }
    /// Once a little after the start, and then after changes, but never more often than every 30 seconds. Once an hour it looks at every chat again.
    private func follow() async {
        let changes = Bus.shared.changes { ["chats", "rooms", "room", "projects"].contains($0.type.str) }
        try? await Task.sleep(for: .seconds(5))
        if Task.isCancelled { return }
        var full = Date.now
        await shelf.refresh(API.base, whole: true); try? await Task.sleep(for: .seconds(30))
        for await _ in changes {
            if Task.isCancelled { return }
            let whole = Date.now.timeIntervalSince(full) > 3600; if whole { full = .now }
            await shelf.refresh(API.base, whole: whole); try? await Task.sleep(for: .seconds(30))
        }
    }
}

/// macOS asks for things again if its index got damaged.
private final class Asks: NSObject, CSSearchableIndexDelegate {
    nonisolated func searchableIndex(_ index: CSSearchableIndex, reindexAllSearchableItemsWithAcknowledgementHandler done: @escaping () -> Void) { Task { @MainActor in Spotlight.shared.again() }; done() }
    nonisolated func searchableIndex(_ index: CSSearchableIndex, reindexSearchableItemsWithIdentifiers ids: [String], acknowledgementHandler done: @escaping () -> Void) { Task { @MainActor in Spotlight.shared.again() }; done() }
}

/// Does the work in the background and remembers what Spotlight has: for each chat when it last changed, in a small file. So only what's new is handed over.
private actor Findable {
    /// text: what was said last. A group's list doesn't have all of it, so for a group it's read when it's needed.
    nonisolated private struct Thing { let id: String, title: String, about: String, words: [String], made: Date?, at: Date?, stamp: String; var text = "" }
    private static let batch = 200
    private let net = URLSession(configuration: .ephemeral)
    private var known: [String: String]?

    /// whole: looks at every chat. Otherwise the newest ones are enough, unless there's one more or less than there should be.
    func refresh(_ base: String, whole: Bool) async {
        if known == nil {
            known = Findable.read()
            if known == nil { guard (try? await CSSearchableIndex.default().deleteAllSearchableItems()) != nil else { return }; known = [:]; save() }
        }
        if let c = await chats(base, whole) {
            if c.all { await drop("chats/", but: Set(c.list.map(\.id))) }
            await put(c.list.filter { known?[$0.id] != $0.stamp })
        }
        if let r = await ask("\(base)/api/rooms")?.list {
            let all = r.map(Findable.group)
            await drop("groups/", but: Set(all.map(\.id)))
            var new: [Thing] = []
            for var g in all where known?[g.id] != g.stamp {
                if Task.isCancelled { return }
                g.text = await said(base, g.id); new.append(g)
            }
            await put(new)
        }
    }
    func forget() { known = nil; try? FileManager.default.removeItem(at: Findable.file) }
    /// The file goes last. If Spotlight didn't listen, it's tried again at the next start.
    func clear() async {
        guard FileManager.default.fileExists(atPath: Findable.file.path) else { return }
        if (try? await CSSearchableIndex.default().deleteAllSearchableItems()) != nil { forget() }
    }

    // ---- What there is ----
    private func ask(_ address: String) async -> JSON? {
        guard let u = URL(string: address) else { return nil }
        var r = URLRequest(url: u); r.setValue("1", forHTTPHeaderField: "x-command-center"); r.timeoutInterval = 60
        guard let (d, answer) = try? await net.data(for: r), (answer as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return JSON(data: d)
    }
    /// all: the list is complete, so what isn't in it is gone.
    private func chats(_ base: String, _ whole: Bool) async -> (list: [Thing], all: Bool)? {
        if !whole, let d = await ask("\(base)/api/chats?limit=\(Findable.batch)") {
            let list = d.chats.list.map(Findable.chat), there = d.counts.all.int, had = known?.keys.filter { $0.hasPrefix("chats/") }.count ?? 0
            if list.count >= there { return (list, true) }
            // The newest stand first. If one of them hasn't changed and the number is right, nothing below them has changed either.
            if had + list.filter({ known?[$0.id] == nil }).count == there, list.contains(where: { known?[$0.id] == $0.stamp }) { return (list, false) }
        }
        guard let d = await ask("\(base)/api/chats?limit=20000") else { return nil }
        let list = d.chats.list.map(Findable.chat); return (list, list.count >= d.counts.all.int)
    }
    private func said(_ base: String, _ spot: String) async -> String {
        let id = String(spot.dropFirst("groups/".count)).addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(.init(charactersIn: "-._~"))) ?? ""
        guard let m = await ask("\(base)/api/room?id=\(id)")?.messages.list.last(where: { $0.text.has }) else { return "" }
        return Findable.plain((Words.names[m.author.str] ?? m.author.str) + ": " + m.text.str)
    }

    nonisolated private static func chat(_ c: JSON) -> Thing {
        let ai = c.source.str.hasPrefix("duet-") ? "Duet" : Words.names[c.provider.str] ?? c.provider.str, app = Words.sources[c.source.str] ?? ai
        let place = Words.home(c), about = [app.contains(ai) ? app : "\(ai), \(app)", place].filter { !$0.isEmpty }.joined(separator: ", ")
        let words = [ai, app, place, c.project.str, c.repo.str].filter { !$0.isEmpty }, last = c.lastText.str
        return Thing(id: "chats/\(c["id"].str)", title: c.title.str, about: about, words: words, made: c.createdAt.date, at: c.updatedAt.date, stamp: stamp(c, about + c.project.str), text: last.isEmpty ? "" : plain((c.lastRole.str == "user" ? "You: " : "") + last))
    }
    nonisolated private static func group(_ r: JSON) -> Thing {
        let ais = r.seats.list.map { Words.names[$0.provider.str] ?? $0.provider.str }, places = r.places.list.map(\.name.str).filter { !$0.isEmpty }
        let about = (["Group with \(ais.joined(separator: ", "))"] + places).joined(separator: ", ")
        return Thing(id: "groups/\(r["id"].str)", title: r.title.str, about: about, words: ["Group"] + ais + places, made: r.createdAt.date, at: r.updatedAt.date, stamp: stamp(r, about))
    }
    /// When it last changed, and a short sum of its title and its place, because those can change without a new message.
    nonisolated private static func stamp(_ c: JSON, _ about: String) -> String {
        let sum = (c.title.str + "\n" + about).utf8.reduce(UInt64(14_695_981_039_346_656_037)) { ($0 ^ UInt64($1)) &* 1_099_511_628_211 }
        return "\(c.updatedAt.int)-\(String(sum, radix: 36))"
    }
    nonisolated private static func plain(_ s: String) -> String { String(s.prefix(600).replacing(/[#*`>|]/, with: "").replacing(/\s+/, with: " ").prefix(300)) }

    // ---- What Spotlight gets ----
    private func put(_ things: [Thing]) async {
        var rest = things[...]
        while !rest.isEmpty, !Task.isCancelled {
            let now = rest.prefix(Findable.batch); rest = rest.dropFirst(Findable.batch)
            // What didn't arrive isn't written down, so it comes along the next time.
            guard (try? await CSSearchableIndex.default().indexSearchableItems(now.map(Findable.item))) != nil else { return }
            for t in now { known?[t.id] = t.stamp }
            save()
            try? await Task.sleep(for: .milliseconds(100))
        }
    }
    private func drop(_ kind: String, but there: Set<String>) async {
        let gone = (known ?? [:]).keys.filter { $0.hasPrefix(kind) && !there.contains($0) }
        guard !gone.isEmpty, !Task.isCancelled, (try? await CSSearchableIndex.default().deleteSearchableItems(withIdentifiers: gone)) != nil else { return }
        for id in gone { known?[id] = nil }
        save()
    }
    nonisolated private static func item(_ t: Thing) -> CSSearchableItem {
        let a = CSSearchableItemAttributeSet(contentType: .text)
        a.title = t.title; a.displayName = t.title; a.contentDescription = t.text.isEmpty ? t.about : "\(t.about)\n\(t.text)"; a.keywords = t.words
        a.contentCreationDate = t.made; a.contentModificationDate = t.at
        let i = CSSearchableItem(uniqueIdentifier: t.id, domainIdentifier: String(t.id.prefix { $0 != "/" }), attributeSet: a)
        // Without this, macOS forgets it after a month.
        i.expirationDate = .distantFuture
        return i
    }

    // ---- What's remembered ----
    /// In the app's own folder in Library. A test version of the app has another one, because Spotlight keeps the two apart as well.
    nonisolated private static var file: URL { URL.applicationSupportDirectory.appending(path: Bundle.main.bundleIdentifier ?? "local.ai-command-center").appending(path: "spotlight.json") }
    nonisolated private static func read() -> [String: String]? { (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode([String: String].self, from: $0) } }
    private func save() {
        guard let known, let d = try? JSONEncoder().encode(known) else { return }
        try? FileManager.default.createDirectory(at: Findable.file.deletingLastPathComponent(), withIntermediateDirectories: true); try? d.write(to: Findable.file, options: .atomic)
    }
}
