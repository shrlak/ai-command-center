// What you put on a chat or a group yourself: its name, labels with a color, a reminder. And the menu with everything you can do with all of it.
import AppKit
import SwiftUI

/// Small lists that many pages show: your labels and snippets. They stay up to date from the start of the app on.
@Observable final class Shelf {
    static let shared = Shelf()
    let labels = Feed("labels"), snippets = Feed("snippets")
    private let starred = Feed("stars"), cards = Feed("cards")
    func begin() { Task { await labels.follow("labels") }; Task { await snippets.follow("snippets") }; Task { await starred.follow("stars") }; Task { await cards.follow("cards") } }
    var stars: Int { starred.data?.list.count ?? 0 }
    var decks: Int { cards.data?.decks.list.count ?? 0 }
    /// Cards to learn now.
    var due: Int { cards.data?.due.int ?? 0 }
    var all: [JSON] { labels.data?.list ?? [] }
    func label(_ id: JSON) -> JSON? { all.first { $0["id"] == id } }
}
enum Tint {
    static let names = ["blue", "purple", "pink", "red", "orange", "yellow", "green", "gray"]
    static func of(_ n: String) -> Color {
        switch n {
        case "purple": return Color(0x9b59d0)
        case "pink": return Color(0xe0559a)
        case "red": return Color(0xdf4b45)
        case "orange": return Color(0xec7a1c)
        case "yellow": return Color(0xe3b01b)
        case "green": return Color(0x3aa655)
        case "gray": return Color(0x8e8e93)
        default: return Color(0x2f7de1)
        }
    }
    /// For menus, which show pictures but no colors of their own.
    static func dot(_ n: String) -> Image { Image(nsImage: { let i = NSImage(size: NSSize(width: 12, height: 12), flipped: false) { r in NSColor(Tint.of(n)).setFill(); NSBezierPath(ovalIn: r.insetBy(dx: 1, dy: 1)).fill(); return true }; i.isTemplate = false; return i }()) }
}
/// The colors of the labels of a chat, next to its title.
struct LabelDots: View {
    let ids: [JSON]; var size: CGFloat = 9
    static func names(_ ids: [JSON]) -> String { ids.compactMap(Shelf.shared.label).map(\.name.str).joined(separator: ", ") }
    var body: some View {
        let mine = ids.compactMap(Shelf.shared.label)
        if !mine.isEmpty { HStack(spacing: -3) { ForEach(mine.prefix(4)) { l in Circle().fill(Tint.of(l.color.str)).frame(width: size, height: size).overlay { Circle().strokeBorder(Look.pane.opacity(0.9), lineWidth: 1) } } }.help(LabelDots.names(ids)).accessibilityElement(children: .ignore).accessibilityLabel(LabelDots.names(ids)) }
    }
}
/// A reminder you've set. Once it's due, the bell gets a color.
struct Bell: View {
    let at: JSON; var on = false
    var body: some View {
        if at.has, let t = at.at.date { let due = t <= .now; Image(systemName: due ? "bell.fill" : "bell").font(.system(size: 10.5, weight: .semibold)).foregroundStyle(on ? .white : due ? Look.amber : Look.ink2).help("Reminder \(Words.atTime(t))" + (at.note.has ? ": \(at.note.str)" : "")).accessibilityLabel("Reminder \(Words.atTime(t))") }
    }
}
/// A small button that stays on or off.
struct Chip: View {
    let name: String; var icon: String?; let tint: Color, on: Bool, run: () -> Void
    var body: some View {
        Button(action: run) {
            HStack(spacing: 5) { if let icon { Image(systemName: icon).font(.system(size: 10, weight: .semibold)).foregroundStyle(tint) } else { Circle().fill(tint).frame(width: 8, height: 8) }; Text(name).monospacedDigit().lineLimit(1) }
                .font(.system(size: 12, weight: .medium)).foregroundStyle(on ? Look.blueText : Look.ink).padding(.horizontal, 9).frame(height: 25).background(on ? Look.blue.opacity(0.15) : Look.fill, in: Capsule()).contentShape(Capsule())
        }.buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
    }
}

