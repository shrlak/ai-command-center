// Work that starts without you: the queue that's worked through one after the other, and tasks you've saved to start again.
import IOKit.ps
import SwiftUI

/// The head of the three pages, with a switch between them.
struct TasksHead<Tools: View>: View {
    let page: String; @ViewBuilder let tools: Tools
    @Environment(Store.self) private var store
    @Environment(\.room) private var room
    var body: some View {
        let back: (() -> Void)? = room <= 830 ? { store.go(.groups) } : nil
        ThreadHead(back: back, backName: "All groups") { HStack { Segments("Tasks", page, [Choice("queue", "Queue"), Choice("scheduled", "Scheduled"), Choice("saved", "Saved")], snug: room < 700) { store.go(.groups, $0) }.fixedSize(); Spacer(minLength: 0) } } tools: { tools }
    }
}
/// What such a page shows before there's something, while it loads, and if it can't.
private struct TasksBody<Content: View>: View {
    let feed: Feed; @ViewBuilder let content: (JSON) -> Content
    var body: some View {
        if let d = feed.data { content(d) } else { Group { if let e = feed.error { Failed(error: e, retry: feed.load) } else { Waiting(rows: 3) } }.padding(20).frame(maxWidth: 760, maxHeight: .infinity, alignment: .topLeading).frame(maxWidth: .infinity) }
    }
}
enum Setup {
    /// Who works on it: the AIs of a setup, or none if it's whoever has the most left.
    static func ais(_ s: JSON) -> [String] { s.pick.str == "most" ? [] : s.seats.list.map(\.provider.str) }
    static func who(_ s: JSON) -> String { let a = ais(s); return a.isEmpty ? "Whoever has the most left" : Words.list(a.map(Words.name)) + (s.mode.str == "compare" ? " side by side" : "") }
    static func place(_ s: JSON) -> String { let p = s.places.list.map(\.name.str).filter { !$0.isEmpty }; return p.isEmpty ? "" : " in \(Words.list(p))" }
}
struct SetupFace: View {
    let ais: [String]; var size: CGFloat = 36
    var body: some View {
        if ais.count > 1 { GroupAvatar(ais: ais, size: size) } else if let a = ais.first { Avatar(ai: a, size: size) }
        else { Image(systemName: "gauge.with.dots.needle.33percent").font(.system(size: size * 0.44, weight: .medium)).foregroundStyle(Look.ink2).frame(width: size, height: size).background(Look.fill, in: Circle()).accessibilityLabel("Whoever has the most left") }
    }
}

