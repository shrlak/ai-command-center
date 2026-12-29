// Work that starts at a time you choose: picking the time, and the list of what's planned.
import SwiftUI

/// When something starts: once on a day, or on certain days of the week. Sunday is day 0, as the engine counts them.
struct When: Equatable {
    var date: String, time: String
    var days: [Int]?
    private static var calendar: Calendar { Calendar(identifier: .gregorian) }
    static func day(_ t: Date) -> String { let c = calendar.dateComponents([.year, .month, .day], from: t); return String(format: "%04d-%02d-%02d", c.year ?? 2026, c.month ?? 1, c.day ?? 1) }
    static func clock(_ t: Date) -> String { let c = calendar.dateComponents([.hour, .minute], from: t); return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0) }
    static func at(_ date: String, _ time: String) -> Date? {
        let d = date.split(separator: "-").compactMap { Int($0) }, t = time.split(separator: ":").compactMap { Int($0) }
        guard d.count == 3, t.count > 1 else { return nil }
        return calendar.date(from: DateComponents(year: d[0], month: d[1], day: d[2], hour: t[0], minute: t[1]))
    }
    static func weekday(_ date: String) -> Int { calendar.component(.weekday, from: at(date, "12:00") ?? .now) - 1 }
    /// The next full hour, today or tomorrow.
    static func soon() -> When { let t = Date.now.addingTimeInterval(3600); return When(date: day(t), time: "\(clock(t).prefix(2)):00") }
    /// What the engine wants to hear.
    var body: [String: Any] { if let days { return ["days": days, "time": time] }; return ["date": date, "time": time] }
    /// What you're told once it's planned.
    var started: String { if days != nil { return "\(Plan.often(days, time))." }; return "Starts \(When.at(date, time).map { Plan.next($0) } ?? "soon")." }
}

enum Plan {
    /// Weeks start on Monday here.
    static let week = [1, 2, 3, 4, 5, 6, 0]
    static let every = [0, 1, 2, 3, 4, 5, 6], work = [1, 2, 3, 4, 5]
    static var monday: Calendar { var c = Calendar.current; c.firstWeekday = 2; return c }
    static func name(_ day: Int, short: Bool = false) -> String { let n = short ? Calendar.current.shortStandaloneWeekdaySymbols : Calendar.current.standaloneWeekdaySymbols; return n.indices.contains(day) ? n[day] : "" }
    static func kind(_ days: [Int]?) -> String { guard let days else { return "once" }; let s = Set(days); return s == Set(every) ? "daily" : s == Set(work) ? "week" : "days" }
    /// “Every day at 8:05 AM”
    static func often(_ days: [Int]?, _ time: String) -> String {
        let at = When.at("2026-01-01", time).map { Words.clock($0) } ?? time
        switch kind(days) {
        case "once": return "Once at \(at)"
        case "daily": return "Every day at \(at)"
        case "week": return "Monday to Friday at \(at)"
        default: let names = week.filter { days?.contains($0) == true }.map { name($0) }; return "Every \(Words.list(names)) at \(at)"
        }
    }
    /// “today at 8:05 AM”, “tomorrow at 9:00 AM”, “on Sunday at 9:00 AM”
    static func next(_ t: Date) -> String { Words.nextTime(t) }
}

/// How often, on which day or days, and at what time. end: lines up at the right edge.
struct WhenPicker: View {
    @Binding private var when: When
    private let end: Bool
    // “On certain days” stays open even if the days you tick happen to be all of them.
    @State private var own: Bool
    init(when: Binding<When>, end: Bool = false) { _when = when; self.end = end; _own = State(initialValue: Plan.kind(when.wrappedValue.days) == "days") }

