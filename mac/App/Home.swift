// Home answers two questions: do I have to do something, and am I about to run out?
import SwiftUI

/// A plate with a heading. The heading can lead somewhere.
struct Card<Content: View, Side: View>: View {
    let title: String; var count: Int?, to: Route?
    @ViewBuilder let content: Content
    @ViewBuilder let side: Side
    @Environment(Store.self) private var store
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                if let to { Button { store.go(to) } label: { HStack(spacing: 5) { head; Image(systemName: "chevron.right").font(.system(size: 11, weight: .bold)).foregroundStyle(Look.ink3) } }.buttonStyle(.plain) } else { head }
                if let count, count > 0 { Text("\(count)").font(.system(size: 13, weight: .medium)).monospacedDigit().quiet() }
                Spacer(); side
            }
            content
        }.padding(20).frame(maxWidth: .infinity, alignment: .topLeading).plate()
    }
    private var head: some View { Text(title).font(.system(size: 16, weight: .semibold)).accessibilityAddTraits(.isHeader) }
}
extension Card where Side == EmptyView { init(title: String, count: Int? = nil, to: Route? = nil, @ViewBuilder content: () -> Content) { self.init(title: title, count: count, to: to, content: content) { EmptyView() } } }

/// A page with a big heading that scrolls.
struct Page<Content: View>: View {
    let title: String; var text = "", width: CGFloat = 1180, up: (String, Route)?
    @ViewBuilder let content: Content
    @Environment(Store.self) private var store
    var body: some View {
        ScrollView { VStack(alignment: .leading, spacing: 22) {
            VStack(alignment: .leading, spacing: 6) {
                if let up { Button { store.go(up.1) } label: { Label(up.0, systemImage: "chevron.left").labelStyle(Tight()) }.buttonStyle(.wordy) }
                Text(title).font(.system(size: 32, weight: .bold)).kerning(-0.6).accessibilityAddTraits(.isHeader); if !text.isEmpty { Text(text).font(.system(size: 16)).quiet().fixedSize(horizontal: false, vertical: true).frame(maxWidth: 760, alignment: .leading) }
            }
            content
        }.padding(.horizontal, 30).padding(.top, 16).padding(.bottom, 40).frame(maxWidth: width, alignment: .leading).frame(maxWidth: .infinity) }.scrollContentBackground(.hidden)
    }
}
/// One row on a card: a face, a title, a line below, and what stands at the end.
struct Line<Face: View, End: View>: View {
    let title: String; var text = "", lines = 1; let run: () -> Void
    @ViewBuilder let face: Face
    @ViewBuilder let end: End
    var body: some View {
        Button(action: run) { HStack(alignment: .center, spacing: 12) { face; VStack(alignment: .leading, spacing: 2) { Text(title).fontWeight(.semibold).lineLimit(1); if !text.isEmpty { Text(text).font(.system(size: 12.5)).quiet().lineLimit(lines).multilineTextAlignment(.leading) } }; Spacer(minLength: 6); end }.padding(.vertical, 8).padding(.horizontal, 10) }.buttonStyle(RowStyle()).padding(.horizontal, -10)
    }
}
struct Clock: View { let at: Date?; var color = Look.ink3; var body: some View { TimelineView(.everyMinute) { _ in Text(Words.ago(at)).font(.system(size: 12)).monospacedDigit().foregroundStyle(color).lineLimit(1).fixedSize() } } }
struct ChatLine: View { let c: JSON; var body: some View { Line(title: c.title.str, text: Mark.plain(c.lastText.str), lines: 2) { Store.shared.go(.chat(c["id"].str)) } face: { Avatar(ai: Words.face(c), size: 34) } end: { Clock(at: c.updatedAt.date) }.contextMenu { OpenApart(hash: Route.chat(c["id"].str).hash) } } }

struct HomePage: View {
    @Environment(Store.self) private var store
    @State private var waiting = Feed("chats")
    @State private var rooms = Feed("rooms", "room", "room-message")
    @State private var usage = Feed("chats", "room-message")
    @State private var seats: [JSON]?
    private static let count = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"]
    private func word(_ n: Int) -> String { n < 10 ? HomePage.count[n] : String(n) }

