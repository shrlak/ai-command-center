// One chat: what was said so far, what's being written right now, and the box to go on with it.
import AppKit
import SwiftUI

/// The chat with everything you've scrolled up to, and your messages in progress. News about those comes many times a second, without asking again.
@Observable private final class ChatTalk {
    let feed = Feed("chats")
    private(set) var d: JSON?
    private(set) var messages: [JSON] = []
    private(set) var steps: [JSON] = []
    private(set) var more: Bool?
    /// Where the talk is divided into stretches: the number of the first message of each.
    private(set) var marks: [Int] = []
    /// While text is coming in, it speaks for itself. When it pauses, the dots come back.
    private(set) var quiet = true
    private var news: [String: JSON] = [:]
    @ObservationIgnored private var pause: Task<Void, Never>?
    @ObservationIgnored private var keys: [Int: String] = [:]

    private static func size(_ t: JSON) -> Int { t.parts.list.reduce(0) { $0 + $1.str.utf8.count } }

    func follow(_ id: String) async {
        let ear = Bus.shared.listen { [weak self] e in if e.type.str == "chat-delta", e["id"].str == id { self?.hear(e.turn) } }
        defer { Bus.shared.leave(ear); pause?.cancel() }
        await feed.follow(API.path("chat", ["id": id]))
    }
    private func hear(_ t: JSON) {
        if ChatTalk.size(t) > ChatTalk.size(news[t.id] ?? .null) {
            quiet = false; pause?.cancel()
            pause = Task { try? await Task.sleep(for: .milliseconds(1500)); if !Task.isCancelled { quiet = true } }
        }
        news[t.id] = t
    }
    /// Puts the newest answer of the engine under the older messages you've loaded before.
    func take() {
        guard let new = feed.data, new != d else { return }
        let first = new.messages[0].seq.int, all = !new.more.isTrue
        // So much is new that it doesn't reach back to what was there. The part in between is loaded again when you ask for earlier messages.
        if !all, (messages.last?.seq.int ?? 0) < first { messages = []; steps = []; marks = []; more = nil }
        if more == nil { more = !all; marks = ChatTalk.marks(new.messages.list) }
        messages = messages.filter { $0.seq.int < first } + new.messages.list
        steps = (all ? [] : steps.filter { $0.after.int < first }) + new.steps.list
        d = new
        let last = marks.last ?? 0, tail = messages.filter { $0.seq.int >= last }; if tail.count > 40 { marks += ChatTalk.marks(Array(tail.dropFirst(20))) }
    }
    private static func marks(_ m: [JSON]) -> [Int] { stride(from: 0, to: m.count, by: 20).map { m[$0].seq.int } }
    func reload() async { await feed.load(); take() }
    func older(_ id: String) async throws {
        guard let first = messages.first else { return }
        let r = try await API.call(API.path("chat", ["id": id, "before": String(first.seq.int)]))
        marks = ChatTalk.marks(r.messages.list) + marks; messages = r.messages.list + messages; steps = r.steps.list + steps; more = r.more.isTrue
    }

    var turns: [JSON] { (d?.turns.list ?? []).map { t in guard t.state.str == "working", let n = news[t.id], ChatTalk.size(n) >= ChatTalk.size(t) else { return t }; return n } }
    var mine: JSON? { turns.first { $0.state.str == "working" } }
    func items() -> [Turns.Item] {
        Turns.compose(messages, turns, &keys).filter { i in i.turn.isNull || i.turn.state.str != "working" || quiet || i.turn.activity.has || i.turn.ask.has || ChatTalk.size(i.turn) == 0 }
    }
    /// What it did last, if that came after the last message. It stands next to the dots while it works.
    var latest: String? { guard let s = steps.last, s.after.int >= messages.last?.seq.int ?? 0 else { return nil }; return s.text.string }
}

/// While the chat is in front of you, what arrives in it is read. In a hidden window, or behind another one, it stays new.
private struct InFront: ViewModifier {
    let id: String, there: Bool
    @Environment(\.controlActiveState) private var window
    func body(content: Content) -> some View {
        let on = there && (window != .inactive || Drive.on)
        content.task(id: on) {
            guard on else { return }
            while !Task.isCancelled { _ = try? await API.call("chat/read", ["id": id, "on": true]); try? await Task.sleep(for: .seconds(20)) }
            Task { _ = try? await API.call("chat/read", ["id": id, "on": false]) }
        }
    }
}

