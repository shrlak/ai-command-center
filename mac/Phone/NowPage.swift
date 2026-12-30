// The first page: what's working, what waits for you, and how much is left.
import SwiftUI

struct NowPage: View {
    @Environment(Store.self) private var store
    @State private var waiting = Feed()
    private var live: Feed { store.live }

    var body: some View {
        @Bindable var go = store.go
        NavigationStack(path: $go.now) {
            Group {
                if let d = live.data { list(d) } else if let e = live.error, store.reach != .looking { Failed(text: e) { store.tryAgain() } } else { Loading() }
            }
            .navigationTitle("Now")
            .reachable()
            .toolbar { ToolbarItem(placement: .primaryAction) { Button { store.go.asking = true } label: { Image(systemName: "square.and.pencil") }.accessibilityLabel("New question") } }
            .navigationDestination(for: Route.self) { Target(route: $0) }
        }
        .task { await waiting.follow("chats", ["status": "waiting", "limit": "12"], on: ["chats"], pause: 1) }
    }

    private func list(_ d: JSON) -> some View {
        List {
            Section("Working now") {
                if d.sessions.list.isEmpty { Text("Nothing is working right now.").foregroundStyle(.secondary) }
                ForEach(d.sessions.list) { s in NavigationLink(value: s.kind.str == "group" ? Route.group(s["id"].str) : Route.chat(s["id"].str)) { Working(s: s) } }
            }
            let rows = waiting.data?.chats.list ?? []
            if !rows.isEmpty {
                Section {
                    ForEach(rows) { c in NavigationLink(value: Route.chat(c["id"].str)) { ChatRow(c: c) }.modifier(MarkDone(c: c)) }
                } header: { Text("Waiting for you") } footer: {
                    let more = (waiting.data?.counts.waiting.int ?? 0) - rows.count
                    if more > 0 { Text("And \(more) more in Chats.") }
                }
            }
            if let q = store.queue.data { QueueSection(q: q) }
            limits(d.limits)
        }
        .refreshable {
            await live.load("live")
            await waiting.load("chats", ["status": "waiting", "limit": "12"])
            await store.queue.load("queue")
        }
    }
    @ViewBuilder private func limits(_ all: JSON) -> some View {
        let known = Words.order.filter { all[$0].now.has }
        Section("What’s left") {
            if known.isEmpty { Text("Your Mac doesn’t know any limits yet.").foregroundStyle(.secondary) }
            ForEach(known, id: \.self) { ai in NavigationLink(value: Route.usage(ai)) { LimitRow(ai: ai, l: all[ai]) } }
        }
    }
}

/// Something that's going on: who, what, and the step it's at.
private struct Working: View {
    let s: JSON
    var body: some View {
        let ais = s.providers.list.map(\.str), t = s.tasks
        let all: Double = t.total.double ?? 0, done: Double = min(t.done.double ?? 0, all)
        HStack(spacing: 12) {
            Faces(ais: ais, size: 40)
            VStack(alignment: .leading, spacing: 3) {
                Text(s.title.string ?? "New chat").font(.headline).lineLimit(1)
                HStack(spacing: 6) { Busy(); Text(Words.doing(s)).lineLimit(2) }.font(.subheadline).foregroundStyle(.secondary)
                if all > 0 { ProgressView(value: done, total: all) { Text("\(Int(done)) of \(Int(all)) steps").font(.caption).foregroundStyle(.secondary) } }
            }
        }
        .padding(.vertical, 2).accessibilityElement(children: .combine)
    }
}
private struct LimitRow: View {
    let ai: String, l: JSON
    var body: some View {
        let now = l.now
        HStack(spacing: 14) {
            Ring(ai: ai, left: now.left.double)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) { Avatar(ai: ai, size: 20); Text(Words.name(ai)).font(.headline) }
                Text(line(now)).font(.subheadline).foregroundStyle(.secondary)
                if l.long.has, l.long.label != now.label { Text(line(l.long, number: true)).font(.subheadline).foregroundStyle(.secondary) }
                if let end = Words.ending(l), let pace = Words.pace(end) { Text(pace).font(.subheadline) }
            }
        }
        .accessibilityElement(children: .ignore).accessibilityLabel(Words.name(ai)).accessibilityValue(spoken)
    }
    private func line(_ w: JSON, number: Bool = false) -> String {
        let title = Words.windowTitle(w.label.str), left = number ? ", \(w.left.int)% left" : ""
        guard let t = w.resetsAt.date, t > .now else { return title + left }
        return "\(title)\(left), resets \(Words.when(t))"
    }
    private var spoken: String {
        var out = "\(l.now.left.int)% left, \(line(l.now))"
        if l.long.has, l.long.label != l.now.label { out += ". \(line(l.long, number: true))" }
        return out
    }
}

/// What waits its turn on the Mac. Only shown if the Mac has a queue.
private struct QueueSection: View {
    @Environment(Store.self) private var store
    let q: JSON
    private var state: String {
        let at = q.at.date.map(Words.atTime)
        switch q.state.str {
        case "paused": return "Paused"
        case "early": return at.map { "Starts \($0)" } ?? "Starts later"
        case "working": return "Working on it"
        case "limit" where q.busy.isTrue: return at.map { "No connection, tries again \($0)" } ?? "No connection"
        case "limit": return at.map { "Waiting for a limit, goes on \($0)" } ?? "Waiting for a limit"
        case "done": return "All done"
        default: return "Nothing in the queue"
        }
    }
    var body: some View {
        let items = q.items.list, open = items.filter { !["done", "failed", "stopped"].contains($0.state.str) }, over = items.filter { ["done", "failed", "stopped"].contains($0.state.str) }
        Section("Queue") {
            if open.isEmpty && over.isEmpty { Text("Nothing in the queue. Put a question there, and your Mac works through it while you do something else.").foregroundStyle(.secondary) }
            else {
                LabeledContent("State", value: state)
                ForEach(Array((open + over).prefix(6))) { i in item(i) }
                if q.plan.paused.isTrue || !open.isEmpty { Button(q.plan.paused.isTrue ? "Continue the queue" : "Pause the queue") { store.act("queue/plan", ["paused": !q.plan.paused.isTrue]) } }
            }
        }
    }
    @ViewBuilder private func item(_ i: JSON) -> some View {
        let room = i.room.string
        if let room { NavigationLink(value: Route.group(room)) { row(i) } } else { row(i) }
    }
    private func row(_ i: JSON) -> some View {
        let words = ["waiting": "Waiting", "running": "Working", "limit": "Waits for a limit", "done": "Done", "failed": "Didn’t work", "stopped": "Stopped"]
        return VStack(alignment: .leading, spacing: 2) {
            Text(i.title.string ?? i.text.str).lineLimit(2)
            Text(i.error.has ? i.error.str : i.state.str == "limit" && i.busy.isTrue ? "Couldn’t get through, tries again" : words[i.state.str] ?? "").font(.subheadline).foregroundStyle(.secondary).lineLimit(3)
        }.accessibilityElement(children: .combine)
    }
}
