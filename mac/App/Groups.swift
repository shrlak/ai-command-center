// Group chats: the list of them, one talk with its stages, answers side by side, and what a group is made of.
import SwiftUI

/// What several screens say about a group.
enum Rooms {
    static func ais(_ r: JSON) -> [String] { r.seats.list.map(\.provider.str) }
    static func names(_ r: JSON) -> String { Words.list(ais(r).map(Words.name)) }
    /// For lists: that it waits for a limit, or what was said last.
    static func line(_ r: JSON) -> String {
        if r.again.has, r.status.str != "running" { return Pause.line(r.again) }
        guard r.last.has else { return r.stage.str }
        let who = r.last.author.str; return "\(Words.name(who)): \(Mark.plain(r.last.text.str))"
    }
    /// Duet only talks, so the final answer and the changes in a folder are for the others, if there are any.
    static func able(_ ais: [String]) -> [String] { let all = ais.filter { $0 != "duet" }; return all.isEmpty ? ais : all }
    static func role(_ seat: JSON?, _ roles: JSON) -> String { guard let seat else { return "" }; return seat.role.str == "custom" ? (seat.roleName.has ? seat.roleName.str : "Own role") : roles[seat.role.str].name.str }
    static func repo(_ r: JSON) -> String? { r.places.list.first { $0.kind.str == "repo" }?.name.string }
    /// The places where files can be changed.
    static func work(_ r: JSON) -> [JSON] { r.places.list.filter { $0.kind.str != "cloudflare" } }
    /// “ in sensor-logger”, or “ in 3 places”. Nothing if there's no place to change.
    static func place(_ r: JSON) -> String? { let w = work(r); return w.isEmpty ? nil : w.count == 1 ? " in \(w[0].name.str)" : " in \(w.count) places" }
    /// You stopped a discussion before anyone wrote the final answer.
    static func unfinished(_ r: JSON) -> Bool {
        let all = r.messages.list, from = all.lastIndex { $0.author.str == "you" }.map { $0 + 1 } ?? 0, after = all[from...]
        guard r.seats.list.count > 1, after.contains(where: { ["opening", "discussion", "pass"].contains($0.stage.str) }) else { return false }
        return !after.contains { $0.stage.str == "final" } && all.contains { $0.author.str != "you" && $0.text.has && $0.status.str == "done" }
    }

    private static let stages = ["opening": "First thoughts", "discussion": "Discussion", "final": "Final answer", "apply": "Changes"]
    fileprivate static func key(_ m: JSON) -> String { "m" + (m.key.string ?? String(m["id"].int)) }
    /// Turns the messages into what is drawn: time stamps, runs by one speaker, and a check mark on the message before for “nothing to add”.
    fileprivate static func lay(_ messages: [JSON]) -> [Beat] {
        var out: [Beat] = [], stage: String?, before = 0.0
        for m in messages {
            let who = m.author.str, own = m.stage.string, at = m.at.double ?? 0
            if own == "pass", let i = out.lastIndex(where: { !$0.stamp && $0.m.author.str != "you" }) { out[i].taps.append(who); continue }
            let next: String? = who == "you" ? nil : own == "reply" ? stage : own, new = next != nil && next != stage
            if new || at - before > 20 * 60_000 { out.append(Beat(id: "s" + key(m), stamp: true, label: new ? stages[next ?? ""] ?? "" : "", at: m.at.date)) }
            stage = next; before = at
            let joined = out.last.map { !$0.stamp && $0.m.author.str == who } ?? false
            if joined { out[out.count - 1].last = false }
            out.append(Beat(id: key(m), m: m, first: !joined))
        }
        return out
    }
}
/// One thing in the talk: a message, or the quiet line above a new stage or after a longer pause.
private struct Beat: Identifiable, Equatable { let id: String; var m = JSON.null, stamp = false, label = "", at: Date?, first = true, last = true, taps: [String] = [] }
private extension JSON { func put(_ patch: [String: JSON]) -> JSON { .object(fields.merging(patch) { $1 }) } }

// ---- The list ----
struct GroupsPage: View {
    @Environment(Store.self) private var store
    @State private var rooms = Feed("rooms", "room", "room-message")
    @State private var planned = Feed("schedule")
    @State private var wanted: Wanted?
    /// The page of your tasks you had open last.
    @Kept("tasksPage") private var tasksPage = "queue"
    var body: some View { Sides(.groups) { s in list(s) }.task { await rooms.follow("rooms") }.task { await planned.follow("schedule") }.sheet(item: $wanted) { WantedSheet(w: $0) }.onChange(of: store.route.id) { if let id = store.route.id, ["queue", "scheduled", "saved"].contains(id) { tasksPage = id } } }