/// One line of the talk, with everything that belongs right under it.
private struct Row: Identifiable {
    let item: Turns.Item, by: String, first: Bool, last: Bool
    var time: Date?, read: Bool?, joins = false, steps: [JSON] = []
    var id: String { item.id }
}

/// side: how this chat opens another one, and whether there's one next to it.
struct ChatView: View {
    let id: String, side: Side
    init(id: String, side: Side) { self.id = id; self.side = side }
    @Environment(Store.self) private var store
    @Environment(\.room) private var room
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var talk = ChatTalk()
    @State private var extras = Feed("extras", "settings")
    @State private var skills: [Skill] = []
    @State private var width: CGFloat = 800
    @State private var held = false
    @State private var handing = false
    /// How many files were changed in this chat.
    @State private var changed = Feed("chats")
    /// The window that shows how a chat at chatgpt.com starts to listen.
    @State private var linking = false
    /// The menus show your choice at once, without waiting for the engine.
    @State private var picked: JSON?
    @State private var wish: [String: String] = [:]
    private static let how = ["claude": "Claude asks before most commands.", "chatgpt": "ChatGPT’s commands can only change this folder.", "gemini": "Gemini’s commands run closed off from the rest of your computer.", "grok": "Grok changes files in this folder, but runs no commands."]

    var body: some View {
        ZStack {
            if talk.d == nil, let e = talk.feed.error {
                Empty(icon: "exclamationmark.triangle", title: "This chat can’t be shown", text: e) { Button("Try again") { Task { await talk.reload() } }.buttonStyle(.pill); if side.two { Button(side.closing, action: side.close).buttonStyle(.pill) } }
            } else { page }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity).onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .modifier(InFront(id: id, there: talk.d != nil)).modifier(TakesFiles())
        .task(id: id) { await talk.follow(id) }.onChange(of: talk.feed.data, initial: true) { talk.take() }
        .task(id: knows) { await extras.follow(knows ? "extras" : nil) }.onChange(of: extras.data, initial: true) { skills = Skills.of(extras.data, [ai]) }
        .task(id: id) { await changed.follow(Changes.path(id, count: true)) }
        .environment(\.spot, Spot(id: id, title: c.title.str, repo: c.repo.string, side: side))
        .sheet(isPresented: $linking) { Listen(id: id, ear: talk.d?.ear ?? .null) }
        .sheet(isPresented: $handing) { HandOver(chat: c) { to in side.open(.chat(to)) } }
    }

    // ---- What everything here asks for ----
    private var c: JSON { talk.d?.chat ?? .null }
    private var ai: String { c.provider.str }
    private var name: String { Words.name(ai) }
    private var face: String { Words.face(c) }
    private var working: Bool { c.status.str == "working" }
    /// Skills work where everything is allowed, and where Claude can ask you first.
    private var knows: Bool { guard let d = talk.d, store.settings.extras.isTrue else { return false }; return d.may.str == "all" || (ai == "claude" && c.source.str != "app") }
    /// In a narrow window the list isn't next to the chat. Two chats next to each other take its place earlier.
    private var back: (() -> Void)? {
        let left = store.route.section == .chats && store.route.id == id
        guard room <= 830 || ((side.two || side.picking) && left && room <= 1079) else { return nil }
        return { store.go(Route(.chats)) }
    }

    private var page: some View {
        ScrollViewReader { reader in
            VStack(spacing: 0) {
                head
                if c.tasks.has { tasks }
                TalkScroll(held: held) { if let d = talk.d { said(d) } else { Waiting(rows: 5, bubbles: true).padding(.bottom, 10) } }
                if let d = talk.d { foot(d, reader) }
            }.onChange(of: wanted, initial: true) { if let w = wanted { store.route.query["message"] = nil; Task { await find(w, reader) } } }
        }
    }

