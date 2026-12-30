// Quiet while something in your calendar goes on. The app reads the calendars you picked and tells the engine only until when to stay quiet:
// what an event is called, where it is and who's there never leaves this file.
import AppKit
import EventKit
import SwiftUI

@Observable final class Agenda {
    static let shared = Agenda()
    struct Cal: Identifiable { let id: String, name: String, home: String, color: Color, mine: Bool }
    struct Event: Identifiable { let id: String, name: String, from: Date, to: Date }
    private(set) var on = false
    /// macOS doesn't let the app see your calendars.
    private(set) var refused = false
    private(set) var all: [Cal] = []
    private(set) var picked: Set<String> = []
    /// The next three events that keep it quiet. One that goes on right now is the first.
    private(set) var next: [Event] = []
    /// A hidden test run has a calendar of its own and never asks for yours.
    @ObservationIgnored private let test = Drive.on || Snapshot.folder != nil
    @ObservationIgnored private lazy var store = EKEventStore()
    @ObservationIgnored private var loop: Task<Void, Never>?
    /// The calendars you picked. Until you have, your own ones count, and none that you only read, like holidays or a team's games.
    @ObservationIgnored private var chosen: Set<String>?
    /// What the engine knows: a time in milliseconds, 0 for “nothing goes on”, or nil if it may have forgotten.
    @ObservationIgnored private var told: Double?
    private var allowed: Bool { test || EKEventStore.authorizationStatus(for: .event) == .fullAccess }

    /// Never asks for anything: that only happens when you switch it on.
    func start() {
        let app = NotificationCenter.default
        hear(app, .EKEventStoreChanged) { Agenda.shared.look() }
        hear(app, .NSSystemClockDidChange) { Agenda.shared.look() }
        hear(NSWorkspace.shared.notificationCenter, NSWorkspace.didWakeNotification) { Agenda.shared.look() }
        // You come back from System Settings, where you've allowed it.
        hear(app, NSApplication.didBecomeActiveNotification) { let a = Agenda.shared; if a.refused, a.allowed { a.go() } else if a.on, a.new, !a.again { a.again = true; a.turn(true) } }
        // The engine has started anew, or another copy of the app has taken it over.
        _ = Bus.shared.listen { e in if e.type.str == "refresh" { Agenda.shared.told = nil; Agenda.shared.look() } }
        guard !test else { return }
        chosen = UserDefaults.standard.stringArray(forKey: "agendaCalendars").map { Set($0) }
        if UserDefaults.standard.bool(forKey: "agenda") { on = true; look() }
    }
    private func hear(_ c: NotificationCenter, _ name: Notification.Name, _ run: @escaping @MainActor @Sendable () -> Void) { _ = c.addObserver(forName: name, object: nil, queue: .main) { _ in MainActor.assumeIsolated { run() } } }

    /// macOS hasn't decided about this version yet. After an update that's so again, because the app has no paid certificate.
    var new: Bool { !test && EKEventStore.authorizationStatus(for: .event) == .notDetermined }
    /// It's asked once each time the app runs, when you come to it.
    @ObservationIgnored private var again = false

    func turn(_ wish: Bool) {
        if !wish { on = false; refused = false; keep(); step(); return }
        if allowed { go(); return }
        Task { if (try? await store.requestFullAccessToEvents()) == true { store.reset(); go() } else { refused = true } }
    }
    private func go() { on = true; refused = false; keep(); look() }
    private func keep() { if !test { UserDefaults.standard.set(on, forKey: "agenda") } }
    /// The page is left. A “no” to the question from macOS stands there only once.
    func leave() { if !on { refused = false } }
    func pick(_ id: String) {
        picked.formSymmetricDifference([id]); chosen = picked
        if !test { UserDefaults.standard.set(Array(picked), forKey: "agendaCalendars") }
        look()
    }