    private func list(_ s: SidesState) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 4) {
                Text("Groups").font(.system(size: 28, weight: .semibold)).kerning(-0.6).lineLimit(1).accessibilityAddTraits(.isHeader); Spacer(minLength: 8)
                let there = ["queue", "scheduled", "saved"].contains(store.route.id ?? "")
                Button { store.go(.groups, tasksPage) } label: { Image(systemName: "checklist") }.buttonStyle(Round(on: there)).help("Tasks: queue, scheduled and saved").accessibilityLabel("Tasks").accessibilityAddTraits(there ? .isSelected : [])
                Button { store.go(.groups, "new") } label: { Image(systemName: "square.and.pencil") }.buttonStyle(Round(on: true)).help("New group").accessibilityLabel("New group")
            }.padding(.leading, 12).padding(.trailing, 8).padding(.vertical, 9)
            ScrollView { LazyVStack(alignment: .leading, spacing: 2) { waiting; rows(s) }.padding(.bottom, 20) }.scrollContentBackground(.hidden)
        }.accessibilityElement(children: .contain).accessibilityLabel("Groups")
    }
    @ViewBuilder private var waiting: some View {
        let n = (planned.data?.list ?? []).filter { $0.nextAt.has && !$0.paused.has }.count
        if n > 0 { Button { store.go(.groups, "scheduled") } label: { HStack(spacing: 11) { Image(systemName: "clock").font(.system(size: 15)).foregroundStyle(Look.ink2); Text(Words.plural(n, "scheduled task")).fontWeight(.semibold).lineLimit(1); Spacer(minLength: 4); Image(systemName: "chevron.right").font(.system(size: 10, weight: .bold)).foregroundStyle(Look.ink3) }.padding(.horizontal, 12).padding(.vertical, 9) }.buttonStyle(RowStyle()) }
    }
    @ViewBuilder private func rows(_ s: SidesState) -> some View {
        if let d = rooms.data {
            if d.list.isEmpty { Text("Your group chats show up here.").quiet().padding(12) }
            ForEach(d.list) { r in let to = Route.group(r["id"].str); GroupRow(r: r, chosen: s.isCurrent(to), beside: s.isBeside(to)) { s.open(to) }.modifier(Dragged(on: s.wide, hash: to.hash, title: r.title.str, chat: r, room: true) { wanted = Wanted(page: $0, chat: r, room: true) }) }.animation(.spring(duration: 0.45), value: d.list.map(\.id))
        } else if let e = rooms.error { Failed(error: e, retry: rooms.load).padding(.horizontal, 12) } else { Waiting(rows: 4).padding(12) }
    }
}
private struct GroupRow: View {
    let r: JSON, chosen: Bool, beside: Bool; let open: () -> Void
    var body: some View {
        let ais = Rooms.ais(r), who = r.last.author.str
        Button(action: open) {
            HStack(spacing: 11) {
                GroupAvatar(ais: ais, size: 44)
                VStack(alignment: .leading, spacing: 2) { HStack(alignment: .firstTextBaseline, spacing: 8) { Text(r.title.str).fontWeight(.semibold).lineLimit(1).foregroundStyle(chosen ? .white : Look.ink); LabelDots(ids: r.labels.list); Spacer(minLength: 0); Bell(at: r.remind, on: chosen); Clock(at: r.updatedAt.date, color: chosen ? .white : Look.ink3) }; text(ais) }
            }.padding(.horizontal, 12).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(Sided(current: chosen, beside: beside))
        .lit(r.updatedAt.double ?? 0, chosen ? .clear : who.isEmpty || who == "you" ? Look.blue : Look.ai(who)).accessibilityAddTraits(chosen ? .isSelected : [])
    }
    @ViewBuilder private func text(_ ais: [String]) -> some View {
        if r.status.str == "running" { HStack(spacing: 7) { Dots(ais: ais); Text(r.stage.string ?? "Starting").lineLimit(1) }.font(.system(size: 12.5)).foregroundStyle(chosen ? .white : Look.ink2) }
        else if !chosen, !beside, let draft = Drafts.shared.line("group-\(r["id"].str)") { DraftLine(text: draft).font(.system(size: 12.5)).foregroundStyle(Look.ink2).lineLimit(2).multilineTextAlignment(.leading) }
        else { let line = Rooms.line(r); Text(line.isEmpty ? "No messages" : line).font(.system(size: 12.5)).foregroundStyle(chosen ? .white : Look.ink2).lineLimit(2).multilineTextAlignment(.leading) }
    }
}

// ---- One group, as it happens ----
/// A group with every word as it's written, and the message you just sent before the engine has it.
@Observable final class RoomFeed {
    var room: JSON?
    var error: String?
    /// Goes up with each message you send, so the talk moves to its end.
    private(set) var sent = 0
    @ObservationIgnored private let id: String
    @ObservationIgnored private var asked = 0
    @ObservationIgnored private var sending: Set<String> = []
    /// A message you sent keeps the key it had on its way, so it stays where it is instead of being drawn again.
    @ObservationIgnored private var keys: [Int: String] = [:]
    init(_ id: String) { self.id = id }