    // ---- Above ----
    private var head: some View {
        ThreadHead(back: back, backName: "All chats") {
            if c.has {
                let about: [String] = [Words.sources[c.source.str] ?? name, Words.home(c), c.branch.str, c.source.str == "chatgpt-export" ? Pick.readable(c.model.string) : ""].filter { !$0.isEmpty }
                HStack(spacing: 10) { HeadName(title: c.title.str, text: about.joined(separator: ", ")) { if width > 400 { Avatar(ai: face, size: 38) } }; LabelDots(ids: c.labels.list, size: 11); Bell(at: c.remind) }
            } else { Color.clear.frame(height: 1) }
        } tools: {
            if c.has {
                let pinned = c.pinned.isTrue, done = c.status.str == "done"
                if width > 460 { SumUp(chat: c, messages: talk.messages) }
                if !side.two { SideButton(side: side) }
                Button { handing = true } label: { Image(systemName: "arrow.right.to.line") }.buttonStyle(.round).help("Hand to another AI or a group").accessibilityLabel("Hand to another AI or a group")
                if let n = changed.data?["count"].int, n > 0 { ChangesButton(id: id, ai: ai, files: n) }
                Button { store.call("chat/mark", ["id": id, "pinned": !pinned]) } label: { Image(systemName: pinned ? "pin.fill" : "pin") }.buttonStyle(Round(on: pinned)).help(pinned ? "Unpin chat" : "Pin chat").accessibilityLabel(pinned ? "Unpin chat" : "Pin chat").accessibilityAddTraits(pinned ? .isSelected : [])
                if width > 620 { Button { mark(!done) } label: { Label(done ? "Not done" : "Mark as done", systemImage: "checkmark").labelStyle(Tight()) }.buttonStyle(.pill).fixedSize().padding(.leading, 4) }
                else { Button { mark(!done) } label: { Image(systemName: "checkmark") }.buttonStyle(Round(on: done)).help(done ? "Not done" : "Mark as done").accessibilityLabel(done ? "Not done" : "Mark as done") }
                More(chat: c, last: talk.messages.last { $0.role.str == "assistant" }?.text.string, side: side)
            }
            if side.two { SideButton(side: side) }
        }
    }
    private var tasks: some View {
        let done = c.tasks.done.double ?? 0, total = max(1, c.tasks.total.double ?? 1)
        return HStack(spacing: 12) { Bar(ai: ai, left: done / total * 100); Text("\(Int(done)) of \(c.tasks.total.int) steps done").font(.system(size: 12.5)).monospacedDigit().quiet().fixedSize() }.padding(.horizontal, 20).padding(.vertical, 10).overlay(alignment: .bottom) { Divider() }
    }

