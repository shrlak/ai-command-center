// What the Mac tells you about, and when it stays quiet.
import SwiftUI

struct NotifyPane: View {
    private struct Kind: Identifiable { let id: String, title: String, hint: String }
    private static let kinds = [
        Kind(id: "replies", title: "Answers", hint: "An AI has answered, or a group is done"), Kind(id: "questions", title: "Questions", hint: "An AI needs your OK before it goes on"), Kind(id: "limits", title: "Limits", hint: "A limit is almost used up, or has reset"),
        Kind(id: "github", title: "Failed builds", hint: "A build or release fails in one of your GitHub repositories"), Kind(id: "tasks", title: "Scheduled tasks", hint: "A task couldn’t start at its time"),
    ]
    @Environment(Store.self) private var store
    /// Which quiet time is being written: its place in the list, or -1 for a new one.
    @State private var edit: Int?
    @State private var busy = false
    @State private var tried = false
    @State private var why: String?
    private var n: JSON { store.settings.notify }
    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            Inset {
                Setting("Show notifications", "In the corner of your screen, also while this window is closed") { Switch("Show notifications", n.on.isTrue) { set("on", $0) } }
                if n.on.isTrue { Setting("Try it", trial) { Button(busy ? "Sending" : "Send a test") { test() }.buttonStyle(.pill).disabled(busy) } }
            }
            if n.on.isTrue { kinds; quiet; daily; weekly }
        }
    }
    private var trial: String {
        let trouble: String = (tried ? why : store.s.notice.why.string) ?? ""
        return trouble.isEmpty ? "macOS asks once whether this app may show notifications" : "macOS didn’t show it (\(trouble)). Open System Settings, Notifications, AI Command Center, and allow them there."
    }
    private var kinds: some View {
        Inset("Tell me about") {
            ForEach(NotifyPane.kinds) { k in Setting(k.title, k.hint) { Switch(k.title, n[k.id].isTrue) { set(k.id, $0) } } }
            Setting("Show what was written", "Turn this off if others can see your screen. Notifications also appear while it’s locked") { Switch("Show what was written", n.text.isTrue) { set("text", $0) } }
        }
    }
    private var quiet: some View {
        let all: [JSON] = n.quiet.list
        return Inset("Quiet times", foot: "For classes, church or sleep. Nothing pops up then, and afterwards you get one summary.") {
            ForEach(Array(all.enumerated()), id: \.offset) { i, r in
                if edit == i { QuietEdit(r, onSave: { v in var next = all.map(\.any); next[i] = v; put(next) { edit = nil } }, onClose: { edit = nil }) } else { row(i, r, all) }
            }
            if edit == -1 { QuietEdit(nil, onSave: { v in put(all.map(\.any) + [v as Any]) { edit = nil } }, onClose: { edit = nil }) }
            else { Button { edit = -1 } label: { Setting("Add a quiet time") { Image(systemName: "plus").font(.system(size: 14, weight: .medium)).foregroundStyle(Look.ink3) } }.buttonStyle(RowStyle(radius: 20)) }
            AgendaRows()
        }
    }
    private func row(_ i: Int, _ r: JSON, _ all: [JSON]) -> some View {
        let text = words(r)
        return Setting(text) { HStack(spacing: 12) {
            Button("Change") { edit = i }.buttonStyle(.wordy).accessibilityLabel("Change \(text)")
            // The one being written is known by its place in the list, so nothing before it may go away.
            Button("Remove") { var next = all.map(\.any); next.remove(at: i); put(next) }.buttonStyle(.danger).disabled((edit ?? -1) >= 0).accessibilityLabel("Remove \(text)")
        } }
    }
    private var daily: some View {
        let at = n.daily.str
        return VStack(alignment: .leading, spacing: 9) {
            Inset("Daily summary") {
                Setting("Send a summary", "What got done since yesterday, and what waits for you") { Switch("Send a daily summary", !at.isEmpty) { store.set(["notify": ["daily": $0 ? "08:30" : ""]]) } }
                if !at.isEmpty { Setting("Time") { SavedTime(label: "Time", value: at) { t in if !store.settings.notify.daily.str.isEmpty { store.set(["notify": ["daily": t]]) } } } }
            }
            HStack(spacing: 4) { Text("You can open it at any time:").quiet(); Button("Since yesterday") { store.go(.home, "today") }.buttonStyle(.wordy) }.font(.system(size: 13)).padding(.horizontal, 16)
        }
    }
    /// "sun 18:00": the engine wants the day and the time in one.
    private var weekly: some View {
        let days = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"], v = n.weekly.str.split(separator: " ").map(String.init), day = v.first ?? "sun", at = v.last ?? "18:00"
        return VStack(alignment: .leading, spacing: 9) {
            Inset("Weekly review") {
                Setting("Send a review", "What your AIs did this week, and what for") { Switch("Send a weekly review", !v.isEmpty) { store.set(["notify": ["weekly": $0 ? "sun 18:00" : ""]]) } }
                if !v.isEmpty { Setting("Day and time") { HStack(spacing: 8) { Pop("Day", day, Plan.week.map { (id: days[$0], name: Plan.name($0)) }) { store.set(["notify": ["weekly": "\($0) \(at)"]]) }; SavedTime(label: "Time", value: at) { t in if !store.settings.notify.weekly.str.isEmpty { store.set(["notify": ["weekly": "\(day) \(t)"]]) } } } } }
            }
            HStack(spacing: 4) { Text("You can open it at any time:").quiet(); Button("Your week") { store.go(.usage, "week") }.buttonStyle(.wordy) }.font(.system(size: 13)).padding(.horizontal, 16)
        }
    }
    /// “Mon, Wed and Fri, 6:00 PM to 9:00 PM”
    private func words(_ r: JSON) -> String {
        func clock(_ t: String) -> String { When.at("2026-01-01", t).map { Words.clock($0) } ?? t }
        let days: [Int] = r.days.list.map(\.int), names: [String] = Plan.week.filter { days.contains($0) }.map { Plan.name($0, short: days.count > 2) }
        return "\(days.count == 7 ? "Every day" : Words.list(names)), \(clock(r.from.str)) to \(clock(r.to.str))"
    }
    private func set(_ key: String, _ on: Bool) { store.set(["notify": [key: on]]) }
    private func put(_ list: [Any], then: @escaping () -> Void = {}) { Task { let ok = await store.attempt { try await API.call("settings", ["notify": ["quiet": list]]) }; if ok { then() } } }
    private func test() {
        busy = true
        Task { let w = await System.shared.testNotice(); busy = false; tried = true; why = w; if w == nil { store.toast("Sent. If you don’t see it, allow notifications in System Settings.") } }
    }
}

