// What's worth keeping: answers with a star, and words you use again and again.
import SwiftUI

/// The answers you've starred, newest first. Each is a copy, so it stays even if the chat goes away.
struct StarsPage: View {
    @Environment(Store.self) private var store
    @Environment(\.room) private var room
    @State private var feed = Feed("stars", "labels")
    @State private var search = ""
    @State private var find = ""
    var body: some View {
        let back: (() -> Void)? = room <= 830 ? { store.go(.chats) } : nil, path = API.path("stars", ["search": find.isEmpty ? nil : find])
        VStack(spacing: 0) {
            ThreadHead(back: back, backName: "All chats") { Text("Starred answers").font(.system(size: 15.5, weight: .semibold)).accessibilityAddTraits(.isHeader) } tools: { SearchField(placeholder: "Search", text: $search).frame(maxWidth: 220) }
            if let d = feed.data {
                if d.list.isEmpty { Empty(icon: "star", title: find.isEmpty ? "Keep what’s worth keeping" : "Nothing found", text: find.isEmpty ? "Move the pointer over an answer, open its menu and choose “Star”. It then stands here, too." : "No starred answer contains “\(find)”.") { EmptyView() } }
                else { ScrollView { LazyVStack(spacing: 12) { ForEach(d.list, id: \.sid.str) { s in StarRow(s: s) } }.padding(20).frame(maxWidth: 780).frame(maxWidth: .infinity) } }
            } else { Group { if let e = feed.error { Failed(error: e, retry: feed.load) } else { Waiting(rows: 4) } }.padding(20).frame(maxWidth: 760, maxHeight: .infinity, alignment: .topLeading).frame(maxWidth: .infinity) }
        }
        .task(id: path) { await feed.follow(path) }
        .task(id: search) { let w = search.trimmingCharacters(in: .whitespacesAndNewlines); if !w.isEmpty { try? await Task.sleep(for: .milliseconds(180)) }; if !Task.isCancelled { find = w } }
    }
}
private struct StarRow: View {
    let s: JSON
    @Environment(Store.self) private var store
    @State private var all = false
    var body: some View {
        let text = s.text.str, long = text.count > 700
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 11) {
                Avatar(ai: s.author.string ?? s.provider.str, size: 32).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) { Text(s.title.str).fontWeight(.semibold).lineLimit(1); Text(Words.name(s.author.string ?? s.provider.str) + (s.at.date.map { ", \(Words.stamp($0))" } ?? "") + (s.gone.isTrue ? ", the chat is gone" : "")).font(.system(size: 12)).quiet() }.accessibilityElement(children: .combine)
                Spacer(minLength: 0)
                if let r = Route(s["hash"].str) { Button { store.go(r) } label: { Image(systemName: "arrow.up.right") }.buttonStyle(Round(size: 28)).help("Open the chat").accessibilityLabel("Open the chat") }
                Button { store.copy(text, "Answer copied.") } label: { Image(systemName: "doc.on.doc") }.buttonStyle(Round(size: 28)).help("Copy").accessibilityLabel("Copy")
                Button { remove() } label: { Image(systemName: "star.fill").foregroundStyle(Color(0xf0a30a)) }.buttonStyle(Round(size: 28)).help("Remove star").accessibilityLabel("Remove star")
            }
            Markdown(text: all || !long ? text : String(text.prefix(600)) + "…", size: 13.5)
            if long { Button(all ? "Show less" : "Show all") { withAnimation(.snappy) { all.toggle() } }.buttonStyle(.wordy) }
            Saved("Note", s.note.str) { t in store.call("star/note", ["sid": s.sid.has ? s.sid.any : s["id"].any, "note": t]) }
        }.padding(.horizontal, 18).padding(.vertical, 15).plate(22).accessibilityElement(children: .contain)
    }
    private func remove() { Task { await store.attempt { let r = try await API.call("star/off", ["sid": s.sid.has ? s.sid.any : s["id"].any]); store.toast("Star removed.", action: "Undo") { store.call("star/restore", ["row": r.any]) } } } }
}