    // ---- The talk ----
    private func said(_ d: JSON) -> some View {
        let items = talk.items(), lines = rows(d, items), mine = talk.mine, early = talk.steps.filter { $0.after.int == 0 }, aloud = voice(items)
        return VStack(alignment: .leading, spacing: 0) {
            if talk.more == true { Button("Show earlier messages") { older() }.buttonStyle(.wordy).disabled(held).padding(.vertical, 14).frame(maxWidth: .infinity) }
            else if d.cloud.cut.isTrue { cut }
            if d.cloud.has, !d.cloud.here.isTrue, items.isEmpty { Fetching(c: c, cloud: d.cloud) }
            if !early.isEmpty { Did(steps: early) }
            ForEach(parts(lines)) { p in Stretch { ForEach(p.rows) { r in draw(r, d) } } }
            if working, mine == nil { Speech(ai: face, first: items.last?.role == "user") { Typing(ai: face, activity: talk.latest) }.transition(.said(false)) }
            if mine == nil, !working, let n = stopped(d) { Again(kind: "chat", id: id, note: n) { handing = true } }
            Color.clear.frame(height: 1).id("end")
        }
        .animation(still ? nil : .spring(duration: 0.45, bounce: 0.22), value: lines.last?.id).onChange(of: aloud) { old, new in if old != nil, let new, !new.isEmpty { Store.shared.speak(new) } }
    }
    private struct Part: Identifiable { let id: Int; var rows: [Row] }
    private func parts(_ rows: [Row]) -> [Part] {
        let marks = talk.marks; var out: [Part] = [], at = 0
        for r in rows {
            if let s = r.item.seq { while at + 1 < marks.count, marks[at + 1] <= s { at += 1 } }
            let id = at < marks.count ? marks[at] : 0
            if out.last?.id == id { out[out.count - 1].rows.append(r) } else { out.append(Part(id: id, rows: [r])) }
        }
        return out
    }
    private var cut: some View {
        var t = AttributedString("This chat is long. What came before Claude’s last summary is only at "), link = AttributedString("claude.ai")
        link.link = URL(string: c.url.str); t += link; t += AttributedString(".")
        return Text(t).font(.system(size: 12.5)).quiet().multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.top, 10)
    }
    /// What the engine says about a limit. A chat that stopped in its own tool can go on from here as well.
    private func stopped(_ d: JSON) -> JSON? {
        if d.again.has { return d.again }
        guard d.stopped.has else { return nil }
        var o = d.stopped.fields; o["providers"] = .array([d.stopped.provider]); o["offer"] = .bool(true); return .object(o)
    }

    private func rows(_ d: JSON, _ items: [Turns.Item]) -> [Row] {
        let mine = talk.mine, again = d.again.turn, voices = d.from.voices.list, did = Dictionary(grouping: talk.steps) { $0.after.int }
        // Where this chat took over from another one.
        let seam: Int? = d.from.has ? talk.messages.last(where: { $0.seq.int <= d.from.seq.int })?.seq.int : nil
        // Under your newest message stands whether the AI has seen it. If it couldn't, the reason stands there instead.
        let yours = items.lastIndex { $0.role == "user" }, after: [Turns.Item] = yours.map { Array(items[($0 + 1)...]) } ?? []
        let begun: Bool = mine?.read.isTrue ?? (working || after.contains { $0.turn.read.isTrue }), got: Bool = begun || after.contains { $0.role == "assistant" }
        let lost: Bool = !got && after.contains { $0.turn.state.str == "failed" && $0.turn["id"] != again }
        // The note at the end says it all about the turn that waits for its limit.
        let shown = items.filter { $0.turn.isNull || $0.turn["id"] != again }
        func who(_ i: Turns.Item) -> String { i.role.isEmpty ? "assistant" : i.role }
        var out: [Row] = [], at = Date.distantPast
        for (n, item) in shown.enumerated() {
            let prev: Turns.Item? = n > 0 ? shown[n - 1] : nil, next: Turns.Item? = n + 1 < shown.count ? shown[n + 1] : nil
            let taken = seam != nil && prev?.seq == seam && item.role == "assistant", first = prev.map(who) != who(item) || taken
            guard item.turn.isNull else { out.append(Row(item: item, by: face, first: first, last: true)); continue }
            let time: Date? = item.ts.flatMap { $0.timeIntervalSince(at) > 30 * 60 ? $0 : nil }
            if let t = item.ts { at = t }
            let follow: String? = next.map(who) ?? (working && mine == nil ? "assistant" : nil), joins = seam != nil && item.seq == seam
            // A chat that was handed on keeps the faces of those who wrote in it before.
            let by: String = item.seq.flatMap { s in voices.first { s <= $0.upTo.int }?.provider.string } ?? face
            var row = Row(item: item, by: by, first: first || time != nil, last: follow != item.role || joins)
            row.time = time; row.joins = joins; row.steps = item.seq.flatMap { did[$0] } ?? []
            if let yours, !lost, items[yours].id == item.id { row.read = got }
            out.append(row)
        }
        return out
    }
    @ViewBuilder private func draw(_ r: Row, _ d: JSON) -> some View {
        let t = r.item.turn
        if t.isNull {
            if let time = r.time { Stamp(text: Words.stamp(time)) }
            if r.item.role == "user" { Speech(you: true, first: r.first) { Handled(text: r.item.text, message: r.item.row) { Yours(text: r.item.text, tail: r.last) } }.transition(.said(true)) }
            else { Speech(ai: r.by, first: r.first, face: r.last, wide: ChatView.wide(r.item.text)) { Handled(text: r.item.text, ai: r.by, message: r.item.row) { Bubble(tail: r.last) { Markdown(text: r.item.text) } }; Opinions(list: r.item.row.opinions.list, open: side.open) }.transition(.said(false)) }
            if let read = r.read { Receipt(read: read) }
            if r.joins { joint(d) }
            if !r.steps.isEmpty { Did(steps: r.steps) }
        }
        else if t.state.str != "working" { Ended(id: id, ai: ai, item: r.item, first: r.first, same: d.same.isTrue, busy: talk.mine != nil, side: side) }
        else if t.ask.has { Asks(ai: ai, first: r.first, ask: t.ask) { yes in store.call("chat/answer", ["id": id, "ask": t.ask["id"].any, "yes": yes]) }.id("\(r.id)-\(t.ask.id)").transition(.said(false)) }
        else { Speech(ai: face, first: r.first) { Typing(ai: face, activity: t.activity.has ? t.activity.str : talk.latest) }.transition(.said(false)) }
    }
    /// A table takes all the room there is.
    private static func wide(_ text: String) -> Bool { Markdown.parsed(text).contains { b in if case .table = b { return true }; return false } }
    /// “Continued here”, between what came from another chat and what's new.
    private func joint(_ d: JSON) -> some View {
        let last = d.from.voices.list.last?.provider.str, other = last != nil && last != ai
        return HStack(spacing: 8) { Text(other ? "\(name) goes on from here" : "Continued here").fontWeight(.semibold); if !d.from.gone.isTrue { Button("See the original") { side.open(.chat(d.from["id"].str)) }.buttonStyle(.wordy) } }.font(.system(size: 12.5)).quiet().padding(.top, 18).padding(.bottom, 2).frame(maxWidth: .infinity)
    }

    // ---- For VoiceOver ----
    /// What's worth saying aloud once it's there: a question, a finished answer, or why there's none.
    private func voice(_ items: [Turns.Item]) -> String? {
        guard NSWorkspace.shared.isVoiceOverEnabled else { return nil }
        if let t = talk.mine { return t.ask.has ? Asks.title(ai, t.ask) : "" }
        guard let i = items.last else { return "" }
        if i.turn.state.str == "failed" { return "\(Ended.title(ai, i)) \(i.turn.error.str)" }
        return i.role == "assistant" ? Mark.plain(i.text) : ""
    }

    // ---- Below ----
    private func foot(_ d: JSON, _ reader: ScrollViewProxy) -> some View {
        let mine = talk.mine, source = c.source.str, narrow = width <= 620
        return VStack(spacing: 0) {
            if let n = note(d) {
                HStack(spacing: 5) { Text(n.text).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true); if let to = n.next { Button("Open it") { side.open(.chat(to)) }.buttonStyle(.wordy).fixedSize() } }.font(.system(size: 12.5)).quiet().frame(maxWidth: 640).padding(.horizontal, 22).padding(.top, 10)
            }
            Composer(placeholder: d.same.isTrue || source == "app" ? "Message \(name)" : "Continue with \(name)", draft: "chat-\(id)", label: "Message \(name)", skills: skills, files: source != "claude-cloud" && !source.hasPrefix("duet-"), running: mine != nil, stopLabel: "Stop \(name)",
                     hold: mine == nil ? nil : "\(name) is still answering. Send this when it’s done, or press Stop.", autofocus: side.fresh, onStop: { store.call("chat/stop", ["id": id]) }, onSend: { text, files in try await say(text, files, reader) }) {
                if d.model.has { ModelMenu(who: [Who(ai: ai, picked: picked ?? d.model.picked, noted: d.model.noted)], running: mine != nil || working) { _, choice in pick(choice) } }
            }
            .padding(.horizontal, narrow ? 12 : 18).padding(.top, 10).padding(.bottom, 6)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 14) { rights(d); project; Spacer(minLength: 0); ways(d) }
                VStack(alignment: .leading, spacing: 4) { Wrap(gap: 14) { rights(d); project }; Wrap(gap: 14) { ways(d) } }.frame(maxWidth: .infinity, alignment: .leading)
            }
            .font(.system(size: 12.5)).quiet().frame(minHeight: 24).padding(.leading, narrow ? 20 : 26).padding(.trailing, narrow ? 16 : 24).padding(.bottom, 12)
        }
    }
    /// What it may do in the folder of this chat.
    @ViewBuilder private func rights(_ d: JSON) -> some View {
        if d.same.isTrue, c.cwd.has {
            let may = wish["may"] ?? d.may.str
            Pop("What \(name) may do in this chat", may, Words.may.map { (id: $0.0, name: $0.1) }, small: true) { choose("chat/may", "may", $0) }
            if may == "run", let how = ChatView.how[ai] { Text(how) } else if may == "all" { Text("Anywhere on this computer.") }
        }
    }
    /// A chat from a website can be in one of the projects there. Exports often don't say which, so you can.
    @ViewBuilder private var project: some View {
        let web = sites
        if !web.isEmpty {
            let own = web.first(where: { $0.key == c.projectKey })?.id ?? "", options: [(id: String, name: String)] = [(id: "", name: "None")] + web.map { (id: $0.id, name: ChatView.title($0)) }
            HStack(spacing: 6) { Text("Project").accessibilityHidden(true); Pop("Project", wish["project"] ?? own, options, small: true) { choose("chat/mark", "project", $0) } }
        }
    }
    private var sites: [JSON] {
        let source = c.source.str; guard source.hasSuffix("-export") || source.hasSuffix("-live") else { return [] }
        return store.s.projects.list.filter { $0.web.str == ai }.sorted { $0.name.str.localizedCompare($1.name.str) == .orderedAscending }
    }
    private static func title(_ p: JSON) -> String { p.unnamed.isTrue && p.hint.has ? "\(p.name.str) (\(p.hint.str))" : p.name.str }
    @ViewBuilder private func ways(_ d: JSON) -> some View {
        if c.resume.has { Button("Copy command for Terminal") { copy(d) }.buttonStyle(.wordy).fixedSize() }
        if d.ear.has, !d.ear.on.isTrue { Button("Write in the real chat") { linking = true }.buttonStyle(.wordy).fixedSize().help("Connects this chat, so your messages and ChatGPT’s answers are in the same chat here and at chatgpt.com") }
        if c.url.has { Out("Open website", c.url.str).fixedSize() }
    }
    /// What you should know before you write. One thing at a time, the most important first.
    private func note(_ d: JSON) -> (text: String, next: String?)? {
        let who = Words.name(face), source = c.source.str, tool = Words.sources[source] ?? name
        if d.cloud.gone.isTrue { return ("This chat is archived at claude.ai. Your message starts a new chat in this app that knows everything above.", nil) }
        if d.elsewhere.str == "busy" { return ("\(who) is working in this chat in another window. You can write here once it’s done there.", nil) }
        if d.elsewhere.str == "open" { return (source == "codex" ? "This chat is open in Codex. Close it there before you write here." : "This chat is also open in another \(tool) window. That window won’t show what you write here.", nil) }
        if d.archived.isTrue { return ("This chat is in \(tool)’s archive. Your message brings it back.", nil) }
        if d.ear.on.isTrue { return ("Connected. What you write here goes into the real chat at chatgpt.com, and ChatGPT answers there and here.", nil) }
        if source == "app" { if d.from.clipped.isTrue { return ("This chat is long, so \(who) reads only its newest part.", nil) }; return nil }
        if d.same.isTrue { return nil }
        if let next = d.next.string { return ("You went on with this chat here in the app.", next) }
        let rest = source.hasSuffix("-live") ? "\(who) sent only a short version of its replies, so it starts from that." : "The original stays as it is."
        return ("Your message starts a new chat in this app that knows everything above. \(rest)", nil)
    }

    // ---- What you do ----
    private func copy(_ d: JSON) {
        let into = c.cwd.has ? "cd \"\(c.cwd.str)\" && " : "", place = d.cloud.has && c.repo.has ? ", in the folder of \(c.repo.str)" : ""
        store.copy(into + c.resume.str, "Command copied. Paste it into Terminal\(place).")
    }
    private func say(_ text: String, _ files: [String], _ reader: ScrollViewProxy) async throws {
        reader.scrollTo("end", anchor: .bottom)
        let r = try await API.call("chat/say", ["id": id, "text": text, "files": files])
        guard r["id"].str == id else { side.open(.chat(r["id"].str)); return }
        await talk.reload(); try? await Task.sleep(for: .milliseconds(30)); reader.scrollTo("end", anchor: .bottom)
    }
    /// held stays on until the older messages have their place, so what you're reading doesn't move.
    private func older() { held = true; Task { await store.attempt { try await talk.older(id) }; try? await Task.sleep(for: .milliseconds(150)); held = false } }
    /// A link to one message in this chat.
    private var wanted: String? { talk.d != nil && store.route.section == .chats && store.route.id == id ? store.route.query["message"] : nil }
    private func find(_ m: String, _ reader: ScrollViewProxy) async {
        held = true; defer { held = false }
        for _ in 0..<80 where talk.more == true && !talk.messages.contains(where: { $0.mid.str == m }) { guard (try? await talk.older(id)) != nil else { break } }
        guard let at = talk.messages.first(where: { $0.mid.str == m })?.seq.int else { store.toast("This message isn’t in the chat any more."); return }
        try? await Task.sleep(for: .milliseconds(80)); held = false
        await Pointed.shared.show(m, talk.marks.last { $0 <= at }, reader)
    }
    private func mark(_ done: Bool) {
        Task {
            guard await store.attempt({ try await API.call("chat/mark", ["id": id, "done": done]) }) else { return }
            store.toast(done ? "Marked as done." : "Moved back to your chats.", action: "Undo") { store.call("chat/mark", ["id": id, "done": !done]) }
        }
    }
    private func pick(_ choice: [String: String]) {
        picked = .object(choice.mapValues { JSON.string($0) })
        Task { var body: [String: Any] = choice; body["id"] = id; if await store.attempt({ [body] in try await API.call("chat/pick", body) }) { await talk.reload() }; picked = nil }
    }
    private func choose(_ path: String, _ key: String, _ value: String) {
        wish[key] = value
        Task { if await store.attempt({ try await API.call(path, ["id": id, key: value]) }) { await talk.reload() }; wish[key] = nil }
    }
}