// ---- The menu ----
enum Marks {
    /// key: a chat's id, or "room:" and a group's id.
    static func toggle(_ key: String, _ have: [JSON], _ label: JSON) { let id = label["id"]; Store.shared.call("labels/set", ["id": key, "labels": (have.contains(id) ? have.filter { $0 != id } : have + [id]).map(\.any)]) }
    static func remind(_ key: String, _ at: Date, _ note: String = "") {
        Task { await Store.shared.attempt { var b: [String: Any] = ["id": key, "at": Int(at.timeIntervalSince1970 * 1000)]; if !note.isEmpty { b["note"] = note }; try await API.call("remind", b); Store.shared.toast("You’ll be reminded \(Words.atTime(at)).") } }
    }
    static func times(_ now: Date = .now) -> [(name: String, at: Date)] {
        let c = Calendar.current, day = c.startOfDay(for: now); func at(_ days: Int, _ hour: Int) -> Date { c.date(bySettingHour: hour, minute: 0, second: 0, of: c.date(byAdding: .day, value: days, to: day) ?? day) ?? now }
        var out: [(name: String, at: Date)] = [("In an hour", now.addingTimeInterval(3600))]
        if at(0, 18) > now.addingTimeInterval(1800) { out.append(("This evening", at(0, 18))) }
        out.append(("Tomorrow morning", at(1, 9)))
        let left = (9 - c.component(.weekday, from: day)) % 7; if left != 1 { out.append(("On Monday", at(left == 0 ? 7 : left, 9))) }; return out
    }
}
/// The labels, for a menu: a check mark on those it has.
struct LabelItems: View {
    let key: String, have: [JSON]; let new: () -> Void
    var body: some View {
        ForEach(Shelf.shared.all) { l in Toggle(isOn: Binding { have.contains(l["id"]) } set: { _ in Marks.toggle(key, have, l) }) { Label { Text(l.name.str) } icon: { Tint.dot(l.color.str) } } }
        if !Shelf.shared.all.isEmpty { Divider() }
        Button("New label…", action: new)
    }
}
struct RemindItems: View {
    let key: String, now: JSON; let ask: () -> Void
    var body: some View {
        if now.has {
            Text("Reminder \(now.at.date.map(Words.atTime) ?? "")")
            Button("Done with it") { Store.shared.call("remind/done", ["rid": now.rid.any]) }
            Button("Remove reminder") { Store.shared.call("remind/delete", ["rid": now.rid.any]) }
            Divider()
        }
        ForEach(Marks.times(), id: \.name) { t in Button(t.name) { Marks.remind(key, t.at) } }
        Divider(); Button("Choose a time…", action: ask)
    }
}
/// Everything for a whole chat or group. chat: the row of the engine. last: the newest answer.
struct More: View {
    let chat: JSON; var room = false, last: String?; let side: Side
    @Environment(Store.self) private var store
    @State private var sheet: Page?
    enum Page: String, Identifiable { case rename, label, remind, sources, cards; var id: String { rawValue } }
    private var id: String { chat["id"].str }
    private var key: String { room ? "room:\(id)" : id }
    var body: some View {
        Menu {
            Button("Rename…", systemImage: "pencil") { sheet = .rename }
            Menu("Labels", systemImage: "tag") { LabelItems(key: key, have: chat.labels.list) { sheet = .label } }
            Menu("Remind me", systemImage: "bell") { RemindItems(key: key, now: chat.remind) { sheet = .remind } }
            Divider()
            if let last { Button("Read the last answer aloud", systemImage: "speaker.wave.2") { Aloud.shared.read(last, who: chat.title.str) } }
            Button("Sources and files…", systemImage: "link") { sheet = .sources }
            Button("Make flashcards…", systemImage: "rectangle.on.rectangle.angled") { sheet = .cards }
            Menu("Save everything", systemImage: "square.and.arrow.down") {
                Button("As a PDF…") { whole { t, title in Printed.save(t, title) } }
                Button("As a text file…") { whole { t, title in Save.text(Save.name(title, "md"), t) } }
                Button("Print…") { whole { t, title in Printed.print(t, title) } }
                Button("Copy as text") { whole { t, _ in store.copy(t, "The whole \(room ? "group" : "chat") is copied.") } }
            }
            if room { Button("Save as a task", systemImage: "tray.and.arrow.down") { Task { await store.attempt { try await API.call("saved/from", ["room": id]); store.toast("Saved. You can start it again any time.", action: "Open") { store.go(.groups, "saved") } } } } }
            Divider()
            OpenApart(hash: room ? Route.group(id).hash : Route.chat(id).hash)
        } label: { Image(systemName: "ellipsis").font(.system(size: 15, weight: .medium)).foregroundStyle(Look.ink2).frame(width: 32, height: 32).contentShape(Circle()) }
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize().help("Labels, reminders, sources and more").accessibilityLabel(room ? "More for this group" : "More for this chat")
            .sheet(item: $sheet) { MarkSheet(page: $0, chat: chat, room: room, side: side) }
    }
    private func whole(_ use: @escaping (String, String) -> Void) { let p = API.path(room ? "room/text" : "chat/text", ["id": id]); Task { await store.attempt { let r = try await API.call(p); use(r.text.str, r.title.str) } } }
}
/// The small window for one of these things.
struct MarkSheet: View {
    let page: More.Page, chat: JSON; var room = false, side = Side()
    var body: some View {
        let id = chat["id"].str, key = room ? "room:\(id)" : id, title = chat.title.str
        switch page {
        case .rename: Rename(id: id, room: room, title: title, own: chat.ownName.isTrue)
        case .label: LabelEditor(label: .null) { l in Marks.toggle(key, chat.labels.list, l) }
        case .remind: RemindSheet(key: key, title: title)
        case .sources: SourcesView(key: key, title: title)
        case .cards: CardsMaker(spot: Spot(id: id, room: room, title: title, side: side), message: nil)
        }
    }
}
/// A chat or a group in the list, and what you want to do with it.
struct Wanted: Identifiable { let page: More.Page, chat: JSON; var room = false; var id: String { "\(page.rawValue) \(chat["id"].str)" } }
struct WantedSheet: View { let w: Wanted; var body: some View { MarkSheet(page: w.page, chat: w.chat, room: w.room) } }
/// What a right click on a row of the list offers.
struct RowItems: View {
    let c: JSON; var room = false; let show: (More.Page) -> Void
    var body: some View {
        let own = c["id"].str, id = room ? "room:\(own)" : own, pinned = c.pinned.isTrue, done = c.status.str == "done"
        if !room {
            Button(pinned ? "Unpin" : "Pin", systemImage: pinned ? "pin.slash" : "pin") { Store.shared.call("chat/mark", ["id": id, "pinned": !pinned]) }
            Button(done ? "Not done" : "Mark as done", systemImage: "checkmark") { Store.shared.call("chat/mark", ["id": id, "done": !done]) }
        }
        Button("Rename…", systemImage: "pencil") { show(.rename) }
        Menu("Labels", systemImage: "tag") { LabelItems(key: id, have: c.labels.list) { show(.label) } }
        Menu("Remind me", systemImage: "bell") { RemindItems(key: id, now: c.remind) { show(.remind) } }
        Divider()
    }
}

