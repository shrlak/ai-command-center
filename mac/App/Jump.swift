// Jump anywhere: ⌘K, a few letters, Return.
import SwiftUI

/// One place you can go to, or one thing you can do.
private struct Goal: Identifiable { let id: String, title: String, sub: String, icon: String?, ai: String?; let run: () -> Void }

/// It stands above everything else in the main window. A click next to it closes it.
struct Jumping: View {
    @Environment(Store.self) private var store
    private func close() { withAnimation(.snappy(duration: 0.18)) { store.jumping = false } }
    var body: some View {
        ZStack(alignment: .top) {
            Color.black.opacity(0.14).contentShape(Rectangle()).onTapGesture(perform: close).accessibilityHidden(true).transition(.opacity)
            JumpView(close: close).padding(.top, Lights.height + 84).transition(.scale(scale: 0.97, anchor: .top).combined(with: .opacity))
        }
    }
}
private struct JumpView: View {
    let close: () -> Void
    @Environment(Store.self) private var store
    @State private var text = ""
    @State private var found: [JSON] = []
    @State private var at = 0
    @FocusState private var on: Bool
    private static let kinds = ["chat": "Chat", "group": "Group", "project": "Project", "star": "Starred answer", "snippet": "Snippet", "deck": "Flashcards", "label": "Label", "course": "Class", "file": "File", "saved": "Saved task", "page": "Page"]
    private static let icons = ["group": "person.2", "project": "folder", "star": "star", "snippet": "text.quote", "deck": "rectangle.on.rectangle.angled", "label": "tag", "course": "graduationcap", "file": "doc", "saved": "tray.full", "page": "macwindow"]
    /// The pages of the app itself. They're there without asking the engine.
    private var pages: [Goal] {
        let all: [(String, String, String, Route)] = Section.allCases.map { ($0.title, "", $0.symbol, Route($0)) } + [
            ("New group", "Groups", "square.and.pencil", Route(.groups, "new")), ("Queue", "Tasks", "moon", Route(.groups, "queue")), ("Scheduled tasks", "Tasks", "clock", Route(.groups, "scheduled")), ("Saved tasks", "Tasks", "tray.full", Route(.groups, "saved")),
            ("Since yesterday", "Home", "sun.horizon", Route(.home, "today")), ("Reminders", "Home", "bell", Route(.home, "today")), ("Starred answers", "Chats", "star", Route(.chats, "starred")), ("Flashcards", "Chats", "rectangle.on.rectangle.angled", Route(.chats, "cards")), ("Files", "Projects", "doc.on.doc", Route(.projects, "files")), ("Your week", "Usage", "calendar", Route(.usage, "week")),
            ("Snippets", "Settings", "text.quote", Route(.settings, "snippets")), ("Labels", "Settings", "tag", Route(.settings, "snippets")), ("Backup", "Settings", "externaldrive", Route(.settings, "backup")), ("iPhone", "Settings", "iphone", Route(.settings, "iphone")), ("Sync", "Settings", "arrow.triangle.2.circlepath", Route(.settings, "sync")), ("Updates", "Settings", "arrow.down.circle", Route(.settings, "updates")),
        ]
        let w = text.trimmingCharacters(in: .whitespaces).lowercased(); guard !w.isEmpty else { return [] }
        return all.filter { p in p.0.lowercased().split(separator: " ").contains { $0.hasPrefix(w) } || p.0.lowercased().hasPrefix(w) }.map { p in Goal(id: "p" + p.0, title: p.0, sub: p.1.isEmpty ? "Page" : p.1, icon: p.2, ai: nil) { store.go(p.3) } }
    }
    private var goals: [Goal] {
        pages + found.filter { $0.kind.str != "page" }.map { f in
            let kind = f.kind.str, sub = f.sub.has ? f.sub.str : JumpView.kinds[kind] ?? ""
            return Goal(id: "\(kind) \(f.id)", title: f.title.str, sub: sub, icon: JumpView.icons[kind], ai: kind == "chat" || kind == "star" ? f.provider.string : nil) { go(f) }
        }
    }
    private func go(_ f: JSON) {
        if f.kind.str == "snippet" { store.copy(Shelf.shared.snippets.data?.list.first { $0["id"] == f["id"] }?.text.str ?? f.title.str, "Snippet copied."); return }
        if let r = Route(f["hash"].str) { store.go(r) }
    }
    var body: some View {
        let all = goals
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Image(systemName: "magnifyingglass").font(.system(size: 18, weight: .medium)).foregroundStyle(Look.ink2).accessibilityHidden(true)
                TextField("Go to a chat, group, project or page", text: $text).textFieldStyle(.plain).font(.system(size: 19)).focused($on).onSubmit { take(all) }.onKeyPress(.downArrow) { move(1, all); return .handled }.onKeyPress(.upArrow) { move(-1, all); return .handled }.onExitCommand(perform: close).accessibilityLabel("Jump to")
            }.padding(.horizontal, 20).frame(height: 58)
            if !all.isEmpty {
                Divider()
                ScrollViewReader { s in ScrollView { LazyVStack(spacing: 1) { ForEach(Array(all.enumerated()), id: \.element.id) { i, g in row(g, i == at) } }.padding(8) }.frame(maxHeight: 400).fixedSize(horizontal: false, vertical: true).onChange(of: at) { _, n in if all.indices.contains(n) { s.scrollTo(all[n].id) } } }
            } else if !text.isEmpty { Divider(); Text("Nothing called “\(text)”.").quiet().padding(20).frame(maxWidth: .infinity, alignment: .leading) }
        }
        .frame(width: 600).background { RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Look.face1).shadow(color: .black.opacity(0.3), radius: 34, y: 16) }.overlay { RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(Look.line, lineWidth: 0.75) }
        .onAppear { on = true }.accessibilityElement(children: .contain).accessibilityLabel("Jump anywhere").accessibilityAddTraits(.isModal)
        .task(id: text) { if !text.isEmpty { try? await Task.sleep(for: .milliseconds(70)) }; if Task.isCancelled { return }; if let r = try? await API.call(API.path("jump", ["q": text.trimmingCharacters(in: .whitespaces)])), !Task.isCancelled { found = r.list; at = 0 } }
    }
    private func row(_ g: Goal, _ chosen: Bool) -> some View {
        Button { close(); g.run() } label: {
            HStack(spacing: 12) {
                if let ai = g.ai { Avatar(ai: ai, size: 26) } else { Image(systemName: g.icon ?? "magnifyingglass").font(.system(size: 14, weight: .medium)).frame(width: 26, height: 26) }
                Text(g.title).fontWeight(.medium).lineLimit(1); Spacer(minLength: 8); Text(g.sub).font(.system(size: 12.5)).opacity(0.75).lineLimit(1)
            }.foregroundStyle(chosen ? .white : Look.ink).padding(.horizontal, 12).frame(height: 38).background(chosen ? AnyShapeStyle(Look.blue) : AnyShapeStyle(Color.clear), in: RoundedRectangle(cornerRadius: 12, style: .continuous)).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityAddTraits(chosen ? .isSelected : [])
    }
    private func move(_ by: Int, _ all: [Goal]) { if !all.isEmpty { at = (at + by + all.count) % all.count } }
    private func take(_ all: [Goal]) { guard all.indices.contains(at) else { return }; close(); all[at].run() }
}