/// “Claude wants to run a command”, and your answer.
private struct Asks: View {
    let ai: String, first: Bool, ask: JSON; let answer: (Bool) -> Void
    @State private var height: CGFloat = 18
    static func title(_ ai: String, _ ask: JSON) -> String { "\(Words.name(ai)) wants to \(["run": "run a command", "change": "change a file", "read": "read a file"][ask.verb.str] ?? "use a tool")" }
    var body: some View {
        Speech(ai: ai, first: first) {
            VStack(alignment: .leading, spacing: 8) {
                Text(Asks.title(ai, ask)).fontWeight(.semibold)
                ScrollView { Text(ask.what.str).font(.system(size: 12.5, design: .monospaced)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 11).padding(.vertical, 8).onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 } }
                    .scrollBounceBehavior(.basedOnSize).frame(height: min(160, height)).background(Look.fill, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                if ask.why.has { Text(ask.why.str).font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true) }
                HStack(spacing: 8) { Button("Allow") { answer(true) }.buttonStyle(.primary); Button("Don’t allow") { answer(false) }.buttonStyle(.pill) }.padding(.top, 3)
            }
            .font(.system(size: 14)).padding(.horizontal, 15).padding(.top, 13).padding(.bottom, 12).plate(19).padding(.vertical, 4).accessibilityElement(children: .contain).accessibilityLabel("\(Words.name(ai)) needs your OK")
        }
    }
}