// ---- The queue ----
struct QueuePage: View {
    @Environment(Store.self) private var store
    @State private var feed = Feed("queue", "room")
    @State private var editing: JSON?
    @State private var who = "most"
    @State private var places: [JSON] = []
    @State private var opening = false
    @State private var own = false
    var body: some View {
        VStack(spacing: 0) {
            TasksHead(page: "queue") { Button("More choices") { store.go(.groups, "new", ["queue": "1"]) }.buttonStyle(.pill).help("Several AIs, models and roles") }
            TasksBody(feed: feed) { d in
                if d.items.list.isEmpty { Empty(icon: "moon", title: "Line up work for the night", text: "Write down what you want done, one thing after the other. It’s worked through while you’re away, and you read the results in the morning.") { EmptyView() } }
                else { list(d) }
            }.frame(maxHeight: .infinity)
            box
        }.task { await feed.follow("queue") }.sheet(item: $editing) { QueueEdit(item: $0) }.modifier(TakesFiles())
    }
    private func list(_ d: JSON) -> some View {
        let all = d.items.list, ahead = all.filter { ["waiting", "running", "limit"].contains($0.state.str) }, after = all.filter { !["waiting", "running", "limit"].contains($0.state.str) }
        let line = ahead.filter { $0.state.str == "waiting" }
        return ScrollView { VStack(alignment: .leading, spacing: 18) {
            QueuePlan(d: d, left: ahead.count, own: $own)
            if !ahead.isEmpty { VStack(spacing: 10) { ForEach(ahead) { t in QueueRow(t: t, at: line.firstIndex { $0.id == t.id } ?? 0, last: line.count - 1) { editing = t } } } }
            if !after.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    HStack { Text("Finished").font(.system(size: 15, weight: .semibold)).accessibilityAddTraits(.isHeader); Spacer(); Button("Clear") { clear() }.buttonStyle(.wordy) }.padding(.horizontal, 6)
                    ForEach(after) { t in QueueRow(t: t, at: 0, last: 0) { editing = t } }
                }
            }
        }.padding(20).frame(maxWidth: 760).frame(maxWidth: .infinity).animation(.spring(duration: 0.4), value: all.map { "\($0.id)\($0.state.str)" }) }
    }
    private func clear() { Task { await store.attempt { let r = try await API.call("queue/clear", [:]); store.toast("List cleared.", action: "Undo") { Task { for i in r.items.list { await store.attempt { try await API.call("queue/restore", ["item": i.any]) } } } } } } }
    /// Write, press Return, and it's in the list.
    private var box: some View {
        let ready = Store.order.filter(store.isReady)
        return VStack(alignment: .leading, spacing: 6) {
            Composer(placeholder: "Add a task to the queue", draft: "queue", onSend: add) { EmptyView() }
            Wrap(gap: 8) {
                Pop("Who works on it", who, [(id: "most", name: "Whoever has the most left")] + ready.map { (id: $0, name: Words.name($0)) }, small: true) { who = $0 }
                PlaceTokens(places: places, onChange: { places = $0 }, onMore: { opening = true })
                Button(places.isEmpty ? "Choose a folder or repo" : "Change") { opening = true }.buttonStyle(.wordy).font(.system(size: 12.5)).frame(height: 24)
            }.padding(.leading, 14)
        }.frame(maxWidth: 780).padding(.horizontal, 18).padding(.top, 8).padding(.bottom, 14).sheet(isPresented: $opening) { PlacesSheet(places: places) { places = $0 } }
    }
    private func add(_ text: String, _ files: [String]) async throws {
        var b: [String: Any] = ["text": text, "files": files, "places": places.map(\.any)]
        if who == "most" { b["pick"] = "most" } else { b["seats"] = [Seat.blank(who).body]; b["lead"] = who }
        try await API.call("queue", b); await feed.load()
    }
}

/// When it works, what it's doing, and the button that starts or stops it.
private struct QueuePlan: View {
    let d: JSON, left: Int; @Binding var own: Bool
    @Environment(Store.self) private var store
    private var from: String { d.plan.from.str }
    private var to: String { d.plan.to.str }
    private var state: String { d.state.str }
    private var line: String {
        let at = d.at.date.map(Words.nextTime)
        switch state {
        case "paused": return "Paused. Nothing starts until you go on."
        case "early": return "Starts \(at ?? "later")."
        case "limit" where d.busy.isTrue: return "The AIs can’t be reached right now." + (at.map { " It tries again \($0)." } ?? "")
        case "limit": return "Nobody has enough left right now." + (at.map { " It goes on \($0)." } ?? "")
        case "working" where d.plan.paused.isTrue && left > 1: return "Working. It pauses after this one."
        case "working": return left > 1 ? "Working. \(Words.plural(left - 1, "task")) to go after this one." : "Working on the last one."
        default: return left > 0 ? "Starts in a moment." : "Everything is done."
        }
    }
    var body: some View {
        let any = from.isEmpty && to.isEmpty, night = from == "23:00" && to == "07:00", kind = own ? "own" : any ? "any" : night ? "night" : "own"
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                Image(systemName: state == "working" ? "play.fill" : state == "paused" ? "pause.fill" : state == "limit" ? "hourglass" : "moon.fill").font(.system(size: 16)).foregroundStyle(state == "working" ? Look.blue : Look.ink2).frame(width: 26).accessibilityHidden(true)
                Text(line).fontWeight(.medium).monospacedDigit().fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
                if state == "paused" || d.plan.paused.isTrue && left > 0 { Button("Go on") { plan(paused: false) }.buttonStyle(.primary) }
                else if left > 0 { if state == "early" { Button("Start now") { store.call("queue/now") }.buttonStyle(.pill) }; Button("Pause") { plan(paused: true) }.buttonStyle(.pill) }
            }
            Divider()
            Wrap(gap: 8) {
                Text("Works").quiet().frame(height: 24)
                Pop("When the queue works", kind, [(id: "any", name: "At any time"), (id: "night", name: "At night, 11 PM to 7 AM"), (id: "own", name: "Between two times")]) { k in own = k == "own"; if k == "any" { plan("", "") } else if k == "night" { plan("23:00", "07:00") } else if any { plan("23:00", "07:30") } }
                if kind == "own" { clock("From", from) { plan($0, to) }; Text("to").quiet().frame(height: 24); clock("To", to) { plan(from, $0) } }
            }
            Text("Leave the Mac open and plugged in. The app keeps it awake until everything is done.").font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true)
        }.padding(.horizontal, 18).padding(.vertical, 15).plate(22)
    }
    private func clock(_ name: String, _ v: String, _ save: @escaping (String) -> Void) -> some View { DatePicker(name, selection: Binding { When.at("2026-01-01", v.isEmpty ? "23:00" : v) ?? .now } set: { save(When.clock($0)) }, displayedComponents: .hourAndMinute).datePickerStyle(.stepperField).labelsHidden().fixedSize().accessibilityLabel(name) }
    private func plan(paused: Bool) { store.call("queue/plan", ["paused": paused, "from": from, "to": to]) }
    private func plan(_ a: String, _ b: String) { store.call("queue/plan", ["paused": d.plan.paused.isTrue, "from": a, "to": b]) }
}