    /// For a view's task: it follows the group until the view goes away.
    func follow() async {
        let ear = Bus.shared.listen { [weak self] e in self?.hear(e) }
        defer { Bus.shared.leave(ear) }
        await load()
        while !Task.isCancelled { try? await Task.sleep(for: .seconds(600)) }
    }
    func load() async {
        asked += 1; let mine = asked
        do { let d = try await API.call(API.path("room", ["id": id])); if mine == asked { take(d); error = nil } }
        catch is CancellationError {} catch let e as URLError where e.code == .cancelled {}
        catch { if mine == asked { self.error = error.localizedDescription } }
    }
    func say(_ body: [String: Any]) async throws {
        let files = body["files"] as? [String] ?? [], text = body["text"] as? String ?? "", key = "p" + UUID().uuidString
        let full = files.isEmpty ? text : text + "\n\nAttached files:\n" + files.map { "- " + $0 }.joined(separator: "\n")
        let m: [String: JSON] = ["id": .string(key), "key": .string(key), "pending": .bool(true), "author": .string("you"), "kind": .string("message"), "files": .bool(!files.isEmpty), "text": .string(full), "status": .string("done"), "at": .number((Date.now.timeIntervalSince1970 * 1000).rounded())]
        if let room { show(room.messages.list + [.object(m)]) }
        sending.insert(key); sent += 1
        do { try await API.call("room/say", body.merging(["id": id]) { $1 }); sending.remove(key) }
        catch { sending.remove(key); if let room { show(room.messages.list.filter { !($0.pending.isTrue && $0.key.str == key) }) }; throw error }
    }
    /// Another model for one of them. The page shows your choice at once, without waiting for the engine.
    func choose(_ ai: String, _ choice: [String: String]) {
        guard let room else { return }
        let seats = room.seats.list.map { $0.provider.str == ai ? $0.with(choice) : $0 }; self.room = room.put(["seats": .array(seats)])
        Task { if !(await Store.shared.attempt { try await API.call("room/update", ["id": id, "seats": seats.map(\.any)]) }) { await load() } }
    }

    private func show(_ messages: [JSON]) { if let room { self.room = room.put(["messages": .array(messages)]) } }
    private func hear(_ e: JSON) {
        let type = e.type.str
        if type == "refresh" { Task { await load() }; return }
        guard e["id"].str == id else { return }
        if type == "room" { Task { await load() } } else if type == "room-message" { arrive(e.message) } else if type == "room-delta" { grow(e) }
    }
    /// More words, or the next step, of a message that's being written.
    private func grow(_ e: JSON) {
        var all = room?.messages.list ?? []
        guard let i = all.firstIndex(where: { $0["id"] == e.messageId && $0.status.str == "writing" }) else { return }
        var news: [String: JSON] = ["text": e.text, "activity": e.activity]; if e.steps.has { news["steps"] = e.steps }
        all[i] = all[i].put(news); show(all)
    }
    private func arrive(_ m: JSON) {
        var all = room?.messages.list ?? []
        if let i = all.firstIndex(where: { $0["id"] == m["id"] }) { all[i] = keyed(m) }
        else { if let p = all.firstIndex(where: { RoomFeed.same($0, m) }) { keys[m["id"].int] = all[p].key.str; all.remove(at: p) }; all.append(keyed(m)) }
        show(all)
    }
    private func take(_ d: JSON) {
        let old = room?.messages.list ?? [], known = Set(old.map { $0["id"] })
        var way = old.filter { $0.pending.isTrue }, all: [JSON] = []
        for m in d.messages.list {
            if !known.contains(m["id"]), let p = way.firstIndex(where: { RoomFeed.same($0, m) }) { keys[m["id"].int] = way[p].key.str; way.remove(at: p) }
            all.append(keyed(m))
        }
        room = d.put(["messages": .array(all + way.filter { sending.contains($0.key.str) })])
    }
    private func keyed(_ m: JSON) -> JSON { keys[m["id"].int].map { m.put(["key": .string($0)]) } ?? m }
    /// Is this the message that was on its way? The engine may have changed where its files are.
    private static func same(_ mine: JSON, _ m: JSON) -> Bool { mine.pending.isTrue && m.author.str == "you" && (mine.files.isTrue || mine.text == m.text) }
}

struct GroupView: View {
    let id: String, side: Side
    @Environment(Store.self) private var store
    @Environment(\.room) private var window
    @State private var feed: RoomFeed
    @State private var extras = Feed("extras", "settings")
    @State private var width: CGFloat = 0
    @State private var info = false
    @State private var applying = false
    @State private var choosing = false
    init(id: String, side: Side) { self.id = id; self.side = side; _feed = State(initialValue: RoomFeed(id)) }

    private var wide: Bool { width > 828 }
    private var skills: Bool { store.settings.extras.isTrue && store.settings.may.str == "all" }
    /// Only where the list isn't next to it: in a narrow window, or when two of them need the room of the list.
    private var back: (() -> Void)? {
        let left = store.route.section == .groups && store.route.id == id
        guard window <= 830 || ((side.two || side.picking) && left && window <= 1079) else { return nil }
        return { store.go(Route(.groups)) }
    }
    private func toggle() { withAnimation(.spring(duration: 0.42, bounce: 0.1)) { info.toggle() } }
    private func close() { withAnimation(.spring(duration: 0.35)) { info = false } }