/// Your message didn't get an answer, or you stopped it.
private struct Ended: View {
    let id: String, ai: String, item: Turns.Item, first: Bool, same: Bool, busy: Bool, side: Side
    @Environment(Store.self) private var store
    static func title(_ ai: String, _ item: Turns.Item) -> String { "\(Words.name(ai)) couldn’t \(item.begun ? "finish" : "answer")." }
    var body: some View {
        let turn = item.turn
        Speech(ai: ai, first: first, face: first) {
            if turn.state.str == "failed" { TalkError(title: Ended.title(ai, item), text: turn.error.str) { ways }.padding(.top, 4) }
            else { Aside { Wrap(gap: 12) { Text(turn.error.has ? turn.error.str : "Stopped."); ways } }.buttonStyle(.wordy) }
        }
    }
    @ViewBuilder private var ways: some View {
        if !busy { if item.turn.gone.isTrue { Button("Go on in a new chat") { anew() } } else { Button(item.begun && same ? "Go on" : "Send again") { store.call("chat/retry", ["id": id, "turn": item.turn["id"].any]) } } }
        Button(item.sent ? "Hide" : "Remove message") { store.call("chat/drop", ["id": id, "turn": item.turn["id"].any]) }
    }
    private func anew() {
        Task { await store.attempt {
            let r = try await API.call("chat/say", ["id": id, "text": item.turn.text.str, "fresh": true])
            try await API.call("chat/drop", ["id": id, "turn": item.turn["id"].any]); side.open(.chat(r["id"].str))
        } }
    }
}