// ---- The small windows ----
struct Rename: View {
    let id: String; var room = false; @State var title: String; let own: Bool
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        Paper(title: room ? "Rename group" : "Rename chat") {
            Named("Name") { TextField("", text: $title).field().onChange(of: title) { if title.count > 120 { title = String(title.prefix(120)) } }.onSubmit { Task { await save(title) } } }
            if !room { Text("The name only counts here. In its own app the chat keeps the one it has.").quiet().fixedSize(horizontal: false, vertical: true) }
            if own { Button("Use the original name") { Task { await save("") } }.buttonStyle(.wordy) }
        } foot: { Buttons(action: "Save", busy: title.trimmingCharacters(in: .whitespaces).isEmpty) { await save(title) } }
    }
    private func save(_ t: String) async {
        let name = t.trimmingCharacters(in: .whitespacesAndNewlines)
        if await Store.shared.attempt({ if room { try await API.call("room/update", ["id": id, "title": name]) } else { try await API.call("chat/mark", ["id": id, "name": name]) } }) { dismiss() }
    }
}
/// A new label, or another name and color for one you have.
struct LabelEditor: View {
    let label: JSON; var done: (JSON) -> Void = { _ in }
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var color = "blue"
    @State private var error: String?
    var body: some View {
        Paper(title: label.has ? "Edit label" : "New label") {
            Named("Name") { TextField("", text: $name, prompt: hint("Thesis")).field().onChange(of: name) { error = nil; if name.count > 40 { name = String(name.prefix(40)) } }.onSubmit { Task { await save() } } }
            HStack(spacing: 10) { ForEach(Tint.names, id: \.self) { c in
                Button { color = c } label: { Circle().fill(Tint.of(c)).frame(width: 24, height: 24).overlay { if c == color { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(.white) } }.contentShape(Circle()) }.buttonStyle(.plain).accessibilityLabel(c.capitalized).accessibilityAddTraits(c == color ? .isSelected : [])
            } }.accessibilityElement(children: .contain).accessibilityLabel("Color")
            if let error { ErrorText(error) }
        } foot: { Buttons(action: "Save", busy: false) { await save() } }
        .onAppear { name = label.name.str; color = label.color.string ?? Tint.names.first { c in !Shelf.shared.all.contains { $0.color.str == c } } ?? "blue" }
    }
    private func save() async {
        let n = name.trimmingCharacters(in: .whitespaces); guard !n.isEmpty else { error = "Give the label a name."; return }
        var b: [String: Any] = ["name": n, "color": color]; if label.has { b["id"] = label["id"].any }
        do { let r = try await API.call("labels", b); await Shelf.shared.labels.load(); done(r); dismiss() } catch { self.error = error.localizedDescription }
    }
}
struct RemindSheet: View {
    let key: String, title: String
    @Environment(\.dismiss) private var dismiss
    @State private var at = Date.now.addingTimeInterval(3600)
    @State private var note = ""
    var body: some View {
        Paper(title: "Remind me") {
            Text("“\(title)” comes back to “Your turn” then, and you get a notification.").quiet().fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 10) {
                DatePicker("Day", selection: $at, in: Calendar.current.startOfDay(for: .now)..., displayedComponents: .date).datePickerStyle(.compact).labelsHidden().fixedSize().accessibilityLabel("Day")
                DatePicker("Time", selection: $at, displayedComponents: .hourAndMinute).datePickerStyle(.stepperField).labelsHidden().fixedSize().accessibilityLabel("Time")
            }
            Named("Note") { TextField("", text: $note, prompt: hint("What to look at")).field() }
        } foot: { Buttons(action: "Remind me", busy: at <= .now) { Marks.remind(key, at, note.trimmingCharacters(in: .whitespaces)); dismiss() } }
    }
}