    var body: some View {
        HStack(spacing: 0) {
            VStack(spacing: 0) { content }.frame(maxWidth: .infinity, maxHeight: .infinity).modifier(TakesFiles())
            if info, wide, let room = feed.room { HStack(spacing: 0) { Divider(); details(room, sheet: false) }.frame(width: 310).transition(.move(edge: .trailing).combined(with: .opacity)) }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .sheet(isPresented: Binding { info && !wide && feed.room != nil } set: { if !$0, !wide { info = false } }) { if let room = feed.room { details(room, sheet: true).frame(width: 400, height: 600) } }
        .sheet(isPresented: $applying) { if let room = feed.room { RoomApply(room: room, free: store.settings.may.str == "all") } }
        .sheet(isPresented: $choosing) { PlacesSheet(places: feed.room?.places.list ?? []) { p in try await API.call("room/update", ["id": id, "places": p.map(\.any)]) } }
        .environment(\.spot, Spot(id: id, room: true, title: feed.room?.title.str ?? "", repo: feed.room.flatMap(Rooms.repo), side: side))
        .task { await feed.follow() }.task(id: skills) { await extras.follow(skills ? "extras" : nil) }
    }
    @ViewBuilder private var content: some View {
        if let room = feed.room {
            let running = room.status.str == "running", compare = room.mode.str == "compare"
            head(room, running, compare)
            talk(room, running, compare)
            RoomFoot(feed: feed, room: room.put(["messages": .null]), extras: skills ? extras.data : nil, unfinished: !running && !room.again.has && !compare && Rooms.unfinished(room), fresh: side.fresh)
        } else if let e = feed.error {
            Empty(icon: "exclamationmark.triangle", title: "This group can’t be shown", text: e) { Button("Try again") { Task { await feed.load() } }.buttonStyle(.pill); if side.two { Button(side.closing, action: side.close).buttonStyle(.pill) } }
        } else {
            ThreadHead(back: back, backName: "All groups") { Color.clear.frame(height: 1) } tools: { if side.two { SideButton(side: side) } }
            Waiting(rows: 5, bubbles: true).padding(18).frame(maxWidth: 780, maxHeight: .infinity, alignment: .bottom)
        }
    }
    private func head(_ room: JSON, _ running: Bool, _ compare: Bool) -> some View {
        let names = Rooms.names(room)
        let text: String = running ? room.stage.string ?? "Starting" : room.again.has ? Pause.line(room.again) : compare ? "Side by side: \(names)" : names
        return ThreadHead(back: back, backName: "All groups") {
            Button(action: toggle) { HStack(spacing: 10) { HeadName(title: room.title.str, text: text) { GroupAvatar(ais: Rooms.ais(room), size: 40) }; LabelDots(ids: room.labels.list, size: 11); Bell(at: room.remind) }.contentShape(Rectangle()) }.buttonStyle(.plain).accessibilityHint("Group details")
        } tools: {
            SumUp(room: room)
            if !side.two { SideButton(side: side) }
            Button(action: toggle) { Image(systemName: "info.circle") }.buttonStyle(Round(on: info)).help("Group details").accessibilityLabel("Group details").accessibilityValue(info ? "Open" : "Closed")
            More(chat: room.put(["messages": .null]), room: true, last: room.messages.list.last { $0.author.str != "you" && $0.status.str == "done" && $0.text.has }?.text.str, side: side)
            if side.two { SideButton(side: side) }
        }
    }
    private func talk(_ room: JSON, _ running: Bool, _ compare: Bool) -> some View {
        let all = room.messages.list, facts = Facts(id: id, title: room.title.str, repo: Rooms.repo(room), place: Rooms.place(room), running: running, again: room.again)
        return ScrollViewReader { scroll in
            TalkScroll(width: compare ? 1320 : 780) {
                if compare { RoomRounds(messages: all, ais: Rooms.ais(room), facts: facts, width: min(1320, width - (info && wide ? 310 : 0)) - 36, side: side) }
                else { RoomTalk(messages: all, seats: room.seats.list, roles: store.s.roles, facts: facts) { applying = true } }
                if !room.problems.list.isEmpty { RoomTrouble(problems: room.problems.list) { choosing = true } }
                if !running, room.again.has { Again(kind: "room", id: id, note: room.again) }
                Color.clear.frame(height: 1).id("end")
            }.onChange(of: feed.sent) { withAnimation(.smooth(duration: 0.35)) { scroll.scrollTo("end", anchor: .bottom) } }
                .onChange(of: wanted, initial: true) { if let w = wanted { store.route.query["message"] = nil; let at = compare ? nil : Rooms.lay(all).firstIndex { !$0.stamp && $0.m.id == w }; Task { await Pointed.shared.show(w, at.map { $0 / 20 * 20 }, scroll) } } }
        }
    }
    /// A link to one message in this group.
    private var wanted: String? { store.route.section == .groups && store.route.id == id ? store.route.query["message"] : nil }
    private func details(_ room: JSON, sheet: Bool) -> some View { RoomDetails(room: room.put(["messages": .null]), count: room.messages.list.count, side: side, sheet: sheet, onClose: close) }
}

// ---- The talk ----
/// What a message needs to know about its group. place: where the final answer can be put to work.
private struct Facts: Equatable { let id: String, title: String, repo: String?, place: String?, running: Bool, again: JSON }

private struct RoomTalk: View {
    let messages: [JSON], seats: [JSON], roles: JSON, facts: Facts; let onApply: () -> Void
    var body: some View {
        let beats = Rooms.lay(messages), mine = beats.last(where: { $0.m.author.str == "you" }), at = mine?.m.at.double ?? 0
        let read = messages.contains { $0.author.str != "you" && ($0.at.double ?? 0) >= at }
        let newest: JSON? = seats.count == 1 ? messages.last(where: { $0.author.str != "you" && $0.status.str == "done" && $0.text.has })?["id"] : nil
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(stride(from: 0, to: beats.count, by: 20)), id: \.self) { n in Stretch { ForEach(beats[n..<min(n + 20, beats.count)]) { b in
                if b.stamp { Stamp(bold: b.label, text: b.at.map { b.label.isEmpty ? Words.stamp($0) : Words.clock($0) } ?? "") }
                else {
                    let who = b.m.author.str
                    RoomSpeech(b: b, role: Rooms.role(seats.first { $0.provider.str == who }, roles), facts: facts, keep: newest == b.m["id"], onApply: b.m.kind.str == "final" ? onApply : nil).transition(.said(who == "you"))
                    if b.id == mine?.id { Receipt(read: read) }
                }
            } } }
        }.animation(.spring(duration: 0.5, bounce: 0.25), value: beats.map(\.id)).onChange(of: aloud) { old, new in if let old, let new, old.id != new.id { Store.shared.speak(new.words) } }
    }
    private struct Said: Equatable { let id: String, words: String }
    /// The last message that's complete, for a screen reader: "Claude: …"
    private var aloud: Said? { messages.last { $0.author.str != "you" && $0.status.str == "done" && $0.text.has }.map { Said(id: $0["id"].str, words: "\(Words.name($0.author.str)): \(Mark.plain($0.text.str))") } }
}
private struct RoomSpeech: View {
    let b: Beat, role: String, facts: Facts, keep: Bool; let onApply: (() -> Void)?
    private var typing: Bool { b.m.status.str == "writing" && !b.m.text.has }
    /// Final answers, tables and formulas get all the room there is.
    private var wide: Bool { let t = b.m.text.str, signs: [String] = ["|--", "| --", "|:-", "| :-", "$$", "\\["]; return b.m.kind.str == "final" || signs.contains { (s: String) -> Bool in t.contains(s) } }
    var body: some View {
        let ai = b.m.author.str
        if ai == "you" { Speech(you: true, first: b.first) { Handled(text: b.m.text.str, message: b.m) { Yours(text: b.m.text.str, tail: b.last) } } }
        else {
            let said = typing || b.m.text.has, after = RoomAfter(m: b.m, facts: facts, taps: b.taps, keep: keep, onApply: onApply)
            VStack(alignment: .leading, spacing: 0) {
                Speech(ai: ai, first: b.first, face: b.last, wide: wide) {
                    if b.first { (Text(Words.name(ai)).fontWeight(.semibold) + Text(role.isEmpty ? "" : " " + role).foregroundStyle(Look.ink2)).font(.system(size: 12.5)).padding(.leading, 14) }
                    if said { Handled(text: b.m.text.str, ai: ai, message: b.m, shift: b.taps.isEmpty ? 0 : 3 + 19 * CGFloat(b.taps.count)) { bubble(ai) }; Opinions(list: b.m.opinions.list, open: { Store.shared.go($0) }) } else { after }
                }
                if said { after.frame(maxWidth: wide ? .infinity : 560, alignment: .leading).padding(.leading, 38) }
            }
        }
    }
    /// The dots turn into the message. Whoever has nothing to add leaves a check mark on the message it read last.
    private func bubble(_ ai: String) -> some View {
        Group { if typing { Typing(ai: ai, activity: b.m.activity.string).transition(.opacity) } else { Bubble(tail: b.last) { Markdown(text: b.m.text.str, size: 14.5) }.transition(.scale(scale: 0.9, anchor: .bottomLeading).combined(with: .opacity)) } }
            .animation(.spring(duration: 0.46, bounce: 0.1), value: typing)
            .overlay(alignment: .topTrailing) { checks.offset(x: 10 + 19 * CGFloat(max(0, b.taps.count - 1)), y: -14) }
    }
    private var checks: some View {
        HStack(spacing: -8) { ForEach(b.taps, id: \.self) { a in
            Image(systemName: "checkmark").font(.system(size: 12, weight: .bold)).foregroundStyle(.white).frame(width: 27, height: 27).background(Look.ai(a), in: Circle()).background { Circle().fill(Look.pane).padding(-2.5) }.transition(.scale(scale: 0.1).combined(with: .opacity))
        } }.animation(.spring(duration: 0.6, bounce: 0.4), value: b.taps).accessibilityHidden(true)
    }
}
/// All that stands below a message: notes, steps, what went wrong and how to go on, changed files, and what you can do with the answer. plain: in a column, where there's no bubble.
private struct RoomAfter: View {
    let m: JSON, facts: Facts; var taps: [String] = [], keep = false, plain = false, onApply: (() -> Void)?
    private var status: String { m.status.str }
    private var limit: Bool { status == "failed" && m.detail.limit.has && !m.detail.busy.has }
    /// What's waiting for a limit is asked again together, from the note at the end.
    private var covered: Bool { facts.again.has && m.detail.limit.has && (m["id"].double ?? 0) > (facts.again.from.double ?? 0) }
    private var changed: [JSON] { let before = m.detail.before.list; return m.detail.after.list.filter { a in !before.contains { $0.file == a.file && $0.state == a.state } } }
    private func again(_ title: String) -> some View { Button(title) { Store.shared.call("room/retry", ["id": facts.id, "messageId": m["id"].any]) }.buttonStyle(.wordy) }
    private func note(_ text: String) -> some View { Aside { Text(text).fixedSize(horizontal: false, vertical: true) }.padding(.leading, plain ? -14 : 0) }

