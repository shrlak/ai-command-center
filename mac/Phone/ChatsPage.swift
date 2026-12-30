// All your chats, from every AI.
import SwiftUI

struct ChatsPage: View {
    @Environment(Store.self) private var store
    @State private var feed = Feed()
    @State private var search = ""
    @State private var status = ""
    @State private var ai = ""
    @State private var limit = 60
    /// What the list shows depends on all of these, so a change starts it over.
    private struct Ask: Equatable { let search: String, status: String, ai: String, limit: Int }
    private var ask: Ask { Ask(search: search.trimmingCharacters(in: .whitespaces), status: status, ai: ai, limit: limit) }
    private var query: [String: String] {
        var q = ["limit": String(limit)]
        if !ask.search.isEmpty { q["search"] = ask.search }
        if !status.isEmpty { q["status"] = status }
        if !ai.isEmpty { q["provider"] = ai }
        return q
    }

    var body: some View {
        @Bindable var go = store.go
        NavigationStack(path: $go.chats) {
            Group {
                if let d = feed.data { list(d) } else if let e = feed.error, store.reach != .looking { Failed(text: e) { store.tryAgain() } } else { Loading() }
            }
            .navigationTitle("Chats")
            .reachable()
            .searchable(text: $search, prompt: "Search")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { filter }
                ToolbarItem(placement: .primaryAction) { Button { store.go.asking = true } label: { Image(systemName: "square.and.pencil") }.accessibilityLabel("New question") }
            }
            .navigationDestination(for: Route.self) { Target(route: $0) }
        }
        .task(id: ask) {
            // While you type, it waits for a moment.
            if !search.isEmpty { try? await Task.sleep(for: .milliseconds(250)); if Task.isCancelled { return } }
            await feed.follow("chats", query, on: ["chats"], pause: 1)
        }
    }

    private var filter: some View {
        Menu {
            Picker("Show", selection: $status) { Text("All chats").tag(""); Text("Waiting for you").tag("waiting"); Text("Working").tag("working") }
            Picker("AI", selection: $ai) { Text("All AIs").tag(""); ForEach(Words.order, id: \.self) { Text(Words.name($0)).tag($0) } }
        } label: { Image(systemName: narrowed ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle") }
        .accessibilityLabel("Filter").accessibilityValue(narrowed ? said : "All chats")
    }
    private var narrowed: Bool { !status.isEmpty || !ai.isEmpty }
    private var said: String { [["waiting": "Waiting for you", "working": "Working"][status], ai.isEmpty ? nil : Words.name(ai)].compactMap(\.self).joined(separator: ", ") }

    private func list(_ d: JSON) -> some View {
        List {
            if narrowed { HStack { Text(said).foregroundStyle(.secondary); Spacer(); Button("Show all") { status = ""; ai = "" }.buttonStyle(.borderless) }.listRowSeparator(.hidden, edges: .top) }
            ForEach(d.chats.list) { c in
                NavigationLink(value: Route.chat(c["id"].str)) { ChatRow(c: c) }.modifier(MarkDone(c: c))
            }
            if d.chats.list.count >= limit, limit < 200 { Button("Show more") { limit = min(200, limit + 70) }.frame(maxWidth: .infinity, minHeight: 44) }
        }
        .listStyle(.plain)
        .overlay { if d.chats.list.isEmpty { empty } }
        .refreshable { await feed.load("chats", query) }
    }
    @ViewBuilder private var empty: some View {
        if !ask.search.isEmpty { ContentUnavailableView.search(text: ask.search) }
        else if status == "waiting" { ContentUnavailableView("Nothing waits for you", systemImage: "checkmark.circle", description: Text("When an AI is done and it’s your turn, the chat shows up here.")) }
        else if status == "working" { ContentUnavailableView("Nothing is working", systemImage: "moon.zzz", description: Text("Chats in which an AI is at work show up here.")) }
        else { ContentUnavailableView("No chats yet", systemImage: "bubble.left", description: Text("Chats from the AIs on your Mac show up here.")) }
    }
}

struct ChatRow: View {
    let c: JSON
    private var line: String {
        if c.again.has { return Pause.line(c.again) }
        let t = Piece.plain(String(c.lastText.str.prefix(400)))
        return c.lastRole.str == "user" && !t.isEmpty ? "You: \(t)" : t
    }
    var body: some View {
        let busy = c.status.str == "working", new = c.unread.isTrue
        HStack(alignment: .top, spacing: 12) {
            Avatar(ai: Words.face(c), size: 44)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(c.title.string ?? "New chat").font(.headline).lineLimit(1)
                    Spacer(minLength: 0)
                    Text(Words.ago(c.updatedAt.date)).font(.subheadline).foregroundStyle(.secondary).fixedSize()
                }
                HStack(alignment: .top, spacing: 8) {
                    if busy { HStack(spacing: 6) { Busy(); Text("Working") } } else { Text(line.isEmpty ? " " : line).lineLimit(2) }
                    Spacer(minLength: 0)
                    if new { Circle().fill(Look.blue).frame(width: 10, height: 10).padding(.top, 5) }
                }.font(.subheadline).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(c.title.string ?? "New chat"), \(Words.name(Words.face(c)))")
        .accessibilityValue([busy ? "Working" : nil, new ? "New" : nil, busy ? nil : line, Words.since(c.updatedAt.date)].compactMap(\.self).joined(separator: ", "))
    }
}
/// Swipe a chat to the left to put it away, or to bring it back.
struct MarkDone: ViewModifier {
    @Environment(Store.self) private var store
    let c: JSON
    func body(content: Content) -> some View {
        let done = c.status.str == "done"
        content.swipeActions(edge: .trailing) {
            if c.status.str != "working" {
                Button { store.act("chat/mark", ["id": c["id"].str, "done": !done]) } label: { Label(done ? "Not done" : "Done", systemImage: done ? "arrow.uturn.backward" : "checkmark") }.tint(done ? .gray : .green)
            }
        }
    }
}
