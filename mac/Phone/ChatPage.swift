// One chat: everything that was said, what the AI is doing, and the field you write in.
import SwiftUI

/// Keeps a chat together: its newest part from the Mac, the older messages you've loaded, and the text that's coming in.
@Observable final class ChatTalk {
    private(set) var d: JSON?
    private(set) var error: String?
    /// The Mac did answer, but there's nothing to show. Then error says why.
    private(set) var missing = false
    private(set) var messages: [JSON] = []
    private(set) var steps: [JSON] = []
    private(set) var more = false
    private var news: [String: JSON] = [:]
    @ObservationIgnored private var known = false
    @ObservationIgnored private var keys: [Int: String] = [:]

    private static func size(_ t: JSON) -> Int { t.parts.list.reduce(0) { $0 + $1.str.utf8.count } }

    func follow(_ id: String) async {
        let ear = Store.shared.news(["chats", "chat-delta"], all: true)
        await load(id)
        // Other chats are always busy, so only what's about this one counts. While much is going on, it's asked for once in a while.
        let ask = AsyncStream.makeStream(of: Void.self, bufferingPolicy: .bufferingNewest(1))
        let loader = Task { for await _ in ask.stream { await load(id); try? await Task.sleep(for: .milliseconds(700)); if Task.isCancelled { return } } }
        defer { loader.cancel(); ask.continuation.finish() }
        for await e in ear {
            // What was new before the line broke may be old by now.
            if e.type.str == "back" { news = [:] }
            if e.type.str == "chat-delta" { if e["id"].str == id { news[e.turn.id] = e.turn } }
            else if e["id"].isNull || e["id"].str == id { ask.continuation.yield() }
        }
    }
    func load(_ id: String) async {
        do {
            let new = try await Store.shared.get("chat", ["id": id])
            if Task.isCancelled { return }
            error = nil; missing = false
            take(new)
        } catch is CancellationError {} catch { self.error = error.localizedDescription; missing = Trouble.answered(error) }
    }
    /// Puts the newest part under the older messages that are there already.
    private func take(_ new: JSON) {
        guard new != d else { return }
        let first = new.messages[0].seq.int, all = !new.more.isTrue
        // So much is new that it doesn't reach back to what was there. The part in between is loaded again when you ask for it.
        if !all, (messages.last?.seq.int ?? 0) < first { messages = []; steps = []; known = false }
        if !known { more = !all; known = true }
        messages = messages.filter { $0.seq.int < first } + new.messages.list
        steps = (all ? [] : steps.filter { $0.after.int < first }) + new.steps.list
        d = new
    }
    func older(_ id: String) async throws {
        guard let first = messages.first else { return }
        let r = try await Store.shared.get("chat", ["id": id, "before": String(first.seq.int)])
        messages = r.messages.list + messages; steps = r.steps.list + steps; more = r.more.isTrue
    }

    var turns: [JSON] {
        (d?.turns.list ?? []).map { t in
            guard t.state.str == "working", let n = news[t.id], ChatTalk.size(n) >= ChatTalk.size(t) else { return t }
            return n
        }
    }
    var mine: JSON? { turns.first { $0.state.str == "working" } }
    func items() -> [Turns.Item] { Turns.compose(messages, turns, &keys) }
    /// What it did last, if that came after the last message.
    var latest: String? { guard let s = steps.last, s.after.int >= messages.last?.seq.int ?? 0 else { return nil }; return s.text.string }
}

struct ChatPage: View {
    let id: String
    @Environment(Store.self) private var store
    @Environment(\.scenePhase) private var phase
    @State private var talk = ChatTalk()
    @State private var sent = 0
    @State private var loading = false