// ---- Sources ----
/// Every link, paper and file that comes up in a chat, and the papers as BibTeX.
struct SourcesView: View {
    let key: String, title: String
    @Environment(\.dismiss) private var dismiss
    @State private var d: JSON?
    @State private var error: String?
    @State private var busy = false
    private var links: [JSON] { d?.links.list ?? [] }
    private var papers: [JSON] { d?.papers.list ?? [] }
    private var files: [JSON] { d?.files.list ?? [] }
    var body: some View {
        Paper(title: "Sources and files", wide: true) {
            if let error { ErrorText(error) }
            if d == nil, error == nil { Waiting(rows: 4) }
            if d != nil, links.isEmpty, papers.isEmpty, files.isEmpty { Text("No links, papers or files come up here.").quiet() }
            if !papers.isEmpty { part("Papers", papers.count) { ForEach(papers, id: \.doi.str) { p in row("doc.text", p.title.has ? p.title.str : p.doi.str, p.title.has ? p.doi.str : "") { Out.open("https://doi.org/\(p.doi.str)") } } } }
            if !links.isEmpty { part("Links", links.count) { ForEach(links, id: \.url.str) { l in row("link", l.title.has ? l.title.str : l.url.str, l.host.str + (l.count.int > 1 ? ", \(l.count.int) times" : "")) { Out.open(l.url.str) } } } }
            if !files.isEmpty { part("Files", files.count) { ForEach(files, id: \.path.str) { f in row("doc", f.name.has ? f.name.str : f.path.str, f.there != .bool(false) ? Words.folder((f.path.str as NSString).deletingLastPathComponent) : "Not there any more") { if f.there != .bool(false) { NSWorkspace.shared.activateFileViewerSelecting([URL(filePath: f.path.str)]) } } } } }
        } foot: {
            if !papers.isEmpty { Button(busy ? "Fetching" : "Save as BibTeX…") { Task { await bib() } }.buttonStyle(.pill).disabled(busy).help("Asks doi.org for the details of each paper") }
            if !links.isEmpty || !papers.isEmpty { Button("Copy list") { copy() }.buttonStyle(.pill) }
            Button("Done") { dismiss() }.buttonStyle(.primary).keyboardShortcut(.defaultAction)
        }
        .task { do { d = try await API.call(API.path("sources", ["id": key])) } catch { self.error = error.localizedDescription } }
    }
    private func part<V: View>(_ name: String, _ n: Int, @ViewBuilder _ rows: () -> V) -> some View { VStack(alignment: .leading, spacing: 2) { Text("\(name) (\(n))").font(.system(size: 13, weight: .semibold)).padding(.bottom, 2).accessibilityAddTraits(.isHeader); rows() }.padding(.horizontal, 0) }
    private func row(_ icon: String, _ name: String, _ note: String, _ open: @escaping () -> Void) -> some View {
        Button(action: open) { HStack(spacing: 10) { Image(systemName: icon).foregroundStyle(Look.ink2).frame(width: 18); VStack(alignment: .leading, spacing: 1) { Text(name).lineLimit(2).multilineTextAlignment(.leading); if !note.isEmpty { Text(note).font(.system(size: 12)).quiet().lineLimit(1) } }; Spacer(minLength: 0) }.padding(.horizontal, 8).padding(.vertical, 6) }.buttonStyle(RowStyle(radius: 10)).padding(.horizontal, -8)
    }
    private func copy() {
        let p = papers.map { "- \($0.title.has ? "\($0.title.str). " : "")https://doi.org/\($0.doi.str)" }, l = links.map { "- \($0.title.has ? "[\($0.title.str)](\($0.url.str))" : $0.url.str)" }
        Store.shared.copy((p + l).joined(separator: "\n"), "Copied \(Words.plural(p.count + l.count, "source")).")
    }
    private func bib() async {
        busy = true; defer { busy = false }
        await Store.shared.attempt {
            // The engine takes 50 at a time.
            let all = papers.map(\.doi.str); var parts: [String] = [], failed: [JSON] = []
            for n in stride(from: 0, to: all.count, by: 50) { let r = try await API.call("sources/bib", ["dois": Array(all[n..<min(n + 50, all.count)])]); if r.bib.has { parts.append(r.bib.str.trimmingCharacters(in: .whitespacesAndNewlines)) }; failed += r.failed.list }
            let missing = failed.count
            guard !parts.isEmpty else { throw Trouble(failed.first?.error.string ?? "doi.org doesn’t know these papers.") }
            Save.text(Save.name(title, "bib"), parts.joined(separator: "\n\n") + "\n"); if missing > 0 { Store.shared.toast("\(Words.plural(missing, "paper")) couldn’t be found at doi.org.") }
        }
    }
}
