// Group chats, in which several AIs answer you and each other.
import SwiftUI

struct GroupsPage: View {
    @Environment(Store.self) private var store
    @State private var feed = Feed()

    var body: some View {
        @Bindable var go = store.go
        NavigationStack(path: $go.groups) {
            Group {
                if let d = feed.data { list(d) } else if let e = feed.error, store.reach != .looking { Failed(text: e) { store.tryAgain() } } else { Loading() }
            }
            .navigationTitle("Groups")
            .reachable()
            .toolbar { ToolbarItem(placement: .primaryAction) { Button { store.go.asking = true } label: { Image(systemName: "square.and.pencil") }.accessibilityLabel("New question") } }
            .navigationDestination(for: Route.self) { Target(route: $0) }
        }
        .task { await feed.follow("rooms", on: ["rooms", "room", "room-message"], pause: 0.8) }
    }
    private func list(_ d: JSON) -> some View {
        List { ForEach(d.list) { r in NavigationLink(value: Route.group(r["id"].str)) { GroupRow(r: r) } } }
            .listStyle(.plain)
            .overlay {
                if d.list.isEmpty {
                    ContentUnavailableView { Label("No groups yet", systemImage: "person.2") } description: { Text("Ask several AIs the same question. They read each other’s answers and agree on one.") } actions: { Button("New question") { store.go.asking = true }.prominent() }
                }
            }
            .refreshable { await feed.load("rooms") }
    }
}
private struct GroupRow: View {
    let r: JSON
    private var line: String {
        if r.again.has { return Pause.line(r.again) }
        let t = Piece.plain(String(r.last.text.str.prefix(400)))
        return t.isEmpty ? "" : "\(Words.name(r.last.author.str)): \(t)"
    }
    var body: some View {
        let ais = r.seats.list.map(\.provider.str), busy = r.status.str == "running"
        HStack(alignment: .top, spacing: 12) {
            Faces(ais: ais, size: 44)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(r.title.string ?? "New group").font(.headline).lineLimit(1)
                    Spacer(minLength: 0)
                    Text(Words.ago(r.updatedAt.date)).font(.subheadline).foregroundStyle(.secondary).fixedSize()
                }
                if busy { HStack(spacing: 6) { Busy(); Text("Working") }.font(.subheadline).foregroundStyle(.secondary) } else { Text(line.isEmpty ? " " : line).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(r.title.string ?? "New group"), \(Words.list(ais.map(Words.name)))")
        .accessibilityValue("\(busy ? "Working" : line), \(Words.since(r.updatedAt.date))")
    }
}

// ---- One group ----
/// A group with the text that's coming in right now.
@Observable final class RoomTalk {
    private(set) var d: JSON?
    private(set) var error: String?
    private(set) var missing = false
    private(set) var messages: [JSON] = []

    func follow(_ id: String) async {
        let ear = Store.shared.news(["room", "room-message", "room-delta"], all: true)
        await load(id)
        for await e in ear {
            if e.type.str == "back" { await load(id); continue }
            guard e["id"].str == id else { continue }
            switch e.type.str {
            case "room-delta": write(e)
            case "room-message": put(e.message)
            default: await load(id)
            }
        }
    }
    func load(_ id: String) async {
        do {
            let new = try await Store.shared.get("room", ["id": id])
            if Task.isCancelled { return }
            d = new; messages = new.messages.list; error = nil; missing = false
        } catch is CancellationError {} catch { self.error = error.localizedDescription; missing = Trouble.answered(error) }
    }
    private func put(_ m: JSON) {
        guard m["id"].has else { return }
        if let i = messages.firstIndex(where: { $0["id"] == m["id"] }) { messages[i] = m } else { messages.append(m) }
    }
    private func write(_ e: JSON) {
        guard let i = messages.firstIndex(where: { $0["id"] == e.messageId }), messages[i].status.str == "writing" else { return }
        var f = messages[i].fields
        for name in ["text", "activity", "steps"] where !e[name].isNull { f[name] = e[name] }
        messages[i] = .object(f)
    }
}

/// One thing in the talk: a message, or the quiet line above a new stage or after a longer pause.
private struct Beat: Identifiable { let id: String; var m = JSON.null, stamp: String?, first = true, last = true, taps: [String] = [] }

struct GroupPage: View {
    let id: String
    @Environment(Store.self) private var store
    @State private var talk = RoomTalk()
    @State private var sent = 0