    // ---- For the page of a class or a lab ----
    /// It may look, whether or not it also keeps quiet.
    var can: Bool { _ = asked; return allowed }
    private(set) var asked = 0
    func ask() { Task { let ok = (try? await store.requestFullAccessToEvents()) == true; if ok { store.reset() } else { MacSettings.calendars.open() }; asked += 1 } }
    var shown: [Cal] {
        if test { return Agenda.sample }; guard allowed else { return [] }
        return store.calendars(for: .event).map { c in let paint: CGColor? = c.cgColor; return Cal(id: c.calendarIdentifier, name: c.title, home: "", color: paint.map { Color(cgColor: $0) } ?? Look.ink3, mine: c.allowsContentModifications) }.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }
    /// Events of the next eight weeks that have one of these words in their name, and every event of these calendars. An event that repeats stands there with its next three times.
    func find(words: [String], in calendars: [String]) -> [Event] {
        let w = words.map { $0.trimmingCharacters(in: .whitespaces).lowercased() }.filter { $0.count > 1 }, now = Date.now; guard allowed, !w.isEmpty || !calendars.isEmpty else { return [] }
        func fits(_ name: String, _ cal: String) -> Bool { calendars.contains(cal) || w.contains { word in name.lowercased().range(of: "(?<![\\p{L}\\p{N}])\(NSRegularExpression.escapedPattern(for: word))(?![\\p{L}\\p{N}])", options: .regularExpression) != nil } }
        let all: [Event] = test ? Agenda.sampleEvents(now).filter { fits($0.event.name, $0.cal) }.map { $0.event } : store.events(matching: store.predicateForEvents(withStart: now, end: now.addingTimeInterval(56 * 86_400), calendars: nil)).filter { $0.status != .canceled && fits($0.title ?? "", $0.calendar?.calendarIdentifier ?? "") }.map { Event(id: "\($0.calendarItemIdentifier) \($0.startDate.timeIntervalSince1970)", name: $0.title ?? "", from: $0.startDate, to: $0.endDate) }
        var times: [String: Int] = [:]; return all.sorted { $0.from < $1.from }.filter { times[$0.name, default: 0] += 1; return times[$0.name]! <= 3 }
    }

    // ---- What's in the calendars ----
    private func look() { guard on else { return }; refused = !allowed; if !refused { step() } }
    /// Reads the calendars, tells the engine, and does the same again when the next event begins or ends. Several changes in a row count once.
    private func step() {
        loop?.cancel()
        loop = Task {
            try? await Task.sleep(for: .milliseconds(300))
            while !Task.isCancelled, let wait = await tell() { try? await Task.sleep(for: .seconds(wait)) }
        }
    }
    /// Returns the seconds until it has to look again, or nil if it doesn't.
    private func tell() async -> Double? {
        if on { calendars() }
        let now = Date.now, list: [Event] = on ? events(now) : []
        next = Array(list.prefix(3))
        // Events that follow each other without a break are one quiet time, with one summary at its end.
        var until = now
        for e in list where e.from <= until { until = max(until, e.to) }
        let at: Double = until > now ? (until.timeIntervalSince1970 * 1000).rounded() : 0
        if at != told {
            told = nil
            let body: [String: Any] = ["until": at > 0 ? at as Any : NSNull() as Any]
            do { try await API.call("busy", body); told = at } catch { return Task.isCancelled ? nil : 5 }
        }
        guard on else { return nil }
        let edges: [Date] = list.flatMap { [$0.from, $0.to] }.filter { $0 > now }
        return min(3600, max(0.5, (edges.min() ?? .distantFuture).timeIntervalSinceNow + 0.2))
    }
    private func calendars() {
        if test { all = Agenda.sample } else {
            all = store.calendars(for: .event).map { (c: EKCalendar) -> Cal in
                let paint: CGColor? = c.cgColor, home: EKSource? = c.source
                return Cal(id: c.calendarIdentifier, name: c.title, home: home?.title ?? "", color: paint.map { Color(cgColor: $0) } ?? Look.ink3, mine: c.allowsContentModifications)
            }.sorted { a, b in a.mine != b.mine ? a.mine : a.name.localizedStandardCompare(b.name) == .orderedAscending }
        }
        picked = chosen ?? Set(all.filter(\.mine).map(\.id))
    }
    private func events(_ now: Date) -> [Event] {
        if test { return Agenda.sampleEvents(now).filter { picked.contains($0.cal) }.map { $0.event } }
        let from = store.calendars(for: .event).filter { picked.contains($0.calendarIdentifier) }
        guard !from.isEmpty else { return [] }
        let found = store.events(matching: store.predicateForEvents(withStart: now.addingTimeInterval(-86_400), end: now.addingTimeInterval(14 * 86_400), calendars: from))
        return found.filter(Agenda.counts).map { e in Event(id: "\(e.calendarItemIdentifier) \(e.startDate.timeIntervalSince1970)", name: e.title ?? "", from: e.startDate, to: e.endDate) }.filter { $0.to > now }.sorted { $0.from < $1.from }
    }
    /// All-day events, ones that leave you free, and ones that were cancelled or that you declined don't count.
    private static func counts(_ e: EKEvent) -> Bool {
        guard !e.isAllDay, e.availability != .free, e.status != .canceled, e.endDate > e.startDate else { return false }
        let people: [EKParticipant] = e.attendees ?? []
        return !people.contains(where: { $0.isCurrentUser && $0.participantStatus == .declined })
    }