    private var shown: String { own && when.days != nil ? "days" : Plan.kind(when.days) }
    private var day: Binding<Date> { Binding { When.at(when.date, "12:00") ?? .now } set: { when.date = When.day($0) } }
    private var clock: Binding<Date> { Binding { When.at("2026-01-01", when.time) ?? .now } set: { when.time = When.clock($0) } }
    var body: some View {
        let today: Date = Calendar.current.startOfDay(for: .now)
        Wrap(gap: 8, end: end) {
            Pop("How often", shown, [("once", "Once"), ("daily", "Every day"), ("week", "Monday to Friday"), ("days", "On certain days")]) { pick($0) }
            if when.days == nil { DatePicker("Day", selection: day, in: today..., displayedComponents: .date).datePickerStyle(.compact).labelsHidden().fixedSize().environment(\.calendar, Plan.monday).accessibilityLabel("Day") }
            DatePicker("Time", selection: clock, displayedComponents: .hourAndMinute).datePickerStyle(.stepperField).labelsHidden().fixedSize().accessibilityLabel("Time")
            if shown == "days" { Wrap(gap: 5, end: end) { ForEach(Plan.week, id: \.self) { d in dayButton(d) } }.accessibilityElement(children: .contain).accessibilityLabel("Days") }
        }
    }
    private func dayButton(_ d: Int) -> some View {
        let days = when.days ?? [], on = days.contains(d)
        return Button { when.days = on ? days.filter { $0 != d } : days + [d] } label: {
            Text(Plan.name(d, short: true)).font(.system(size: 12.5, weight: .medium)).foregroundStyle(on ? Color.white : Look.ink).padding(.horizontal, 8).frame(minWidth: 42, minHeight: 28).background(on ? Look.blue : Look.fill, in: Capsule()).contentShape(Capsule())
        }.buttonStyle(.plain).accessibilityLabel(Plan.name(d)).accessibilityAddTraits(on ? .isSelected : [])
    }
    private func pick(_ kind: String) {
        own = kind == "days"
        switch kind {
        case "daily": when.days = Plan.every
        case "week": when.days = Plan.work
        case "days": when.days = [When.weekday(when.date)]
        default: when.days = nil
        }
    }
}

/// The list of what's planned, on the right of the groups.
struct ScheduledPage: View {
    @Environment(Store.self) private var store
    @Environment(\.room) private var room
    @State private var tasks = Feed("schedule", "rooms", "room")
    @State private var moving: JSON?
    @State private var question: Question?
    var body: some View {
        let back: (() -> Void)? = room <= 830 ? { store.go(.groups) } : nil
        VStack(spacing: 0) {
            ThreadHead(back: back, backName: "All groups") { Text("Scheduled").font(.system(size: 15.5, weight: .semibold)).accessibilityAddTraits(.isHeader) } tools: { Button("Schedule a task") { plan() }.buttonStyle(.pill) }
            if let d = tasks.data {
                if d.list.isEmpty { Empty(icon: "clock", title: "Let work start by itself", text: "Pick a time, once or every week, and one AI or a group starts on its own. You find the result here.") { Button("Schedule a task") { plan() }.buttonStyle(.primary) } } else { list(d.list) }
            } else {
                Group { if let e = tasks.error { Failed(error: e, retry: tasks.load) } else { Waiting(rows: 3) } }.padding(20).frame(maxWidth: 760, maxHeight: .infinity, alignment: .topLeading).frame(maxWidth: .infinity)
            }
        }
        .task { await tasks.follow("schedule") }.sheet(item: $moving) { MoveTask(task: $0) }.asks($question)
    }
    private func list(_ all: [JSON]) -> some View {
        ScrollView { VStack(spacing: 12) {
            ForEach(all) { t in TaskRow(t: t, onMove: { moving = t }, onDelete: { question = gone(t) }) }
            Text("This Mac has to be on, with the app open. If it’s asleep at that time, the task starts when it wakes up, up to three hours later.").quiet().multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 24).padding(.vertical, 16)
        }.padding(20).frame(maxWidth: 760).frame(maxWidth: .infinity).animation(.spring(duration: 0.4), value: all.map(\.id)) }
    }
    private func plan() { store.go(.groups, "new", ["later": "1"]) }
    private func gone(_ t: JSON) -> Question {
        Question(title: "Delete this scheduled task?", text: "“\(t.title.str)” no longer starts by itself. The chats it has made stay.", action: "Delete task", cancel: "Keep task") { try await API.call("schedule/delete", ["id": t["id"].str]); Store.shared.toast("Scheduled task deleted.") }
    }
}