    var body: some View {
        // Not a Group: with one, following and marking as read would start over once the messages are there.
        ZStack {
            if let d = talk.d { page(d) }
            else if talk.missing { ContentUnavailableView("This chat can’t be shown", systemImage: "bubble.left", description: Text(talk.error ?? "")) }
            else if let e = talk.error, store.reach != .looking { Failed(text: e) { store.tryAgain() } }
            else { Loading() }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .reachable()
        .task { await talk.follow(id) }
        .task(id: phase == .active) { await read(phase == .active) }
    }
    /// While the chat is in front of you, what arrives in it is read.
    private func read(_ there: Bool) async {
        guard there else { return }
        while !Task.isCancelled { _ = try? await store.post("chat/read", ["id": id, "on": true]); try? await Task.sleep(for: .seconds(20)) }
        Task { _ = try? await store.post("chat/read", ["id": id, "on": false]) }
    }

    private func page(_ d: JSON) -> some View {
        let c = d.chat, ai = Words.face(c)
        return TalkScroll(sent: sent, held: loading) { rows(d, ai) }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                VStack(spacing: 0) {
                    if let n = note(d, ai) { hint(n.text, n.next) }
                    Composer("Message \(Words.name(ai))", key: "chat-" + id, hold: hold(d, ai), stop: talk.mine == nil ? nil : { store.act("chat/stop", ["id": id]) }) { try await say($0) }
                }
            }
            .toolbar {
                ToolbarItem(placement: .principal) { Heading(ais: [ai], title: c.title.string ?? "New chat", line: under(c)) }
                ToolbarItem(placement: .primaryAction) { menu(c) }
            }
    }
    private func under(_ c: JSON) -> String {
        let place = Words.home(c), tool = Words.sources[c.source.str] ?? Words.name(Words.face(c))
        return place.isEmpty ? tool : "\(tool), \(place)"
    }
    private func menu(_ c: JSON) -> some View {
        let done = c.status.str == "done"
        return Menu {
            if c.status.str != "working" { Button { store.act("chat/mark", ["id": id, "done": !done]) } label: { Label(done ? "Not done yet" : "Mark as done", systemImage: done ? "arrow.uturn.backward" : "checkmark") } }
            if let url = URL(string: c.url.str), url.scheme == "https" { Link(destination: url) { Label("Open website", systemImage: "safari") } }
            Button { store.go.push(.usage(c.provider.str)) } label: { Label("Limits and usage", systemImage: "gauge.with.dots.needle.33percent") }
        } label: { Image(systemName: "ellipsis.circle") }.accessibilityLabel("More")
    }