/// A chat from the cloud whose messages aren't here yet.
private struct Fetching: View {
    let c: JSON, cloud: JSON
    var body: some View {
        if cloud.error.has {
            let trust = cloud.trust.isTrue
            Empty(icon: "cloud", title: trust ? "Sign in once to open this chat" : cloud.elsewhere.isTrue ? "This chat only opens in Claude" : "The messages couldn’t be fetched", text: trust ? "Claude can use your computer in this chat, so it only opens on computers you trust." : cloud.error.str) {
                VStack(spacing: 16) {
                    if trust { steps }
                    HStack(spacing: 8) { Button("Try again") { Store.shared.call("cloud/fetch", ["id": c["id"].str]) }.buttonStyle(.pill); Button("Open website") { Out.open(c.url.str) }.buttonStyle(.pill).accessibilityAddTraits(.isLink) }
                }
            }
        } else { Waiting(rows: 5, bubbles: true).padding(.bottom, 10).accessibilityElement(children: .ignore).accessibilityLabel("Fetching the messages from claude.ai") }
    }
    private var steps: some View {
        VStack(alignment: .leading, spacing: 10) {
            step(1) { Text("Run this in Terminal:"); Command("claude /login") }
            step(2) { Text("Choose your Claude account and sign in.") }
            step(3) { Text("Come back here within 10 minutes. The messages show up by themselves.").fixedSize(horizontal: false, vertical: true) }
            if cloud.says.has { Text("Claude Code says: “\(cloud.says.str)”").quiet().textSelection(.enabled).fixedSize(horizontal: false, vertical: true).padding(.top, 2) }
        }.frame(maxWidth: 420, alignment: .leading)
    }
    private func step<V: View>(_ n: Int, @ViewBuilder _ content: () -> V) -> some View { HStack(alignment: .firstTextBaseline, spacing: 8) { Text("\(n).").monospacedDigit().quiet(); VStack(alignment: .leading, spacing: 6) { content() } } }
}