    var body: some View {
        let s = store.s, setup = seats ?? s.setup.seats.list, names = (setup.isEmpty ? Store.order : setup.map(\.provider.str)).map(Words.name), head = headline
        GeometryReader { g in
            let wide = g.size.width > 940
            ScrollView { VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(head.title).font(.system(size: 34, weight: .bold)).kerning(-0.8).contentTransition(.opacity).accessibilityAddTraits(.isHeader); Text(head.text).font(.system(size: 16)).quiet().fixedSize(horizontal: false, vertical: true)
                    if s.demo.isTrue { Label("Sample data. The AIs here are stand-ins, not your accounts.", systemImage: "info.circle").font(.system(size: 13)).quiet().padding(.top, 4) }
                }
                Cluster(width: min(1180, g.size.width) - 60)
                if wide { HStack(alignment: .top, spacing: 20) { inbox.frame(maxWidth: .infinity); VStack(spacing: 20) { now; groups(names) }.frame(width: max(330, (min(1180, g.size.width) - 80) * 0.4)) } } else { inbox; now; groups(names) }
                Card(title: "Tokens per day", to: Route(.usage)) { if let e = usage.error { Failed(error: e, retry: usage.load) } else if let d = usage.data { DayChart(days: d.days.list, height: 150) } else { Color.clear.frame(height: 150) } }
                projects(s, two: wide)
            }.padding(.horizontal, 30).padding(.top, 14).padding(.bottom, 120).frame(maxWidth: 1180).frame(maxWidth: .infinity) }.scrollContentBackground(.hidden)
        }
        .overlay(alignment: .bottom) {
            Composer(placeholder: "Message \(Words.list(names))", draft: "home", ais: setup.map(\.provider.str)) { text, files in
                let from = store.s.setup.has ? store.s.setup : try await API.call("state").setup
                var body = from.any as? [String: Any] ?? [:]; if let seats { body["seats"] = seats.map(\.any) }; body["text"] = text; body["files"] = files
                store.go(.group(try await API.call("rooms", body)["id"].str))
            } tools: { ModelMenu(who: Who.seats(setup)) { ai, choice in seats = setup.map { $0.provider.str == ai ? $0.with(choice) : $0 } } }
                .frame(maxWidth: 780).padding(.horizontal, 30).padding(.bottom, 20).padding(.top, 26).frame(maxWidth: .infinity).background { LinearGradient(colors: [Look.bg.opacity(0), Look.bg], startPoint: .top, endPoint: .bottom).ignoresSafeArea() }
        }
        .task { await waiting.follow("chats?status=waiting&limit=4") }.task { await rooms.follow("rooms") }.task { await usage.follow("usage?days=14") }.modifier(TakesFiles())
    }
    private var inbox: some View {
        Card(title: "Your turn", to: Route(.chats, nil, ["show": "waiting"])) {
            if let e = waiting.error { Failed(error: e, retry: waiting.load) } else if let d = waiting.data {
                if d.chats.list.isEmpty { Text(store.s.counts.all.int > 0 ? "No one needs an answer from you." : "When an AI stops and waits for your answer, the chat shows up here.").quiet() }
                VStack(spacing: 6) { ForEach(d.chats.list) { c in Note(c: c).transition(.opacity.combined(with: .move(edge: .top))) } }.animation(.spring(duration: 0.45), value: d.chats.list.map(\.id))
            } else { Waiting() }
        } side: { Button("Since yesterday") { store.go(.home, "today") }.buttonStyle(.wordy) }
    }
    private var now: some View {
        Card(title: "Working now") {
            let all = store.l.sessions.list
            if all.isEmpty { Text("Nothing is running. Start something below.").quiet() }
            VStack(spacing: 2) { ForEach(all) { w in
                Button { store.go(w.route) } label: { HStack(spacing: 12) { SessionFace(s: w); VStack(alignment: .leading, spacing: 3) { Text(w.title.str).fontWeight(.semibold).lineLimit(1)
                    if w.tasks.has { Bar(ai: w.providers[0].string ?? "claude", left: (w.tasks.done.double ?? 0) / max(1, w.tasks.total.double ?? 1) * 100, height: 5); Text("\(w.tasks.done.int) of \(w.tasks.total.int) steps done").font(.system(size: 12)).monospacedDigit().quiet() } else { Text(w.detail.has ? w.detail.str : "Working").font(.system(size: 12.5)).quiet().lineLimit(1) }
                    if w.doing.has { Text(w.doing.str).font(.system(size: 12)).foregroundStyle(Look.ink3).lineLimit(1) } }; Spacer(minLength: 0); if !w.tasks.has { Dots(ai: w.providers[0].string ?? "claude") } }.padding(.vertical, 8).padding(.horizontal, 10) }.buttonStyle(RowStyle()).padding(.horizontal, -10)
            } }
        }
    }
    private func groups(_ names: [String]) -> some View {
        Card(title: "Groups", to: Route(.groups)) {
            if let r = rooms.data { if r.list.isEmpty { Text("Give \(Words.list(names)) something to work on together.").quiet() }; VStack(spacing: 2) { ForEach(r.list.prefix(2)) { r in Line(title: r.title.str, text: Rooms.line(r)) { store.go(.group(r["id"].str)) } face: { GroupAvatar(ais: r.seats.list.map(\.provider.str), size: 40) } end: { EmptyView() } } } } else { Waiting(rows: 2) }
        }
    }
    private func projects(_ s: JSON, two: Bool) -> some View {
        Card(title: "Projects", to: Route(.projects)) {
            if !s.projects.list.isEmpty { LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 24), count: two ? 2 : 1), spacing: 2) { ForEach(s.projects.list.prefix(4)) { p in Line(title: p.name.str, text: Projects.facts(p)) { store.go(.projects, p["id"].str) } face: { ProjectIcon(p: p) } end: { EmptyView() } } } }
            else if s.has { Text("Folders and repositories show up here once an AI works in them.").quiet(); Button("Add project") { store.go(.projects, nil, ["add": "1"]) }.buttonStyle(.pill) } else { Waiting(rows: 2) }
        }
    }
    /// Two sentences that say it all.
    private var headline: (title: String, text: String) {
        let l = store.l; guard l.has else { return (" ", " ") }
        let n = l.waiting.int, w = l.working.int, first = l.sessions[0], all = store.plans, known = all.filter { l.limits[$0].now.has }; var t: [String] = []
        if w > 0 { t.append(w == 1 ? "\(first.kind.str == "group" ? "Your group is" : "\(first.providers[0].string.map(Words.name) ?? "One") is") working on \(n > 0 ? "one more" : "something")." : "\(word(w)) \(n > 0 ? "more " : "")are in progress.") }
        let limits = known.flatMap { a in [l.limits[a].short, l.limits[a].long].filter(\.has).map { (a, $0) } }, low = limits.min { $0.1.left.double ?? 0 < $1.1.left.double ?? 0 }
        let early = known.compactMap { a in Words.ending(l.limits[a]).map { (a, $0) } }.min { $0.1.runsOutAt.double! < $1.1.runsOutAt.double! }, tight = early ?? (low.map { $0.1.left.int < 25 } == true ? low : nil)
        func window(_ w: JSON) -> String { let t = Words.windowTitle(w.label.str); return t == "Weekly" ? "week" : "\(t) limit" }
        if let e = early, let pace = Words.pace(e.1), let low, low.1.left.int > 0 { t.append(pace.replacingOccurrences(of: " it ", with: " \(Words.name(e.0))’s \(window(e.1)) ") + ".") }
        else if let low { let left = low.1.left.int; t.append(left <= 0 ? "\(Words.name(low.0))’s limit is used up\(low.1.resetsAt.date.map { " until \(Words.when($0))" } ?? "")." : left < 50 ? "Your tightest limit is \(Words.name(low.0))’s \(window(low.1)), with \(left)% left." : known.count == all.count ? "All \(word(all.count).lowercased()) plans have plenty left." : "\(Words.list(known.map(Words.name))) \(known.count == 1 ? "has" : "have") plenty left.") }
        if let tight, let o = Words.roomiest(l.limits, not: tight.0) { t.append("\(Words.name(o.ai)) has the most left, \(o.left)%.") }
        return (n > 0 ? "\(word(n)) new \(n == 1 ? "reply" : "replies")" : w > 0 ? "Everyone’s working" : store.s.counts.all.double == 0 ? "Let’s connect your AIs" : "You’re all caught up", t.joined(separator: " "))
    }
}
extension JSON { func with(_ patch: [String: String]) -> JSON { var o = fields; for (k, v) in patch { o[k] = .string(v) }; return .object(o) } }