    var body: some View {
        let files = changed
        VStack(alignment: .leading, spacing: 4) {
            if m.detail.note.has { note(m.detail.note.str) }
            if !taps.isEmpty { note("\(Words.list(taps.map(Words.name))) \(taps.count == 1 ? "has" : "have") nothing to add") }
            if status == "writing", m.activity.has, plain || m.text.has { note(m.activity.str).contentTransition(.opacity) }
            if m.steps.list.count > (status == "writing" ? 1 : 0) { Did(steps: m.steps.list, indent: plain ? 0 : 14) }
            trouble
            if !files.isEmpty { list(files) }
            if m.kind.str == "final" || keep, status == "done", m.text.has { kept(files) }
        }
    }
    @ViewBuilder private var trouble: some View {
        if limit { Aside { Text("No answer, the limit was used up."); if !facts.running, !covered { again("Ask again") } }.padding(.leading, plain ? -14 : 0) }
        else if status == "failed" { TalkError(title: "\(Words.name(m.author.str)) couldn’t answer.", text: m.error.str) { if !facts.running, !covered { again("Try again") } }.padding(.top, 2) }
        else if status == "stopped" { Aside { Text("Stopped."); if !facts.running { again("Ask again") } }.padding(.leading, plain ? -14 : 0) }
    }
    private func list(_ files: [JSON]) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("\(Words.plural(files.count, "file")) changed").fontWeight(.semibold)
            ForEach(Array(files.prefix(8)), id: \.file.str) { Text($0.file.str).font(.system(size: 12, design: .monospaced)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }
            if files.count > 8 { Text("and \(files.count - 8) more").font(.system(size: 12)).quiet() }
        }.font(.system(size: 13)).padding(.horizontal, 15).padding(.vertical, 11).background(Look.fill, in: RoundedRectangle(cornerRadius: 16, style: .continuous)).padding(.top, 2)
    }
    private func kept(_ files: [JSON]) -> some View {
        // Whoever may do everything has already done the work. Without Git nobody can tell what changed, so its word counts.
        let did = m.detail.free.has && (!files.isEmpty || !m.detail.after.has)
        return Keep(text: m.text.str, title: facts.title, repo: facts.repo) {
            if let onApply, let place = facts.place, !facts.running, !did { Button(action: onApply) { Label("Make these changes\(place)", systemImage: "folder").labelStyle(Tight()) }.buttonStyle(.pill) }
        }.padding(.bottom, 4)
    }
}
/// What the group couldn't open, right where it matters.
private struct RoomTrouble: View {
    let problems: [JSON]; let onChoose: () -> Void
    private func text(_ p: JSON) -> String { " " + (p.old.has ? "couldn’t be brought up to date, so they see it as it was." : "couldn’t be opened, so they go on without it.") + " " + p.error.str }
    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: "exclamationmark.triangle").font(.system(size: 17)).foregroundStyle(Look.amber).padding(.top, 1)
            VStack(alignment: .leading, spacing: 5) { ForEach(problems) { p in (Text(p.name.str).fontWeight(.semibold) + Text(text(p)).foregroundStyle(Look.ink2)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) } }.frame(maxWidth: .infinity, alignment: .leading)
            Button("Choose again", action: onChoose).buttonStyle(.pill)
        }.font(.system(size: 13.5)).padding(.horizontal, 14).padding(.vertical, 12).background(Look.fill, in: RoundedRectangle(cornerRadius: 20, style: .continuous)).padding(.top, 18).padding(.bottom, 4)
    }
}