    // ---- The talk ----
    @ViewBuilder private func rows(_ d: JSON, _ ai: String) -> some View {
        let items = talk.items(), did = Dictionary(grouping: talk.steps) { $0.after.int }, working = d.chat.status.str == "working", again = d.again.turn
        if talk.more { Button(loading ? "Loading" : "Show earlier messages") { older() }.disabled(loading).frame(maxWidth: .infinity, minHeight: 44) }
        if items.isEmpty, !working { Text(d.cloud.error.string ?? "There are no messages in this chat.").foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.top, 60) }
        ForEach(Array(items.enumerated()), id: \.element.id) { n, item in
            row(d, ai, item, n > 0 ? items[n - 1] : nil, n + 1 < items.count ? items[n + 1] : nil, again)
            // The only step so far already stands next to the dots.
            if let s = item.seq, let list = did[s], !(working && s == talk.messages.last?.seq.int && list.count == 1) { Did(steps: list) }
        }
        if working, talk.mine == nil { Typing(ai: ai, activity: talk.latest) }
        if let n = stopped(d) { Again(kind: "chat", id: id, note: n) }
    }
    /// What the Mac says about a limit. A chat that stopped in its own tool can go on from here as well.
    private func stopped(_ d: JSON) -> JSON? {
        if d.again.has { return d.again }
        guard d.stopped.has else { return nil }
        var o = d.stopped.fields; o["providers"] = .array([d.stopped.provider]); o["offer"] = .bool(true); return .object(o)
    }
    @ViewBuilder private func row(_ d: JSON, _ ai: String, _ item: Turns.Item, _ before: Turns.Item?, _ after: Turns.Item?, _ again: JSON) -> some View {
        let t = item.turn
        if t.isNull {
            let far = stamp(item, before), first = before?.role != item.role || far != nil, last = after?.role != item.role
            if let far { Stamp(text: Words.stamp(far)) }
            if item.role == "user" { Yours(text: item.text, first: first, last: last) } else { Theirs(ai: speaker(d, item, ai), text: item.text, first: first, last: last) }
        } else if t.state.str == "working" {
            if t.ask.has { Asks(ai: ai, ask: t.ask) { yes in store.act("chat/answer", ["id": id, "ask": t.ask["id"].any, "yes": yes]) } } else { Typing(ai: ai, activity: t.activity.string ?? talk.latest) }
        } else if again.isNull || t["id"] != again { ended(d, ai, item, t) }
    }
    private func stamp(_ item: Turns.Item, _ before: Turns.Item?) -> Date? {
        guard let t = item.ts else { return nil }
        guard let b = before?.ts else { return before == nil ? t : nil }
        return t.timeIntervalSince(b) > 30 * 60 ? t : nil
    }
    /// A chat that was handed on keeps the faces of those who wrote in it before.
    private func speaker(_ d: JSON, _ item: Turns.Item, _ ai: String) -> String {
        guard let s = item.seq else { return ai }
        return d.from.voices.list.first { s <= $0.upTo.int }?.provider.string ?? ai
    }
    @ViewBuilder private func ended(_ d: JSON, _ ai: String, _ item: Turns.Item, _ t: JSON) -> some View {
        // A chat whose own session is gone goes on in a new one. That's a step for the Mac.
        let can = !t.gone.isTrue && d.chat.status.str != "working", label = item.begun && d.same.isTrue ? "Go on" : "Send again"
        if t.state.str == "failed" {
            Trap(title: "\(Words.name(ai)) couldn’t \(item.begun ? "finish" : "answer").", text: t.error.str, button: can ? label : nil) { retry(t) }
        } else {
            Aside(text: t.error.has ? t.error.str : "Stopped.")
            if can { Button(label) { retry(t) }.font(.subheadline).padding(.leading, 50).frame(minHeight: 44) }
        }
    }
    private func retry(_ t: JSON) { store.act("chat/retry", ["id": id, "turn": t["id"].any]) }
    private func older() {
        loading = true
        Task {
            do { try await talk.older(id) } catch is CancellationError {} catch { store.problem = error.localizedDescription }
            try? await Task.sleep(for: .milliseconds(200)) // until they have their place
            loading = false
        }
    }

    // ---- Writing ----
    private func say(_ text: String) async throws {
        let r = try await store.post("chat/say", ["id": id, "text": text])
        sent += 1
        if let now = r["id"].string, now != id { store.go.swap(.chat(id), .chat(now)) } else { await talk.load(id) }
    }
    /// Why a message can't go out at the moment.
    private func hold(_ d: JSON, _ ai: String) -> String? {
        if d.elsewhere.str == "busy" { return "\(Words.name(ai)) is still working. You can send this once it’s done." }
        if talk.mine != nil { return "\(Words.name(ai)) is still answering. You can send this right after, or stop it." }
        return nil
    }
    /// What you should know before you write. The same words as on the Mac.
    private func note(_ d: JSON, _ ai: String) -> (text: String, next: String?)? {
        let who = Words.name(ai), source = d.chat.source.str, tool = Words.sources[source] ?? who
        if d.cloud.gone.isTrue { return ("This chat is archived at claude.ai. Your message starts a new chat that knows everything above.", nil) }
        if d.elsewhere.str == "busy" { return ("\(who) is working in this chat in another window on your Mac.", nil) }
        if d.elsewhere.str == "open" { return (source == "codex" ? "This chat is open in Codex on your Mac. Close it there before you write here." : "This chat is also open in another \(tool) window on your Mac. That window won’t show what you write here.", nil) }
        if d.archived.isTrue { return ("This chat is in \(tool)’s archive. Your message brings it back.", nil) }
        if d.ear.on.isTrue { return ("Connected. What you write here goes into the real chat at chatgpt.com.", nil) }
        if source == "app" || d.same.isTrue { return nil }
        if let next = d.next.string { return ("You went on with this chat in the app.", next) }
        return ("Your message starts a new chat that knows everything above. The original stays as it is.", nil)
    }
    private func hint(_ text: String, _ next: String?) -> some View {
        VStack(spacing: 0) {
            Divider()
            HStack(spacing: 10) {
                Text(text).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                if let next { Button("Open it") { store.go.swap(.chat(id), .chat(next)) }.frame(minHeight: 44) }
            }.font(.footnote).foregroundStyle(.secondary).padding(.horizontal, 16).padding(.top, 8)
        }.background(.bar)
    }
}
/// The top of a talk: who, and what it's about.
struct Heading: View {
    let ais: [String], title: String, line: String
    var body: some View {
        HStack(spacing: 8) {
            Faces(ais: ais, size: 30)
            VStack(alignment: .leading, spacing: 0) {
                Text(title).font(.subheadline.weight(.semibold)).lineLimit(1)
                Text(line).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
        .accessibilityElement(children: .ignore).accessibilityLabel("\(title), \(Words.list(ais.map(Words.name)))").accessibilityAddTraits(.isHeader)
    }
}