/// A chat that waits for you, with what was said last as a bubble.
private struct Note: View {
    let c: JSON
    var body: some View {
        Button { Store.shared.go(.chat(c["id"].str)) } label: { HStack(alignment: .bottom, spacing: 10) {
            Avatar(ai: Words.face(c), size: 32)
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 7) { if c.unread.isTrue { Circle().fill(Look.blue).frame(width: 8, height: 8).accessibilityLabel("New") }; Text(c.title.str).fontWeight(.semibold).lineLimit(1); Spacer(minLength: 8); Clock(at: c.updatedAt.date) }
                Text(Mark.plain(c.lastText.str)).lineLimit(2).multilineTextAlignment(.leading).padding(.horizontal, 13).padding(.vertical, 8).background(Look.bubble, in: UnevenRoundedRectangle(topLeadingRadius: 17, bottomLeadingRadius: 5, bottomTrailingRadius: 17, topTrailingRadius: 17, style: .continuous))
            }
        }.padding(.vertical, 8).padding(.horizontal, 10) }.buttonStyle(RowStyle()).padding(.horizontal, -10)
    }
}

/// The black glass: every plan, and this Mac.
struct Cluster: View {
    let width: CGFloat
    @Environment(Store.self) private var store
    var body: some View {
        VStack(spacing: 0) {
            if width > 800 { HStack(alignment: .top, spacing: 0) { ForEach(Store.order, id: \.self) { Dial(ai: $0) } } } else { Grid { GridRow { Dial(ai: "claude"); Dial(ai: "chatgpt") }; GridRow { Dial(ai: "gemini"); Dial(ai: "grok") } } }
            Rectangle().fill(.white.opacity(0.09)).frame(height: 0.75).padding(.horizontal, 22)
            Button { store.go(.usage, "mac") } label: { MacRow() }.buttonStyle(RowStyle(radius: 26))
        }.foregroundStyle(Look.ink).slab(30)
    }
}
/// A view of its own, because a new reading comes every second or two and only this has to be drawn again for it.
private struct MacRow: View {
    @Environment(Store.self) private var store
    var body: some View {
        let m = store.now.memory, level = m.level.str
        HStack(spacing: 24) {
            VStack(alignment: .leading, spacing: 3) { Text(store.macName).fontWeight(.semibold); if !level.isEmpty { Text("Pressure \(Words.levels[level] ?? level)").font(.system(size: 12.5)).foregroundStyle(level == "normal" ? Look.ink2 : Look.level(level)) } }
            Trace(points: store.series("pressure"), color: Look.level(level)).frame(height: 44).frame(maxWidth: .infinity)
            VStack(alignment: .trailing, spacing: 3) { if m.used.has { Text("\(Words.gb(m.used.double)) of \(Int((m.total.double ?? 0) / 1_073_741_824)) GB used").monospacedDigit() }; Flow() }
        }.padding(.horizontal, 26).padding(.vertical, 15)
    }
}
private struct Dial: View {
    let ai: String
    @Environment(Store.self) private var store
    var body: some View {
        let p = store.ai(ai), w = Words.windows(p.limits), main = w.short ?? w.long, st = p.status.state.str, tool = p.tool.str, week = w.short == nil && w.long.map { Words.windowTitle($0.label.str) == "Weekly" } == true
        let setup = ["missing": "\(tool) isn’t installed yet", "signed-out": "\(tool) isn’t signed in yet", "outdated": p.status.updating.isTrue ? "\(tool) is being updated" : "\(tool) needs an update", "error": "\(tool) didn’t start"][st]
        Button { store.go(setup != nil ? Route(.settings, "ais") : Route(.usage, ai)) } label: { VStack(spacing: 16) {
            HStack(spacing: 18) {
                Gauge(ai: ai, left: main?.left.double, size: 96, busy: store.busy.contains(ai))
                VStack(alignment: .leading, spacing: 1) {
                    Text(Words.name(ai)).fontWeight(.semibold)
                    if let setup { Text(setup).font(.system(size: 12.5)).quiet(); Text("Set up").foregroundStyle(Look.blueText).padding(.top, 3) }
                    else if let main { HStack(alignment: .firstTextBaseline, spacing: 2) { Num(value: main.left.int, size: 42); Text("%").font(.system(size: 19, weight: .light)).quiet(); if main.left.int < 15 { Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 14)).foregroundStyle(Look.amber).accessibilityLabel("Low") } }
                        Text((main.leftText.string ?? "left") + (week ? " this week" : main.resetsAt.date.map { " until \(Words.when($0))" } ?? "")).font(.system(size: 12.5)).quiet().lineLimit(2).fixedSize(horizontal: false, vertical: true) }
                    else { Text(st == "checking" || st.isEmpty ? "Checking your plan" : ai == "grok" ? "Limit not known right now" : "Shows after your first message").font(.system(size: 12.5)).quiet() }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
            if setup == nil { VStack(spacing: 6) {
                if w.short != nil, let long = w.long { Bar(ai: ai, left: long.left.double ?? 0, height: 5); HStack { Text("Week"); Spacer(); Text("\(long.left.int)% left" + (long.resetsAt.date.map { ", resets \(Words.onDay($0))" } ?? "")).monospacedDigit() } }
                else if week, let r = w.long?.resetsAt.date { HStack { Text("Resets \(Words.onDay(r))"); Spacer() } }
            }.font(.system(size: 12)).quiet() }
        }.padding(22).frame(maxWidth: .infinity, minHeight: 190, alignment: .top) }.buttonStyle(RowStyle(radius: 26)).accessibilityElement(children: .ignore).accessibilityLabel("\(Words.name(ai)): \(main.map { "\($0.left.int)% left" } ?? setup ?? "limit not known yet")\(store.busy.contains(ai) ? ", working now" : "")").accessibilityAddTraits(.isButton)
    }
}