// ---- Side by side ----
private struct Lap: Identifiable { let id: String; var you: JSON?, answers: [JSON] = [] }
/// Under each of your messages, one column for each AI.
private struct RoomRounds: View {
    let messages: [JSON], ais: [String], facts: Facts, width: CGFloat, side: Side
    private var laps: [Lap] {
        var out: [Lap] = []
        for m in messages { if m.author.str == "you" { out.append(Lap(id: Rooms.key(m), you: m)) } else if out.isEmpty { out.append(Lap(id: Rooms.key(m), answers: [m])) } else { out[out.count - 1].answers.append(m) } }
        return out
    }
    var body: some View {
        let all = laps, last = all.last(where: { $0.answers.count > 1 })?.id
        VStack(alignment: .leading, spacing: 26) {
            ForEach(all) { l in Stretch {
                VStack(alignment: .leading, spacing: 12) {
                    if let y = l.you { VStack(spacing: 0) { Stamp(text: y.at.date.map(Words.stamp) ?? ""); Speech(you: true) { Yours(text: y.text.str) } }.transition(.said(true)) }
                    columns(ais.compactMap { a in l.answers.last(where: { $0.author.str == a }) }, last: l.id == last)
                }
            } }
        }.padding(.bottom, 12).animation(.spring(duration: 0.5, bounce: 0.2), value: all.map(\.id))
    }
    /// As many next to each other as there's room for, none narrower than 250 points.
    private func columns(_ answers: [JSON], last: Bool) -> some View {
        let per = max(1, min(ais.count, Int((width + 14) / 264)))
        return Grid(alignment: .topLeading, horizontalSpacing: 14, verticalSpacing: 14) {
            ForEach(Array(stride(from: 0, to: answers.count, by: per)), id: \.self) { from in
                GridRow { ForEach(Array(answers[from..<min(from + per, answers.count)]), id: \.author.str) { column($0, last: last) } }
            }
        }
    }
    private func column(_ m: JSON, last: Bool) -> some View {
        let ai = m.author.str, name = Words.name(ai), done = m.status.str == "done"
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 9) { Avatar(ai: ai, size: 28).accessibilityHidden(true); Text(name).fontWeight(.semibold).lineLimit(1); Spacer(minLength: 4); if done, m.text.has { Keep(text: m.text.str, title: facts.title, repo: facts.repo, small: true).fixedSize() } }.frame(minHeight: 28)
            if m.text.has { Markdown(text: m.text.str, size: 14.5) } else if m.status.str == "writing" { Dots(ai: ai).padding(.vertical, 8).accessibilityElement().accessibilityLabel("\(name) is writing") }
            RoomAfter(m: m, facts: facts, plain: true)
            if last, !facts.running, done { Button("Go on with \(name)") { goOn(ai) }.buttonStyle(.pill) }
        }.padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 16).frame(maxWidth: .infinity, alignment: .topLeading).plate(22).accessibilityElement(children: .contain).accessibilityLabel(name)
    }
    private func goOn(_ ai: String) { Task { await Store.shared.attempt { let r = try await API.call("room/keep", ["id": facts.id, "provider": ai]); side.open(.group(r["id"].str)) } } }
}