/// at: its place among those that wait.
private struct QueueRow: View {
    let t: JSON, at: Int, last: Int, edit: () -> Void
    @Environment(Store.self) private var store
    private var state: String { t.state.str }
    private var line: String {
        let took = t.finishedAt.date.map { ", \(Words.stamp($0))" } ?? ""
        switch state {
        case "running": return "Working on it"
        case "limit" where t.busy.isTrue && !t.error.has: return "Couldn’t get through. It tries again " + (t["at"].date.map(Words.nextTime) ?? "later")
        case "limit": return t.error.has ? t.error.str : "Out of messages. It goes on " + (t["at"].date.map(Words.nextTime) ?? "after the reset")
        case "done": return "Done" + took
        case "failed": return t.error.has ? "Didn’t work: \(t.error.str)" : "Didn’t work" + took
        case "stopped": return "Stopped" + took
        default: return t.error.has ? t.error.str : Setup.who(t.setup) + Setup.place(t.setup) + (t.files.list.isEmpty ? "" : ", " + Words.plural(t.files.list.count, "file"))
        }
    }
    /// It takes you to go on.
    private var stuck: Bool { state == "failed" || (state == "waiting" || state == "limit") && t.error.has }
    var body: some View {
        let id = t["id"].any, ai = t.provider.string, waiting = state == "waiting"
        HStack(spacing: 13) {
            SetupFace(ais: ai.map { [$0] } ?? Setup.ais(t.setup))
            VStack(alignment: .leading, spacing: 2) {
                Text(t.title.has ? t.title.str : t.text.str).fontWeight(.semibold).lineLimit(2)
                HStack(spacing: 7) { if state == "running" { Dots(ai: ai ?? "mac") }; Text(line).lineLimit(3) }.font(.system(size: 12.5)).foregroundStyle(stuck ? Look.amber : Look.ink2)
            }.frame(maxWidth: .infinity, alignment: .leading)
            if t.room.has { Button(state == "done" ? "Read" : "Open") { store.go(.group(t.room.str)) }.buttonStyle(.pill) }
            if state == "failed" || state == "stopped" { Button("Try again") { store.call("queue/retry", ["id": id]) }.buttonStyle(.pill) }
            if state == "running" { Button { store.call("queue/stop", ["id": id]) } label: { Image(systemName: "stop.fill").font(.system(size: 11)) }.buttonStyle(Round(size: 28)).help("Stop").accessibilityLabel("Stop") }
            else {
                Menu {
                    if waiting {
                        Button("Change…", action: edit); Divider()
                        if at > 0 { Button("Move to the top") { move(0) }; Button("Move up") { move(at - 1) } }
                        if at < last { Button("Move down") { move(at + 1) } }
                        Divider()
                    }
                    Button("Remove") { remove() }
                } label: { Image(systemName: "ellipsis").font(.system(size: 14, weight: .medium)).foregroundStyle(Look.ink2).frame(width: 28, height: 28).contentShape(Circle()) }.menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize().accessibilityLabel("More for this task")
            }
        }.padding(.horizontal, 16).padding(.vertical, 12).plate(20).accessibilityElement(children: .contain)
    }
    private func move(_ to: Int) { store.call("queue/move", ["id": t["id"].any, "to": to]) }
    private func remove() { Task { await store.attempt { let r = try await API.call("queue/remove", ["id": t["id"].any]); store.toast("Removed from the queue.", action: "Undo") { store.call("queue/restore", ["item": r.any]) } } } }
}
/// Other words for a task that hasn't started.
private struct QueueEdit: View {
    let item: JSON
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    var body: some View {
        Paper(title: "Change the task", wide: true) {
            TextEditor(text: $text).font(.system(size: 13.5)).scrollContentBackground(.hidden).frame(height: 200).field().accessibilityLabel("Task")
        } foot: { Buttons(action: "Save") { if await Store.shared.attempt({ try await API.call("queue/edit", ["id": item["id"].any, "text": text]) }) { dismiss() } } }
        .onAppear { text = item.text.str }
    }
}

