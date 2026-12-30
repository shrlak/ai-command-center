// Your week: what your AIs did, for what, and where the limits went.
import Charts
import SwiftUI

struct WeekView: View {
    @Environment(Store.self) private var store
    @Environment(\.room) private var room
    @State private var back = 0
    @State private var feed = Feed("chats", "room")
    private static var calendar: Calendar { var c = Calendar.current; c.firstWeekday = 2; return c }
    private var start: Date { let c = WeekView.calendar, now = c.dateInterval(of: .weekOfYear, for: .now)?.start ?? .now; return c.date(byAdding: .weekOfYear, value: -back, to: now) ?? now }
    private var path: String { API.path("week", ["start": String(Int(start.timeIntervalSince1970 * 1000))]) }
    private var name: String { back == 0 ? "This week" : back == 1 ? "Last week" : "\(start.formatted(.dateTime.month(.abbreviated).day())) to \((WeekView.calendar.date(byAdding: .day, value: 6, to: start) ?? start).formatted(.dateTime.month(.abbreviated).day()))" }
    var body: some View {
        let d = feed.data
        VStack(alignment: .leading, spacing: 20) {
            HStack(spacing: 8) {
                Button { back += 1 } label: { Image(systemName: "chevron.left") }.buttonStyle(.round).disabled(d?["has"] == .bool(false)).help("The week before").accessibilityLabel("The week before")
                Text(name).font(.system(size: 18, weight: .semibold)).monospacedDigit().contentTransition(.opacity).accessibilityAddTraits(.isHeader)
                Button { back -= 1 } label: { Image(systemName: "chevron.right") }.buttonStyle(.round).disabled(back == 0).help("The week after").accessibilityLabel("The week after")
                Spacer()
                Menu { Button("As a PDF…") { save { t in Printed.save(t, "Week of \(Words.stampDay(start))") } }; Button("As a text file…") { save { t in Save.text(Save.name("Week of \(Words.stampDay(start))", "md"), t) } }; Button("Copy as text") { save { store.copy($0, "Week copied.") } } } label: { Label("Save", systemImage: "square.and.arrow.down").labelStyle(Tight()) }.menuStyle(.button).buttonStyle(.pill).menuIndicator(.hidden).fixedSize()
            }
            if let e = feed.error { Failed(error: e, retry: feed.load) } else if let d { page(d) } else { Waiting(rows: 6) }
        }.task(id: path) { await feed.follow(path) }
    }
    private func save(_ use: @escaping (String) -> Void) { let p = API.path("week/text", ["start": String(Int(start.timeIntervalSince1970 * 1000))]); Task { await store.attempt { use(try await API.call(p).text.str) } } }
    @ViewBuilder private func page(_ d: JSON) -> some View {
        let t = d.totals, was = t.was
        if t.answers.int == 0, t.chats.int == 0 { Empty(icon: "calendar", title: "Nothing in this week", text: "As soon as your AIs answer, you see here what they did.") { EmptyView() } }
        else {
            let facts: [(String, Int, Int?)] = [("Answers", t.answers.int, was.answers.has ? was.answers.int : nil), ("Chats", t.chats.int, was.chats.has ? was.chats.int : nil), ("Groups", t.groups.int, was.groups.has ? was.groups.int : nil), ("Files changed", t.files.int, was.files.has ? was.files.int : nil)]
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 14), count: room > 760 ? 4 : 2), spacing: 14) { ForEach(facts, id: \.0) { f in fact(f.0, f.1, f.2) } }
            if d.queue.done.int + d.queue.failed.int > 0 || d.builds.failed.int > 0 { Text(more(d)).quiet().fixedSize(horizontal: false, vertical: true) }
            if room > 900 { HStack(alignment: .top, spacing: 20) { went(d); VStack(spacing: 20) { days(d); ais(d) } } } else { days(d); went(d); ais(d) }
        }
    }
    private func more(_ d: JSON) -> String {
        var out: [String] = []; let q = d.queue
        if q.done.int > 0 { out.append("The queue finished \(Words.plural(q.done.int, "task")).") }; if q.failed.int > 0 { out.append("\(Words.plural(q.failed.int, "task")) in the queue didn’t work.") }
        if d.builds.failed.int > 0 { out.append("\(Words.plural(d.builds.failed.int, "build")) failed on GitHub.") }; return out.joined(separator: " ")
    }
    private func fact(_ name: String, _ n: Int, _ was: Int?) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(name).font(.system(size: 13, weight: .medium)).quiet(); Num(value: n, size: 34)
            Text(was.map { n == $0 ? "Same as the week before" : "\($0) the week before" } ?? " ").font(.system(size: 12)).monospacedDigit().quiet()
        }.padding(16).frame(maxWidth: .infinity, alignment: .leading).plate(20).accessibilityElement(children: .combine)
    }
    private func days(_ d: JSON) -> some View {
        Card(title: "Answers per day") {
            Chart { ForEach(d.days.list, id: \.at.double) { x in if let day = x.at.date { BarMark(x: .value("Day", day, unit: .day), y: .value("Answers", x.answers.int), width: .ratio(0.6)).foregroundStyle(Look.blue).cornerRadius(4).accessibilityLabel(day.formatted(.dateTime.weekday(.wide))).accessibilityValue(Words.plural(x.answers.int, "answer")) } } }
                .chartXAxis { AxisMarks(values: .stride(by: .day)) { _ in AxisValueLabel(format: .dateTime.weekday(.abbreviated), centered: true) } }.chartYAxis { AxisMarks(position: .trailing, values: .automatic(desiredCount: 3)) { _ in AxisGridLine().foregroundStyle(Look.line); AxisValueLabel() } }.frame(height: 150)
        }
    }
    /// What the plans were used for, the most first. The share is counted in tokens.
    private func went(_ d: JSON) -> some View {
        Card(title: "Where the limits went") {
            let list = d.projects.list
            if list.isEmpty { Text("Nothing was counted in this week.").quiet() }
            ForEach(Array(list.prefix(10).enumerated()), id: \.offset) { _, p in
                let share = (p.share.double ?? 0) * 100
                VStack(alignment: .leading, spacing: 6) {
                    HStack(alignment: .firstTextBaseline) {
                        if p["id"].has { Button(p.name.str) { store.go(.projects, p["id"].str) }.buttonStyle(.plain).fontWeight(.semibold).lineLimit(1) } else { Text(p.name.has ? p.name.str : "Everything else").fontWeight(.semibold) }
                        Spacer(); Text("\(Int(share.rounded()))%").monospacedDigit()
                    }
                    Bar(ai: "mac", left: share, height: 5)
                    Text([Words.plural(p.chats.int, "chat"), Words.plural(p.answers.int, "answer"), p.files.int > 0 ? Words.plural(p.files.int, "file") : ""].filter { !$0.isEmpty }.joined(separator: ", ")).font(.system(size: 12.5)).monospacedDigit().quiet()
                    ForEach(p.top.list.prefix(2)) { c in Button { let id = c["id"].str; store.go(c.kind.str == "group" ? .group(id) : .chat(id)) } label: { Text(c.title.str).lineLimit(1) }.buttonStyle(.wordy).font(.system(size: 12.5)) }
                }.padding(.vertical, 5)
            }
        }
    }
    private func ais(_ d: JSON) -> some View {
        Card(title: "Your AIs") { ForEach(d.ais.list, id: \.provider.str) { a in
            let ai = a.provider.str, high = a.highest, mostly = a.projects[0]
            let words = [Words.plural(a.answers.int, "answer"), "\(Words.short(a.tokens.double ?? 0)) tokens", high.has ? "\(high.label.str) at most \(Int((high.used.double ?? 0).rounded()))% used" : "", a.full.int > 0 ? "limit reached \(a.full.int == 1 ? "once" : "\(a.full.int) times")" : "", mostly["id"].has ? "mostly for “\(mostly.name.str)”" : ""].filter { !$0.isEmpty }.joined(separator: ", ")
            HStack(alignment: .top, spacing: 12) { Avatar(ai: ai, size: 34).accessibilityHidden(true); VStack(alignment: .leading, spacing: 2) { Text(Words.name(ai)).fontWeight(.semibold); Text(words).font(.system(size: 12.5)).monospacedDigit().quiet().fixedSize(horizontal: false, vertical: true) }; Spacer(minLength: 0) }.padding(.vertical, 5).accessibilityElement(children: .combine)
        } }
    }
}