// ---- Below the talk ----
/// Where they are with the final answer, and the message box. It gets the group without its messages, so it rests while they write.
private struct RoomFoot: View {
    let feed: RoomFeed, room: JSON, extras: JSON?, unfinished: Bool, fresh: Bool
    var body: some View {
        let id = room["id"].str, ais = Rooms.ais(room), running = room.status.str == "running", finishing = room.finishing.isTrue, talking = room.talking.isTrue
        VStack(spacing: 0) {
            if talking || finishing || unfinished {
                HStack(spacing: 14) {
                    Text(finishing ? "\(Words.name(room.lead.str)) writes the final answer next." : talking ? "They talk for as long as there’s something to add." : "Stopped before the final answer.").quiet().contentTransition(.opacity).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
                    if !finishing { Button("Get the final answer") { Store.shared.call("room/finish", ["id": id]) }.buttonStyle(.pill) }
                }.frame(minHeight: 32).padding(.horizontal, 20).padding(.top, 9).transition(.move(edge: .bottom).combined(with: .opacity))
            }
            Composer(placeholder: placeholder(ais, running), draft: "group-\(id)", ais: ais, skills: Skills.of(extras, ais), running: running, autofocus: fresh, onStop: { Store.shared.call("room/stop", ["id": id]) }, onSend: { text, files in try await feed.say(["text": text, "files": files]) }) {
                ModelMenu(who: Who.seats(room.seats.list.filter { $0.provider.str != "duet" }), running: running) { ai, choice in feed.choose(ai, choice) }
            }.padding(.horizontal, 18).padding(.top, 10).padding(.bottom, 14)
        }.animation(.spring(duration: 0.4), value: talking || finishing || unfinished)
    }
    private func placeholder(_ ais: [String], _ running: Bool) -> String { ais.count == 1 ? "Message \(Words.name(ais[0]))" : room.mode.str == "compare" ? "Ask all of them" : running ? "Add something while they talk" : "Message the group" }
}

// ---- What a group is made of ----
/// Picks one of the members. More than four names don't fit side by side.
struct OneOf: View {
    let label: String, ais: [String], value: String; var faces = false, fill = false; let pick: (String) -> Void
    var body: some View {
        if ais.count > 4 { Pop(label, value, ais.map { (id: $0, name: Words.name($0)) }, pick: pick) }
        else { Segments(label, value, ais.map { Choice($0, Words.name($0), ai: faces ? $0 : nil) }, fill: fill, pick: pick) }
    }
}
private struct RoomApply: View {
    let room: JSON, free: Bool
    @Environment(\.dismiss) private var dismiss
    @State private var who: String
    @State private var busy = false
    init(room: JSON, free: Bool) { self.room = room; self.free = free; _who = State(initialValue: room.lead.str) }
    private var words: Text {
        let work = Rooms.work(room), can: String = free ? "It can also run commands, and it doesn’t ask first." : who == "chatgpt" ? "It can also run commands there, without internet." : "It can’t run commands."
        let place = work.count == 1 ? Text(work[0].path.has ? work[0].path.str : work[0].name.str).font(.system(size: 12.5, design: .monospaced)) : Text(Words.list(work.map(\.name.str)))
        return Text("\(Words.name(who)) edits files in ") + place + Text(", following the final answer. \(can) You see the list of changed files afterwards.")
    }
    var body: some View {
        Paper(title: "Who makes the changes?") {
            words.fixedSize(horizontal: false, vertical: true)
            OneOf(label: "AI that edits the files", ais: Rooms.able(Rooms.ais(room)), value: who, faces: true) { who = $0 }
        } foot: { Buttons(action: "Change files", busy: busy) { busy = true; let ok = await Store.shared.attempt { try await API.call("room/apply", ["id": room["id"].str, "provider": who]) }; busy = false; if ok { dismiss() } } }
    }
}
/// Next to the talk, or as a sheet where there's no room for it. Everything is saved as you change it.
private struct RoomDetails: View {
    let room: JSON, count: Int, side: Side, sheet: Bool; let onClose: () -> Void
    @State private var choosing = false
    @State private var question: Question?
    /// An AI you just removed. What was still being written about it must not bring it back.
    @State private var gone: Set<String> = []
    private var id: String { room["id"].str }
    private func save(_ patch: [String: Any]) { Store.shared.call("room/update", patch.merging(["id": id]) { $1 }) }
    private func heading(_ t: String) -> some View { Text(t).font(.system(size: 13, weight: .semibold)).padding(.top, 10).accessibilityAddTraits(.isHeader) }

