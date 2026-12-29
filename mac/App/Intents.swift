// What Siri, Shortcuts and Spotlight can do with the app: ask an AI, start a group, say what's left on your plans, and open a chat.
// All of it runs inside the app, through the engine its screens use.
import AppIntents
import AppKit

/// What went wrong, in words that Siri can say.
nonisolated private struct Sorry: Error, CustomLocalizedStringResourceConvertible {
    let text: String
    init(_ text: String) { self.text = text }
    var localizedStringResource: LocalizedStringResource { "\(text)" }
}

private enum Reach {
    /// What the engine knows. The app may have been started just for this, so it gets up to 20 seconds. settled: also waits until every AI has been looked at.
    static func state(settled: Bool = false) async throws -> JSON {
        let store = Store.shared, until = Date.now.addingTimeInterval(20)
        while !store.ready, store.problem == nil, Date.now < until { try await Task.sleep(for: .milliseconds(200)) }
        if let p = store.problem { throw Sorry(p) }
        guard store.ready else { throw Sorry("AI Command Center is still starting. Try again in a moment.") }
        var s = try await call("state")
        while settled, Date.now < until, looking(s) { try await Task.sleep(for: .milliseconds(500)); s = try await call("state") }
        return s
    }
    private static func looking(_ s: JSON) -> Bool { Store.order.contains { let t = s.providers[$0].status.state.str; return t.isEmpty || t == "checking" } }
    static func call(_ path: String, _ body: [String: Any]? = nil) async throws -> JSON { do { return try await API.call(path, body) } catch { throw Sorry(error.localizedDescription) } }

    /// The answer in a chat with one AI, or nil while it's still at work.
    static func answer(_ id: String) async throws -> String? {
        guard let room = try? await API.call(API.path("room", ["id": id])), room.status.str != "running", let m = room.messages.list.last(where: { $0.author.str != "you" }) else { return nil }
        if m.status.str == "done", m.text.has { return m.text.str }
        if m.status.str == "stopped" { throw Sorry("The question was stopped.") }
        guard m.status.str == "failed" else { return nil }
        throw Sorry(room.again.has ? "The limit is used up. The chat goes on by itself once it resets." : "\(Words.name(m.author.str)) couldn’t answer. \(m.error.str)")
    }
    /// For Siri: without signs, and only the start of a long answer.
    static func aloud(_ text: String) -> String {
        let t = Mark.plain(text)
        guard t.count > 600 else { return t.isEmpty ? "The answer is there." : t }
        let start = String(t.prefix(600)), end = start.range(of: ". ", options: .backwards)
        return (end.map { String(start[..<$0.lowerBound]) + "." } ?? start + "…") + " The whole answer is in AI Command Center."
    }
    static func trimmed(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines) }
}

// ---- Ask an AI ----
nonisolated enum WhoAnswers: String, AppEnum {
    case automatic, claude, chatgpt, gemini, grok
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "AI"
    static let caseDisplayRepresentations: [WhoAnswers: DisplayRepresentation] = [.automatic: "Automatic", .claude: "Claude", .chatgpt: "ChatGPT", .gemini: "Gemini", .grok: "Grok"]
}
/// The question becomes a normal chat in the app, so you can go on with it there. While it waits, Shortcuts shows how far it is, which also gives it more than the usual half minute.
struct AskAI: AppIntent, ProgressReportingIntent {
    static let title: LocalizedStringResource = "Ask an AI"
    static let description = IntentDescription("Asks Claude, ChatGPT, Gemini or Grok and gives you the answer. Automatic asks the one with the most left on its plan.")
    static let openAppWhenRun = false
    @Parameter(title: "Question", requestValueDialog: "What do you want to ask?") var question: String
    @Parameter(title: "AI", default: .automatic) var ai: WhoAnswers
    static var parameterSummary: some ParameterSummary { Summary("Ask \(\.$ai) \(\.$question)") }

    @MainActor func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let text = Reach.trimmed(question)
        guard !text.isEmpty else { throw Sorry("Write a question first.") }
        let state = try await Reach.state(settled: ai == .automatic)
        guard let who = ai == .automatic ? Auto.pick(state)?.ai : ai.rawValue else { throw Sorry(Auto.nobody(state)) }
        let body: [String: Any] = QuickAsk.alone(who, state.setup).merging(["text": text, "files": [String]()]) { $1 }
        let id = try await Reach.call("rooms", body)["id"].str, until = Date.now.addingTimeInterval(120)
        progress.totalUnitCount = 120
        while Date.now < until {
            if let a = try await Reach.answer(id) { let said = Reach.aloud(a); return .result(value: a, dialog: "\(said)") }
            try await Task.sleep(for: .seconds(1)); progress.completedUnitCount += 1
        }
        let later = "\(Words.name(who)) is still at work. It goes on in AI Command Center, and the answer will be there."
        return .result(value: later, dialog: "\(later)")
    }
}

// ---- Start a group ----
struct StartGroup: AppIntent {
    static let title: LocalizedStringResource = "Start a group"
    static let description = IntentDescription("Gives your AIs something to work on together, with the same members and roles as your last group.")
    static let openAppWhenRun = false
    @Parameter(title: "Task", requestValueDialog: "What should they work on?") var task: String
    static var parameterSummary: some ParameterSummary { Summary("Start a group on \(\.$task)") }

    @MainActor func perform() async throws -> some IntentResult & ReturnsValue<ChatEntity> & ProvidesDialog {
        let text = Reach.trimmed(task)
        guard !text.isEmpty else { throw Sorry("Describe the work first.") }
        let setup = try await Reach.state().setup, names = Rooms.names(setup)
        let body: [String: Any] = (setup.any as? [String: Any] ?? [:]).merging(["text": text, "files": [String]()]) { $1 }
        let id = try await Reach.call("rooms", body)["id"].str
        return .result(value: ChatEntity(id: Route.group(id).spot ?? "", title: String(text.prefix(80)), about: "Group with \(names)"), dialog: "\(names) are at work. You can follow them in AI Command Center.")
    }
}