/// One quiet time while it's being written. It's saved as a whole.
private struct QuietEdit: View {
    let onSave: ([String: Any]) -> Void, onClose: () -> Void
    @State private var days: [Int]
    @State private var from: String
    @State private var to: String
    @State private var error: String?
    init(_ first: JSON?, onSave: @escaping ([String: Any]) -> Void, onClose: @escaping () -> Void) {
        self.onSave = onSave; self.onClose = onClose
        _days = State(initialValue: first?.days.list.map(\.int) ?? []); _from = State(initialValue: first?.from.string ?? "18:00"); _to = State(initialValue: first?.to.string ?? "21:00")
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Wrap(gap: 5) { ForEach(Plan.week, id: \.self) { d in day(d) } }.accessibilityElement(children: .contain).accessibilityLabel("Days")
            HStack(spacing: 8) { Text("From"); time("From", $from); Text("to"); time("to", $to); if from > to { Text("Until the next day").font(.system(size: 12.5)).quiet() } }
            if let error { ErrorText(error) }
            HStack(spacing: 12) { Button("Save quiet time", action: done).buttonStyle(.primary).keyboardShortcut(.defaultAction); Button("Cancel", action: onClose).buttonStyle(.pill).keyboardShortcut(.cancelAction) }
        }.padding(.horizontal, 16).padding(.vertical, 13).onChange(of: days) { error = nil }.onChange(of: from) { error = nil }.onChange(of: to) { error = nil }
    }
    private func day(_ d: Int) -> some View {
        let on = days.contains(d)
        return Button { if on { days.removeAll { $0 == d } } else { days.append(d) } } label: {
            Text(Plan.name(d, short: true)).font(.system(size: 12.5, weight: .medium)).foregroundStyle(on ? Color.white : Look.ink).padding(.horizontal, 8).frame(minWidth: 42, minHeight: 28).background(on ? Look.blue : Look.fill, in: Capsule()).contentShape(Capsule())
        }.buttonStyle(.plain).accessibilityLabel(Plan.name(d)).accessibilityAddTraits(on ? .isSelected : [])
    }
    private func time(_ name: String, _ t: Binding<String>) -> some View {
        let at: Binding<Date> = Binding { When.at("2026-01-01", t.wrappedValue) ?? .now } set: { t.wrappedValue = When.clock($0) }
        return DatePicker(name, selection: at, displayedComponents: .hourAndMinute).datePickerStyle(.stepperField).labelsHidden().fixedSize().accessibilityLabel(name)
    }
    private func done() {
        if days.isEmpty { error = "Pick at least one day." } else if from == to { error = "The end has to be different from the start." } else { onSave(["days": days, "from": from, "to": to]) }
    }
}

/// A time that is saved once you stop changing it, so the engine doesn't hear every digit.
private struct SavedTime: View {
    let label: String, value: String, save: (String) -> Void
    @State private var at: Date
    init(label: String, value: String, save: @escaping (String) -> Void) { self.label = label; self.value = value; self.save = save; _at = State(initialValue: When.at("2026-01-01", value) ?? .now) }
    var body: some View {
        DatePicker(label, selection: $at, displayedComponents: .hourAndMinute).datePickerStyle(.stepperField).labelsHidden().fixedSize().accessibilityLabel(label)
            .task(id: at) { try? await Task.sleep(for: .milliseconds(700)); if !Task.isCancelled { keep() } }
            .onChange(of: value) { if value != When.clock(at), let t = When.at("2026-01-01", value) { at = t } }.onDisappear(perform: keep)
    }
    private func keep() { let t = When.clock(at); if t != value { save(t) } }
}