    // ---- For a hidden test run ----
    private static let sample = [Cal(id: "church", name: "Church", home: "iCloud", color: .blue, mine: true), Cal(id: "school", name: "School", home: "iCloud", color: .orange, mine: true), Cal(id: "holidays", name: "Holidays", home: "Other", color: .green, mine: false)]
    private static func sampleEvents(_ now: Date) -> [(cal: String, event: Event)] {
        let day = Calendar.current.startOfDay(for: now)
        func at(_ d: Double, _ h: Double) -> Date { day.addingTimeInterval((d * 24 + h) * 3600) }
        return [("school", Event(id: "1", name: "Thermodynamics", from: at(0, 0), to: at(1, 1))), ("church", Event(id: "2", name: "Youth group", from: at(1, 18), to: at(1, 20))), ("school", Event(id: "3", name: "Lab", from: at(2, 9), to: at(2, 11.5))), ("church", Event(id: "4", name: "Service", from: at(3, 10), to: at(3, 11.5)))]
    }
}

/// What stands about it among the quiet times in Settings.
struct AgendaRows: View {
    private static let title = "Quiet during calendar events"
    private var agenda: Agenda { .shared }
    var body: some View {
        Setting(AgendaRows.title, agenda.on && !agenda.refused ? "All-day events, ones marked as free and ones you declined don’t count" : "macOS asks once whether this app may see your calendars. What’s in them stays on this Mac") { Switch(AgendaRows.title, agenda.on) { agenda.turn($0) } }.onDisappear { agenda.leave() }
        if agenda.refused, agenda.new { Setting("macOS asks again after an update", "Until then the quiet times don’t follow your calendar") { Button("Allow Calendars…") { agenda.turn(true) }.buttonStyle(.pill) } }
        else if agenda.refused { Setting("macOS doesn’t let this app see your calendars", "Allow full access there, then come back") { Button("Open System Settings") { MacSettings.calendars.open() }.buttonStyle(.pill) } }
        else if agenda.on { calendars; coming }
    }
    private var calendars: some View {
        let several = Set(agenda.all.map(\.home)).count > 1
        return VStack(alignment: .leading, spacing: 9) {
            Text("Calendars that count").fontWeight(.medium).accessibilityAddTraits(.isHeader)
            if agenda.all.isEmpty { Text("There’s no calendar on this Mac yet. Add your account in the Calendar app.").font(.system(size: 12.5)).quiet() }
            ForEach(agenda.all) { c in
                Toggle(isOn: Binding { agenda.picked.contains(c.id) } set: { _ in agenda.pick(c.id) }) {
                    HStack(spacing: 7) { Circle().fill(c.color).frame(width: 10, height: 10).accessibilityHidden(true); Text(c.name).lineLimit(1); if several, !c.home.isEmpty { Text(c.home).font(.system(size: 12)).quiet().lineLimit(1) } }.padding(.leading, 3)
                }.toggleStyle(.checkbox)
            }
        }.padding(.horizontal, 16).padding(.vertical, 12)
    }
    private var coming: some View {
        VStack(alignment: .leading, spacing: 7) {
            Text("Next quiet events").fontWeight(.medium).accessibilityAddTraits(.isHeader)
            if agenda.next.isEmpty { Text(agenda.picked.isEmpty ? "Pick at least one calendar." : "None in the next two weeks.").font(.system(size: 12.5)).quiet() }
            ForEach(agenda.next) { e in
                HStack(spacing: 12) { Text(e.name.isEmpty ? "No title" : e.name).lineLimit(1); Spacer(minLength: 8); Text(AgendaRows.time(e)).monospacedDigit().quiet().fixedSize() }.font(.system(size: 13)).accessibilityElement(children: .combine)
            }
        }.padding(.horizontal, 16).padding(.vertical, 12)
    }
    /// “Now, until 7:30 PM”, “Tomorrow, 6:00 PM to 8:00 PM”
    private static func time(_ e: Agenda.Event) -> String {
        if e.from <= .now { return "Now, until \(Words.when(e.to))" }
        let d = Words.days(e.from), day = d == 0 ? "Today" : d == 1 ? "Tomorrow" : Words.onDay(e.from)
        return "\(day), \(Words.clock(e.from)) to \(Words.clock(e.to))"
    }
}