    var body: some View {
        // Not a Group: with one, following and marking as read would start over once the messages are there.
        ZStack {
            if let d = talk.d { page(d) }
            else if talk.missing { ContentUnavailableView("This group can’t be shown", systemImage: "person.2", description: Text(talk.error ?? "")) }
            else if let e = talk.error, store.reach != .looking { Failed(text: e) { store.tryAgain() } }
            else { Loading() }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .reachable()
        .task { await talk.follow(id) }
    }
    private func page(_ d: JSON) -> some View {
        let ais = d.seats.list.map(\.provider.str), running = d.status.str == "running"
        return TalkScroll(sent: sent) { rows(d, ais, running) }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                Composer(ais.count == 1 ? "Message \(Words.name(ais[0]))" : "Message the group", key: "group-" + id, stop: running ? { store.act("room/stop", ["id": id]) } : nil) { try await say($0) }
            }
            .toolbar {
                ToolbarItem(placement: .principal) { Heading(ais: ais, title: d.title.string ?? "New group", line: running ? stage(d) : Words.list(ais.map(Words.name))) }
                if running, d.talking.isTrue || d.stage.str == "discussion" || d.stage.str == "opening", !d.finishing.isTrue, ais.count > 1 {
                    ToolbarItem(placement: .primaryAction) { Button("Finish now") { store.act("room/finish", ["id": id]) }.accessibilityHint("Ends the discussion and asks for the final answer") }
                }
            }
    }
    private func stage(_ d: JSON) -> String {
        if d.finishing.isTrue { return "Finishing" }
        return GroupPage.stages[d.stage.str] ?? d.stage.string ?? "Working"
    }
    private func say(_ text: String) async throws {
        try await store.post("room/say", ["id": id, "text": text])
        sent += 1
        await talk.load(id)
    }

    // ---- The talk ----
    private static let stages = ["opening": "First thoughts", "discussion": "Discussion", "final": "Final answer", "apply": "Changes"]
    /// Lines the messages up: a title where a new stage begins, runs by one speaker, and who had nothing to add goes to the message before.
    private static func lay(_ messages: [JSON]) -> [Beat] {
        var out: [Beat] = [], stage: String?, before = 0.0
        for m in messages {
            let who = m.author.str, own = m.stage.string, at = m.at.double ?? 0, key = "m\(m["id"].int)"
            if own == "pass", let i = out.lastIndex(where: { $0.stamp == nil && $0.m.author.str != "you" }) { out[i].taps.append(who); continue }
            let next: String? = who == "you" ? nil : own == "reply" ? stage : own
            let new = next != nil && next != stage
            if new || at - before > 20 * 60_000 {
                let title = new ? stages[next ?? ""] ?? "" : "", time = before == 0 || !new ? m.at.date.map(Words.stamp) ?? "" : ""
                let words = [title, time].filter { !$0.isEmpty }.joined(separator: ", ")
                if !words.isEmpty { out.append(Beat(id: "s" + key, stamp: words)) }
            }
            stage = next; before = at
            let joined = out.last.map { $0.stamp == nil && $0.m.author.str == who } ?? false
            if joined { out[out.count - 1].last = false }
            out.append(Beat(id: key, m: m, first: !joined))
        }
        return out
    }
    @ViewBuilder private func rows(_ d: JSON, _ ais: [String], _ running: Bool) -> some View {
        ForEach(GroupPage.lay(talk.messages)) { b in
            if let s = b.stamp { Stamp(text: s) } else if b.m.author.str == "you" { Yours(text: b.m.text.str, first: b.first, last: b.last) } else { RoomSpeech(room: id, b: b.m, first: b.first, last: b.last, taps: b.taps, running: running, again: d.again) }
        }
        if !d.problems.list.isEmpty { Trap(title: "Something couldn’t be opened", text: d.problems.list.map { "\($0.name.str): \($0.error.str)" }.joined(separator: "\n")) }
        if !running, d.again.has { Again(kind: "room", id: id, note: d.again) }
    }
}
/// What one AI says in a group, with what belongs below it.
private struct RoomSpeech: View {
    @Environment(Store.self) private var store
    let room: String, b: JSON, first: Bool, last: Bool, taps: [String], running: Bool, again: JSON
    var body: some View {
        let ai = b.author.str, status = b.status.str, text = b.text.str
        // What waits for a limit is asked again together, from the note at the end.
        let covered = again.has && b.detail.limit.has && b["id"].int > again.from.int, limit = b.detail.limit.has && !b.detail.busy.has
        VStack(alignment: .leading, spacing: 0) {
            if first { Text(Words.name(ai)).font(.caption).foregroundStyle(.secondary).padding(.leading, 50).padding(.top, 10).accessibilityHidden(true) }
            if !text.isEmpty { Theirs(ai: ai, text: text, first: false, last: last) }
            if status == "writing" { if text.isEmpty { Typing(ai: ai, activity: b.activity.string, first: false) } else if b.activity.has { Aside(text: b.activity.str) } }
            if b.detail.note.has { Aside(text: b.detail.note.str) }
            if !taps.isEmpty { Aside(text: "\(Words.list(taps.map(Words.name))) \(taps.count == 1 ? "has" : "have") nothing to add") }
            if b.steps.list.count > (status == "writing" ? 1 : 0) { Did(steps: b.steps.list) }
            if status == "failed", limit {
                Aside(text: "\(Words.name(ai)): no answer, the limit was used up.")
                if !running, !covered { retry("Ask again") }
            } else if status == "failed" {
                Trap(title: "\(Words.name(ai)) couldn’t answer.", text: b.error.str, button: running || covered ? nil : "Try again") { ask() }
            } else if status == "stopped" {
                Aside(text: "\(Words.name(ai)): stopped.")
                if !running { retry("Ask again") }
            }
        }
    }
    private func retry(_ title: String) -> some View { Button(title) { ask() }.font(.subheadline).padding(.leading, 50).frame(minHeight: 44) }
    private func ask() { store.act("room/retry", ["id": room, "messageId": b["id"].any]) }
}