// ---- Saved tasks ----
struct SavedPage: View {
    @Environment(Store.self) private var store
    @State private var feed = Feed("saved", "room")
    @State private var editing: JSON?
    @State private var starting: Start?
    /// queue: it goes into the queue instead of starting now.
    fileprivate struct Start: Identifiable { let t: JSON, queue: Bool; var id: String { t.id } }
    var body: some View {
        VStack(spacing: 0) {
            TasksHead(page: "saved") { Button("New task") { new() }.buttonStyle(.pill) }
            TasksBody(feed: feed) { d in
                if d.list.isEmpty { Empty(icon: "tray.full", title: "Start it again with one click", text: "Save work you give your AIs often: who does it, with which files, and what to do. Leave blanks for what changes.") { Button("New task") { new() }.buttonStyle(.primary) } }
                else { ScrollView { VStack(spacing: 12) { ForEach(d.list) { t in SavedRow(t: t, all: d.list, start: { start(t, $0) }) { editing = t } } }.padding(20).frame(maxWidth: 760).frame(maxWidth: .infinity).animation(.spring(duration: 0.4), value: d.list.map(\.id)) } }
            }.frame(maxHeight: .infinity)
        }.task { await feed.follow("saved") }.sheet(item: $editing) { SavedEdit(t: $0, all: feed.data?.list ?? []) }.sheet(item: $starting) { Fill(s: $0) }
    }
    private func new() { store.go(.groups, "new", ["save": "1"]) }
    private func start(_ t: JSON, _ queue: Bool) { if t.blanks.list.isEmpty { Task { await SavedPage.run(t, [:], queue) } } else { starting = Start(t: t, queue: queue) } }
    @discardableResult fileprivate static func run(_ t: JSON, _ blanks: [String: String], _ queue: Bool) async -> Bool {
        let store = Store.shared
        return await store.attempt {
            let r = try await API.call(queue ? "saved/queue" : "saved/run", ["id": t["id"].any, "blanks": blanks])
            if queue { store.toast("“\(t.title.str)” is in the queue.", action: "Open") { store.go(.groups, "queue") } } else { store.go(.group(r["id"].str)) }
        }
    }
}
private struct SavedRow: View {
    let t: JSON, all: [JSON], start: (Bool) -> Void, edit: () -> Void
    @Environment(Store.self) private var store
    var body: some View {
        let next = all.first { $0["id"] == t.next }, w = t.watch
        VStack(alignment: .leading, spacing: 11) {
            HStack(spacing: 12) {
                SetupFace(ais: Setup.ais(t.setup), size: 40)
                VStack(alignment: .leading, spacing: 2) { Text(t.title.str).fontWeight(.semibold).fixedSize(horizontal: false, vertical: true); Text(Setup.who(t.setup) + Setup.place(t.setup)).font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true) }.frame(maxWidth: .infinity, alignment: .leading)
            }.accessibilityElement(children: .combine)
            Text(t.text.str).font(.system(size: 13)).lineLimit(3).foregroundStyle(Look.ink2).frame(maxWidth: .infinity, alignment: .leading)
            if let next { note("arrow.turn.down.right", "Then “\(next.title.str)” starts with the result") }
            if w.has { note(w.error.has ? "exclamationmark.triangle" : "folder.badge.plus", w.error.has ? w.error.str : w.on.isTrue ? "Starts when a new file\(w.pattern.has ? " like \(w.pattern.str)" : "") lands in \(Words.folder(w.folder.str))" : "Doesn’t look into \(Words.folder(w.folder.str)) at the moment", w.error.has) }
            HStack(spacing: 8) {
                Button { start(false) } label: { Label("Start", systemImage: "play").labelStyle(Tight()) }.buttonStyle(.pill)
                Button("Add to queue") { start(true) }.buttonStyle(.pill)
                Button("Change", action: edit).buttonStyle(.pill)
                Spacer(minLength: 0)
                if t.lastRoom.has { Button("See the last result") { store.go(.group(t.lastRoom.str)) }.buttonStyle(.wordy).lineLimit(1) }
                Button { remove() } label: { Image(systemName: "trash") }.buttonStyle(Round(size: 30)).help("Delete").accessibilityLabel("Delete \(t.title.str)")
            }
        }.padding(.horizontal, 18).padding(.vertical, 16).plate(22).accessibilityElement(children: .contain)
    }
    private func note(_ icon: String, _ text: String, _ warn: Bool = false) -> some View { HStack(alignment: .firstTextBaseline, spacing: 7) { Image(systemName: icon).font(.system(size: 11.5)).accessibilityHidden(true); Text(text).fixedSize(horizontal: false, vertical: true) }.font(.system(size: 12.5)).foregroundStyle(warn ? Look.amber : Look.ink2) }
    private func remove() { Task { await store.attempt { let r = try await API.call("saved/delete", ["id": t["id"].any]); store.toast("Task deleted.", action: "Undo") { store.call("saved/restore", ["row": r.any]) } } } }
}
/// What goes into the blanks this time.
private struct Fill: View {
    let s: SavedPage.Start
    @Environment(\.dismiss) private var dismiss
    @State private var words: [String: String] = [:]
    var body: some View {
        let blanks = s.t.blanks.list.map(\.str)
        Paper(title: s.t.title.str) {
            ForEach(blanks, id: \.self) { b in Named(b.prefix(1).uppercased() + b.dropFirst()) { TextField("", text: Binding { words[b] ?? "" } set: { words[b] = $0 }, axis: .vertical).lineLimit(1...4).field() } }
        } foot: { Buttons(action: s.queue ? "Add to queue" : "Start", busy: blanks.contains { (words[$0] ?? "").trimmingCharacters(in: .whitespaces).isEmpty }) { if await SavedPage.run(s.t, words, s.queue) { dismiss() } } }
    }
}
/// Everything about a saved task: what to do, who does it, what comes after it, and a folder that starts it.
private struct SavedEdit: View {
    let t: JSON, all: [JSON]
    @Environment(\.dismiss) private var dismiss
    @Environment(Store.self) private var store
    @State private var title = ""
    @State private var text = ""
    @State private var next = ""
    @State private var most = false
    @State private var seats: [Seat] = []
    @State private var places: [JSON] = []
    @State private var folder = ""
    @State private var pattern = ""
    @State private var watching = false
    @State private var opening = false
    @State private var error: String?
    var body: some View {
        Paper(title: "Change the task", wide: true) {
            Named("Name") { TextField("", text: $title).field() }
            Named("What to do") { TextEditor(text: $text).font(.system(size: 13.5)).scrollContentBackground(.hidden).frame(height: 130).field() }
            Text("Words in curly brackets, like {topic}, are blanks. You’re asked for them each time.").font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true)
            Named("Who does it") { VStack(alignment: .leading, spacing: 10) {
                Segments("Who does it", most ? "most" : "these", [Choice("these", "These AIs"), Choice("most", "Whoever has the most left")]) { v in withAnimation(.snappy) { most = v == "most"; if !most, seats.isEmpty { seats = [Seat.blank(store.ais.first ?? "claude")] } } }
                if !most {
                    ForEach(seats) { s in SeatEditor(seat: s, onChange: { n in seats = seats.map { $0.provider == n.provider ? n : $0 } }, onRemove: seats.count > 1 ? { seats.removeAll { $0.provider == s.provider } } : nil) }
                    Wrap(gap: 8) { Join(seats: seats.map(\.provider)) { seats.append(Seat.blank($0)) } }
                }
            } }
            Named("What they can open") { Wrap(gap: 6) { PlaceTokens(places: places, onChange: { places = $0 }, onMore: { opening = true }); Button(places.isEmpty ? "Choose" : "Change") { opening = true }.buttonStyle(.pill) } }
            Named("Afterwards") { Pop("", next, [(id: "", name: "Nothing else")] + all.filter { $0.id != t.id }.map { (id: $0.id, name: "Start “\($0.title.str)” with the result") }) { next = $0 } }
            Named("Start by itself") { VStack(alignment: .leading, spacing: 10) {
                Text(folder.isEmpty ? "When a new file lands in a folder you choose, this task starts with that file." : "New files in \(folder) start this task.").quiet().fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 10) {
                    Button(folder.isEmpty ? "Choose a folder" : "Another folder") { choose() }.buttonStyle(.pill)
                    if !folder.isEmpty { TextField("Only files like *.csv", text: $pattern, prompt: hint("Only files like *.csv")).field().frame(width: 170); Switch("Start by itself", watching) { watching = $0 }; Button("Remove") { folder = ""; pattern = ""; watching = false }.buttonStyle(.wordy) }
                }
            } }
            if let error { ErrorText(error) }
        } foot: { Buttons(action: "Save") { await save() } }
        .sheet(isPresented: $opening) { PlacesSheet(places: places) { places = $0 } }
        .onAppear {
            title = t.title.str; text = t.text.str; next = all.first { $0["id"] == t.next }?.id ?? ""; most = t.setup.pick.str == "most"; seats = t.setup.seats.list.map { Seat($0) }; places = t.setup.places.list
            folder = t.watch.folder.str; pattern = t.watch.pattern.str; watching = t.watch.on.isTrue
        }
    }
    private func choose() {
        let p = NSOpenPanel(); p.canChooseDirectories = true; p.canChooseFiles = false; p.prompt = "Choose"; p.message = "New files in this folder start the task."
        if p.runModal() == .OK, let u = p.url { folder = u.path(percentEncoded: false); watching = true }
    }
    private func save() async {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { error = "Write what there is to do."; return }
        var setup: [String: Any] = ["places": places.map(\.any), "projectId": t.setup.projectId.any, "contextChats": t.setup.contextChats.any]
        if most { setup["pick"] = "most" } else { setup["seats"] = seats.map(\.body); setup["lead"] = Seat.able(seats).contains { $0.provider == t.setup.lead.str } ? t.setup.lead.str : Seat.able(seats).first?.provider ?? ""; if t.setup.mode.str == "compare", seats.count > 1 { setup["mode"] = "compare" } }
        // While it still watches a folder, the engine refuses words that don’t go with that. So that ends first.
        let ends = t.watch.has && (folder.isEmpty || t.watch.on.isTrue && !watching)
        do {
            if ends { try await API.call("saved/watch", ["id": t["id"].any, "folder": folder.isEmpty ? NSNull() : folder as Any, "pattern": pattern, "on": false]) }
            try await API.call("saved", ["id": t["id"].any, "title": title, "text": text, "setup": setup, "next": all.first { $0.id == next }?["id"].any ?? NSNull()])
            if !ends, !folder.isEmpty, folder != t.watch.folder.str || pattern != t.watch.pattern.str || watching != t.watch.on.isTrue { try await API.call("saved/watch", ["id": t["id"].any, "folder": folder, "pattern": pattern, "on": watching]) }
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

/// The Mac doesn't fall asleep by itself while there's work to do. The display may. For work that only starts in some hours it has to be plugged in.
final class Awake {
    static let shared = Awake()
    private var held: NSObjectProtocol?
    private static var plugged: Bool {
        guard let all = IOPSCopyPowerSourcesInfo()?.takeRetainedValue(), let kind = IOPSGetProvidingPowerSourceType(all)?.takeUnretainedValue() else { return false }
        return (kind as String) == "AC Power"
    }
    func set(_ when: String) {
        let on = when == "now" || when == "soon" && Awake.plugged
        if on, held == nil { held = ProcessInfo.processInfo.beginActivity(options: [.idleSystemSleepDisabled, .suddenTerminationDisabled], reason: "Working through the queue") }
        else if !on, let h = held { ProcessInfo.processInfo.endActivity(h); held = nil }
    }
}