/// How a chat at chatgpt.com starts to take what you write here: one sentence, sent once in that chat.
private struct Listen: View {
    let id: String, ear: JSON
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var on = false
    var body: some View {
        Paper(title: on ? "This chat is connected" : "Write in the real chat") {
            VStack(alignment: .leading, spacing: 18) {
                if on {
                    Label("From now on, what you write here goes into this chat at chatgpt.com. ChatGPT answers there, and its answer shows up here.", systemImage: "checkmark.circle.fill").symbolRenderingMode(.multicolor)
                } else if ear.old.isTrue {
                    Text("Your private mailbox in ChatGPT was made before it could do this. Bring it up to date once in Settings, Sync. Then come back here.")
                } else {
                    Text("Then your messages and ChatGPT’s answers are in the same chat, here and at chatgpt.com. ChatGPT has to agree to it once in that chat.").quiet()
                    step(1, "Copy this sentence") { VStack(alignment: .leading, spacing: 8) { Text(ear.say.str).font(.system(size: 12.5)).quiet().lineLimit(3).textSelection(.enabled); Button("Copy sentence") { store.copy(ear.say.str, "Copied. Send it in the chat at chatgpt.com.") }.buttonStyle(.smallPill) } }
                    step(2, "Send it in the same chat at chatgpt.com") { Out("Open ChatGPT", "https://chatgpt.com/") }
                    step(3, "Wait until ChatGPT says it’s listening") { HStack(spacing: 8) { ProgressView().controlSize(.small); Text("This window changes by itself.").quiet() } }
                    Text("OpenAI allows 30 messages an hour this way, and an answer can take a few minutes. ChatGPT renews the connection by itself.").font(.system(size: 12.5)).quiet()
                }
            }.fixedSize(horizontal: false, vertical: true)
        } foot: {
            if on { Button("Done") { dismiss() }.buttonStyle(.primary).keyboardShortcut(.defaultAction) }
            else { Button("Close") { dismiss() }.buttonStyle(.pill).keyboardShortcut(.cancelAction); if ear.old.isTrue { Button("Open Settings") { dismiss(); store.go(.settings, "sync") }.buttonStyle(.primary).keyboardShortcut(.defaultAction) } }
        }
        .onChange(of: ear.on.isTrue, initial: true) { _, now in withAnimation(.smooth) { on = now } }
    }
    private func step<V: View>(_ n: Int, _ title: String, @ViewBuilder _ more: () -> V) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Text("\(n)").font(.system(size: 12.5, weight: .semibold)).frame(width: 24, height: 24).background(Look.fill, in: Circle())
            VStack(alignment: .leading, spacing: 6) { Text(title).fontWeight(.semibold); more() }
        }
    }
}