/// Since yesterday: what waits for you, what got done, and what comes next.
struct TodayPage: View {
    @Environment(Store.self) private var store
    @Environment(\.room) private var room
    @State private var feed = Feed("chats", "rooms", "room", "schedule", "queue", "reminders", "limits")
    var body: some View {
        let d = feed.data, done = (d?.done.list.count ?? 0) + (d?.groups.list.count ?? 0), n = d?.waiting.list.count ?? 0, w = d?.working.int ?? 0, b = d?.builds.list.count ?? 0
        let quiet = d.map { $0.tasks.list.isEmpty && $0.reminders.list.isEmpty && $0.queue.items.list.isEmpty } ?? true
        let parts = [n > 0 ? "\(Words.plural(n, "chat")) \(n == 1 ? "waits" : "wait") for you" : nil, done > 0 ? "\(done) got an answer" : nil, w > 0 ? "\(w) \(w == 1 ? "is" : "are") still at work" : nil, b > 0 ? "\(Words.plural(b, "build")) failed" : nil].compactMap(\.self), all = Words.list(parts)
        Page(title: "Since yesterday", text: d == nil ? "" : parts.isEmpty ? quiet ? "Nothing has happened yet." : "No news from your chats." : all.prefix(1).uppercased() + all.dropFirst() + ".", up: ("Home", Route(.home))) {
            if let e = feed.error { Failed(error: e, retry: feed.load) } else if let d {
                if parts.isEmpty && quiet { Empty(icon: "checkmark", title: "A quiet day", text: "As soon as an AI answers or a group finishes, it shows up here.") { Button("New group") { store.go(.groups, "new") }.buttonStyle(.pill) } }
                else if room > 900 { HStack(alignment: .top, spacing: 20) { left(d); right(d).frame(width: max(330, (min(1180, room) - 80) * 0.4)) } } else { VStack(spacing: 20) { left(d); right(d) } }
            } else { Waiting(rows: 6) }
        }.task { await feed.follow("today") }
    }
    private func left(_ d: JSON) -> some View { VStack(spacing: 20) {
        Card(title: "Waits for you", count: d.waiting.list.count) { if d.waiting.list.isEmpty { Text("Nothing. You’re all caught up.").quiet() }; ForEach(d.waiting.list) { ChatLine(c: $0) } }
        if !d.groups.list.isEmpty { Card(title: "Groups", count: d.groups.list.count) { ForEach(d.groups.list) { r in Line(title: r.title.str, text: Rooms.line(r), lines: 2) { store.go(.group(r["id"].str)) } face: { GroupAvatar(ais: r.seats.list.map(\.provider.str), size: 34) } end: { Clock(at: r.updatedAt.date) } } } }
        if !d.done.list.isEmpty { Card(title: "Got an answer", count: d.done.list.count) { ForEach(d.done.list.prefix(40)) { ChatLine(c: $0) }; if d.done.list.count > 40 { Button("See all chats") { store.go(.chats) }.buttonStyle(.wordy) } } }
    } }
    private func right(_ d: JSON) -> some View { VStack(spacing: 20) {
        if !d.reminders.list.isEmpty { Card(title: "Reminders", count: d.reminders.list.count) { ForEach(d.reminders.list) { r in Line(title: r.title.str, text: r.note.has ? r.note.str : r.at.date.map { Words.nextTime($0).prefix(1).uppercased() + Words.nextTime($0).dropFirst() } ?? "", lines: 2) { if let to = Route(r["hash"].str) { store.go(to) } } face: { Image(systemName: "bell").font(.system(size: 15)).foregroundStyle(Look.ink2).frame(width: 34, height: 34).background(Look.fill, in: Circle()) } end: { Clock(at: r.at.date) } } } }
        if !d.queue.items.list.isEmpty { Card(title: "From the queue", count: d.queue.items.list.count, to: Route(.groups, "queue")) { ForEach(d.queue.items.list) { q in Line(title: q.title.str, text: q.state.str == "done" ? "Done" : q.state.str == "failed" ? "Didn’t work" : "Stopped") { store.go(q.room.has ? .group(q.room.str) : Route(.groups, "queue")) } face: { Image(systemName: q.state.str == "done" ? "checkmark" : "exclamationmark").font(.system(size: 14, weight: .semibold)).foregroundStyle(q.state.str == "done" ? Look.blue : Look.amber).frame(width: 34, height: 34).background(Look.fill, in: Circle()) } end: { EmptyView() } } } }
        if !d.builds.list.isEmpty { Card(title: "Failed on GitHub", count: d.builds.list.count) { ForEach(d.builds.list, id: \.url.str) { b in Line(title: b.name.str, text: "\(b.repo.str): \(b.title.str)", lines: 2) { URL(string: b.url.str).map { _ = NSWorkspace.shared.open($0) } } face: { Image("github").resizable().scaledToFit().frame(width: 28, height: 28) } end: { Clock(at: b.at.date) } } } }
        if !d.tasks.list.isEmpty { Card(title: "Coming up", count: d.tasks.list.count) { ForEach(d.tasks.list) { t in Line(title: t.title.str, text: t.missedAt.has ? "Didn’t start. You can start it now." : "Starts \(t.nextAt.date.map(Words.nextTime) ?? "soon")") { store.go(.groups, "scheduled") } face: { GroupAvatar(ais: t.setup.seats.list.map(\.provider.str), size: 34) } end: { EmptyView() } } } }
        Card(title: "Your plans") { ForEach(d.usage.list) { u in Line(title: Words.name(u["id"].str), text: u.replies.int > 0 ? "\(Words.plural(u.replies.int, "reply", "replies")), \(Words.short(u.tokens.double ?? 0)) tokens" : "Not used") { store.go(.usage, u["id"].str) } face: { Avatar(ai: u["id"].str, size: 34).accessibilityHidden(true) } end: { if let m = u.limits.list.compactMap(\.left.double).min() { Text("\(Int(m))% left").monospacedDigit().quiet() } } } }
    } }
}
extension Words {
    /// "today at 8:05 AM", "tomorrow at 9:00 AM", "on Sunday at 9:00 AM"
    static func nextTime(_ t: Date) -> String { days(t) == 0 ? "today at \(clock(t))" : atTime(t) }
}