    var body: some View {
        VStack(spacing: 0) {
            HStack { Text("Details").font(.system(size: 18, weight: .semibold)).accessibilityAddTraits(.isHeader); Spacer(); Button(action: onClose) { Image(systemName: "xmark") }.buttonStyle(Round(size: 28)).keyboardShortcut(.cancelAction).help("Close details").accessibilityLabel("Close details") }.padding(.leading, 18).padding(.trailing, 14).padding(.vertical, 14)
            ScrollView { VStack(alignment: .leading, spacing: 12) {
                Named("Name") { Saved("", room.title.str) { t in if !t.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { save(["title": t]) } } }
                members
                places
                chats
                Button("Delete group") { ask() }.buttonStyle(.danger).padding(.top, 14)
            }.frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 18).padding(.bottom, 24) }
        }
        .font(.system(size: 13.5)).foregroundStyle(Look.ink).tint(Look.blue).background { if sheet { Look.pane } }.accessibilityElement(children: .contain).accessibilityLabel("Group details")
        .sheet(isPresented: $choosing) { PlacesSheet(places: room.places.list) { p in try await API.call("room/update", ["id": id, "places": p.map(\.any)]) } }.asks($question)
    }
    @ViewBuilder private var members: some View {
        let seats = room.seats.list, ais = Rooms.ais(room), able = Rooms.able(ais)
        heading("Members")
        ForEach(seats, id: \.provider.str) { s in
            let ai = s.provider.str
            SeatEditor(seat: Seat(s), onChange: { (n: Seat) in if !gone.contains(ai) { save(["seats": seats.map { (x: JSON) -> Any in x.provider.str == ai ? n.body as Any : x.any }]) } }, onRemove: seats.count > 1 ? { remove(ai, seats) } : nil)
        }
        Wrap(gap: 8) { Join(seats: ais) { a in gone.remove(a); let all: [Any] = seats.map(\.any) + [Seat.blank(a).body as Any]; save(["seats": all]) } }
        if able.count > 1 { heading("Final answer by"); OneOf(label: "Final answer by", ais: able, value: room.lead.str, fill: true) { save(["lead": $0]) } }
    }
    private func remove(_ ai: String, _ seats: [JSON]) {
        gone.insert(ai); let rest: [Any] = seats.filter { $0.provider.str != ai }.map(\.any), group = id
        Task { if !(await Store.shared.attempt { try await API.call("room/update", ["id": group, "seats": rest]) }) { gone.remove(ai) } }
    }
    @ViewBuilder private var places: some View {
        let all = room.places.list
        heading("What they can open")
        if all.isEmpty { Text("Nothing yet. They go by the conversation alone.").quiet().fixedSize(horizontal: false, vertical: true) }
        else { VStack(spacing: 2) { ForEach(all, id: \.self) { p in place(p, all) } } }
        Button(all.isEmpty ? "Choose folders and more" : "Change selection") { choosing = true }.buttonStyle(.pill)
    }
    private func place(_ p: JSON, _ all: [JSON]) -> some View {
        let key = Places.key(p), bad = room.problems.list.first { $0.key.str == key }
        return HStack(spacing: 11) {
            PlaceIcon(p)
            VStack(alignment: .leading, spacing: 1) {
                Text(p.name.str).fontWeight(.medium).lineLimit(1).truncationMode(.middle)
                if let bad { ErrorText(bad.error.str) } else { Text(p.path.has ? p.path.str : Places.words(p)).font(.system(size: 12.5)).quiet().lineLimit(1).truncationMode(.middle).help(p.path.str) }
            }.frame(maxWidth: .infinity, alignment: .leading)
            Button { save(["places": all.filter { $0 != p }.map(\.any)]) } label: { Image(systemName: "xmark") }.buttonStyle(Round(size: 26)).help("Remove \(p.name.str)").accessibilityLabel("Remove \(p.name.str)")
        }.frame(minHeight: 42)
    }
    @ViewBuilder private var chats: some View {
        if !room.context.list.isEmpty {
            heading("Earlier chats they can read")
            VStack(spacing: 2) { ForEach(room.context.list) { c in Line(title: c.title.str) { if sheet { onClose() }; side.open(.chat(c["id"].str)) } face: { Avatar(ai: Words.face(c), size: 28) } end: { EmptyView() } } }
        }
    }
    private func ask() {
        let id = self.id, side = self.side
        question = Question(title: "Delete this group?", text: "“\(room.title.str)” and its \(Words.plural(count, "message")) are removed from this computer. This can’t be undone.", action: "Delete group", cancel: "Keep group") {
            try await API.call("room/delete", ["id": id]); if side.two { side.close() } else { Store.shared.go(.groups) }; Store.shared.toast("Group deleted.")
        }
    }
}