// ---- Snippets ----
enum Blanks {
    /// The next blank after a place in the text, such as {topic}. At the end it starts again at the top. Braces of code and formulas, like \frac{a}{b}, aren’t blanks: the engine sees it the same way.
    static func next(_ s: String, after: Int) -> NSRange? {
        let t = s as NSString, re = try? NSRegularExpression(pattern: #"(?<![\\\p{L}\p{N}_^}$])\{[\p{L}\p{N}][\p{L}\p{N} _-]{0,39}\}"#), from = min(max(after, 0), t.length)
        return re?.firstMatch(in: s, range: NSRange(location: from, length: t.length - from))?.range ?? re?.firstMatch(in: s, range: NSRange(location: 0, length: t.length))?.range
    }
}
/// A new snippet, or changes to one you have.
struct SnippetEditor: View {
    let snippet: JSON; @State var text = ""
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var error: String?
    var body: some View {
        Paper(title: snippet.has ? "Edit snippet" : "New snippet", wide: true) {
            Text("Type “/” and its name in any message box to put it there.").quiet()
            Named("Name") { TextField("", text: $name, prompt: hint("lab-report")).field().onChange(of: name) { error = nil } }
            Named("Text") { TextEditor(text: $text).font(.system(size: 13.5)).scrollContentBackground(.hidden).frame(height: 170).field() }
            Text("Words in curly brackets, like {topic}, are blanks. You fill them in each time, and Tab takes you to the next one.").font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true)
            if let error { ErrorText(error) }
        } foot: { Buttons(action: "Save") { await save() } }
        .onAppear { if snippet.has { name = snippet.name.str; text = snippet.text.str } }
    }
    private func save() async {
        guard !name.trimmingCharacters(in: .whitespaces).isEmpty else { error = "Give the snippet a name."; return }
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { error = "Write the text first."; return }
        var b: [String: Any] = ["name": name, "text": text]; if snippet.has { b["id"] = snippet["id"].any }
        do { try await API.call("snippets", b); dismiss(); if !snippet.has { Store.shared.toast("Snippet saved. Type “/” in a message box to use it.") } } catch { self.error = error.localizedDescription }
    }
}
/// All snippets, for Settings.
struct SnippetList: View {
    @State private var editing: Edit?
    private struct Edit: Identifiable { let id: String, s: JSON }
    var body: some View {
        let feed = Shelf.shared.snippets
        Inset("Snippets", foot: "Words you use often. Type “/” and the name in any message box.") {
            if let e = feed.error { ErrorText(e).padding(16) }
            ForEach(feed.data?.list ?? []) { s in
                Setting(s.name.str, Mark.plain(String(s.text.str.prefix(160)))) { HStack(spacing: 4) {
                    Button { editing = Edit(id: s.id, s: s) } label: { Image(systemName: "pencil") }.buttonStyle(Round(size: 28)).help("Edit").accessibilityLabel("Edit \(s.name.str)")
                    Button { remove(s) } label: { Image(systemName: "trash") }.buttonStyle(Round(size: 28)).help("Delete").accessibilityLabel("Delete \(s.name.str)")
                } }
            }
            Setting(feed.data?.list.isEmpty == false ? "Another one" : "No snippets yet", "") { Button("New snippet") { editing = Edit(id: "new", s: .null) }.buttonStyle(.pill) }
        }.sheet(item: $editing) { SnippetEditor(snippet: $0.s) }
    }
    private func remove(_ s: JSON) { Task { await Store.shared.attempt { let r = try await API.call("snippets/delete", ["id": s["id"].any]); Store.shared.toast("Snippet deleted.", action: "Undo") { Store.shared.call("snippets/restore", ["row": r.any]) } } } }
}
/// All labels, for Settings.
struct LabelList: View {
    @State private var editing: Edit?
    private struct Edit: Identifiable { let id: String, l: JSON }
    var body: some View {
        Inset("Labels", foot: "Put them on chats and groups with a right click in the list or from the menu above a chat.") {
            ForEach(Shelf.shared.all) { l in
                HStack(spacing: 12) { Circle().fill(Tint.of(l.color.str)).frame(width: 12, height: 12); Text(l.name.str).fontWeight(.medium); Text(Words.plural(l["count"].int, "chat")).font(.system(size: 12.5)).quiet(); Spacer()
                    Button { editing = Edit(id: l.id, l: l) } label: { Image(systemName: "pencil") }.buttonStyle(Round(size: 28)).help("Edit").accessibilityLabel("Edit \(l.name.str)")
                    Button { remove(l) } label: { Image(systemName: "trash") }.buttonStyle(Round(size: 28)).help("Delete").accessibilityLabel("Delete \(l.name.str)")
                }.padding(.horizontal, 16).frame(minHeight: 46)
            }
            Setting(Shelf.shared.all.isEmpty ? "No labels yet" : "Another one", "") { Button("New label") { editing = Edit(id: "new", l: .null) }.buttonStyle(.pill) }
        }.sheet(item: $editing) { LabelEditor(label: $0.l) }
    }
    private func remove(_ l: JSON) { Task { await Store.shared.attempt { let r = try await API.call("labels/delete", ["id": l["id"].any]); Store.shared.toast("Label deleted.", action: "Undo") { Store.shared.call("labels/restore", r.any as? [String: Any] ?? [:]) } } } }
}