private struct TaskRow: View {
    let t: JSON, onMove: () -> Void, onDelete: () -> Void
    @Environment(Store.self) private var store
    private var ais: [String] { t.setup.seats.list.map(\.provider.str) }
    /// What comes next, or what went wrong.
    private var state: (text: String, warn: Bool) {
        if let m = t.missedAt.date { return ("Didn’t start \(Plan.next(m)), because this Mac was asleep or off.", true) }
        if t.error.has { return ("Couldn’t start: \(t.error.str)", true) }
        if t.paused.isTrue { return ("Paused", false) }
        if let n = t.nextAt.date { return ("Next \(Plan.next(n))", false) }
        return ("Done", false)
    }
    private var about: String {
        let days: [Int]? = t.days.isNull ? nil : t.days.list.map(\.int), who = Words.list(ais.map { Words.name($0) })
        return "\(Plan.often(days, t.time.str)), \(who)\(t.setup.mode.str == "compare" ? " side by side" : "")"
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                if ais.count > 1 { GroupAvatar(ais: ais, size: 40) } else { Avatar(ai: ais.first ?? "", size: 40) }
                VStack(alignment: .leading, spacing: 2) { Text(t.title.str).fontWeight(.semibold).fixedSize(horizontal: false, vertical: true); Text(about).font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true) }.frame(maxWidth: .infinity, alignment: .leading)
            }.accessibilityElement(children: .combine)
            standing
            HStack(alignment: .top, spacing: 8) {
                Wrap(gap: 8) {
                    Button { run() } label: { Label("Start now", systemImage: "play").labelStyle(Tight()) }.buttonStyle(.pill)
                    Button(action: onMove) { Label("Change time", systemImage: "clock").labelStyle(Tight()) }.buttonStyle(.pill)
                    if !t.days.isNull || t.paused.isTrue { Button(t.paused.isTrue ? "Resume" : "Pause") { store.call("schedule/pause", ["id": t["id"].str, "on": !t.paused.isTrue]) }.buttonStyle(.pill) }
                }.frame(maxWidth: .infinity, alignment: .leading)
                Button("Delete", action: onDelete).buttonStyle(.danger).fixedSize().frame(height: 32)
            }
        }.padding(.horizontal, 18).padding(.vertical, 16).plate(22).accessibilityElement(children: .contain)
    }
    private var standing: some View {
        let s = state
        return HStack(alignment: .firstTextBaseline, spacing: 6) {
            if s.warn { Image(systemName: "exclamationmark.triangle").accessibilityHidden(true) }
            Text(s.text).monospacedDigit().fixedSize(horizontal: false, vertical: true)
            if t.last.has { Button(t.last.running.isTrue ? "See it working" : "See the last result") { store.go(.group(t.last["id"].str)) }.buttonStyle(.wordy).fixedSize() }
        }.foregroundStyle(s.warn ? Look.amber : Look.ink2)
    }
    private func run() { Task { await store.attempt { let r = try await API.call("schedule/run", ["id": t["id"].str]); store.go(.group(r["id"].str)) } } }
}

/// Another time for the same work.
private struct MoveTask: View {
    let task: JSON
    @Environment(\.dismiss) private var dismiss
    @State private var when: When
    @State private var error: String?
    init(task: JSON) {
        self.task = task
        var w = When.soon()
        if !task.days.isNull { w.time = task.time.str; w.days = task.days.list.map(\.int) } else if let n = task.nextAt.date { w.date = When.day(n); w.time = task.time.str }
        _when = State(initialValue: w)
    }
    var body: some View {
        Paper(title: "Change the time") {
            WhenPicker(when: $when).onChange(of: when) { error = nil }
            if let error { ErrorText(error) }
        } foot: { Buttons(action: "Save time") { await save() } }
    }
    private func save() async {
        do { try await API.call("schedule/when", ["id": task["id"].str, "when": when.body]); dismiss(); Store.shared.toast("Time changed.") } catch { self.error = error.localizedDescription }
    }
}