// ---- What's left ----
struct PlansLeft: AppIntent {
    static let title: LocalizedStringResource = "What’s left on my plans"
    static let description = IntentDescription("Says how much each AI has left right now, and when its limit resets.")
    static let openAppWhenRun = false

    @MainActor func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let state = try await Reach.state(settled: true)
        let lines: [String] = Store.order.filter { state.providers[$0].here.isTrue }.map { ai in
            guard let l = Auto.tightest(state.providers[ai].limits) else { return "\(Words.name(ai)): not known yet" }
            let reset: String = l.resetsAt.date.map { ", resets \(Words.atTime($0))" } ?? ""
            return "\(Words.name(ai)): \(l.left.int)% left\(reset)"
        }
        guard !lines.isEmpty else { throw Sorry("No AI is set up on this computer yet.") }
        let said = lines.joined(separator: ". ") + "."
        return .result(value: lines.joined(separator: "\n"), dialog: "\(said)")
    }
}

// ---- Open a chat ----
/// A chat or a group. id: "chats/…" or "groups/…".
nonisolated struct ChatEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Chat"
    static let defaultQuery = ChatSearch()
    let id: String
    let title: String
    let about: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(title)", subtitle: "\(about)") }
}
nonisolated struct ChatSearch: EntityStringQuery {
    @MainActor func entities(for ids: [String]) async throws -> [ChatEntity] {
        _ = try await Reach.state()
        var out: [ChatEntity] = []
        let rooms = ids.contains { $0.hasPrefix("groups/") } ? try await Reach.call("rooms").list : []
        for id in ids {
            guard let r = Route(spot: id), let own = r.id else { continue }
            if r.section == .groups { if let g = rooms.first(where: { $0["id"].str == own }) { out.append(ChatSearch.group(g)) } }
            else if let c = try? await API.call(API.path("chat", ["id": own, "before": "0"])).chat, c.has { out.append(ChatSearch.chat(c)) }
        }
        return out
    }
    /// Those with these words in their title. The engine also finds chats by what was said in them, which counts only if no title fits.
    @MainActor func entities(matching words: String) async throws -> [ChatEntity] {
        _ = try await Reach.state()
        let w = Reach.trimmed(words)
        if w.isEmpty { return try await suggestedEntities() }
        let chats = try await Reach.call(API.path("chats", ["search": w, "limit": "400"])).chats.list, rooms = try await Reach.call("rooms").list
        func fits(_ j: JSON) -> Bool { j.title.str.localizedStandardContains(w) }
        let named: [ChatEntity] = rooms.filter(fits).map(ChatSearch.group) + chats.filter(fits).map(ChatSearch.chat)
        return named.isEmpty ? chats.prefix(20).map(ChatSearch.chat) : Array(named.prefix(60))
    }
    /// The newest ones.
    @MainActor func suggestedEntities() async throws -> [ChatEntity] {
        _ = try await Reach.state()
        let chats = try await Reach.call("chats?limit=20").chats.list, rooms = try await Reach.call("rooms").list
        return chats.map(ChatSearch.chat) + rooms.prefix(10).map(ChatSearch.group)
    }
    @MainActor private static func chat(_ c: JSON) -> ChatEntity { ChatEntity(id: "chats/\(c["id"].str)", title: c.title.str, about: [Words.sources[c.source.str] ?? Words.name(c.provider.str), Words.home(c)].filter { !$0.isEmpty }.joined(separator: ", ")) }
    @MainActor private static func group(_ r: JSON) -> ChatEntity { ChatEntity(id: "groups/\(r["id"].str)", title: r.title.str, about: "Group with \(Rooms.names(r))") }
}
struct OpenChat: AppIntent {
    static let title: LocalizedStringResource = "Open a chat"
    static let description = IntentDescription("Opens one of your chats or groups in AI Command Center.")
    /// The app has to come to the front here, and macOS only lets it do that if it says so beforehand.
    static let openAppWhenRun = true
    @Parameter(title: "Chat", requestValueDialog: "Which chat?") var chat: ChatEntity
    static var parameterSummary: some ParameterSummary { Summary("Open \(\.$chat)") }

    @MainActor func perform() async throws -> some IntentResult {
        _ = try await Reach.state()
        guard let to = Route(spot: chat.id) else { throw Sorry("This chat no longer exists.") }
        System.shared.open(to); return .result()
    }
}

/// These work without setting anything up, by voice and in Spotlight.
struct ReadyMade: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: AskAI(), phrases: ["Ask \(.applicationName)", "Ask an AI with \(.applicationName)", "Ask \(\.$ai) with \(.applicationName)"], shortTitle: "Ask an AI", systemImageName: "bubble.left")
        AppShortcut(intent: StartGroup(), phrases: ["Start a group in \(.applicationName)", "Start a group with \(.applicationName)"], shortTitle: "Start a group", systemImageName: "bubble.left.and.bubble.right")
        AppShortcut(intent: PlansLeft(), phrases: ["What’s left on my plans in \(.applicationName)", "Check my plans in \(.applicationName)", "Check my limits with \(.applicationName)"], shortTitle: "What’s left", systemImageName: "chart.bar")
        AppShortcut(intent: OpenChat(), phrases: ["Open a chat in \(.applicationName)"], shortTitle: "Open a chat", systemImageName: "arrow.up.forward.app")
    }
}
