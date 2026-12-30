// How much of every plan is left, how many tokens each day took, and how this Mac is doing.
import SwiftUI

struct UsagePage: View {
    @Environment(Store.self) private var store
    @Environment(\.room) private var room
    @State private var feed = Feed("chats", "room-message")
    @State private var days = 14
    @State private var table = false
    /// The AIs in use here. The others come in once their tool is installed or one of their chats is here.
    private var ais: [String] { store.ais }
    private var only: String? { store.route.id.flatMap { ais.contains($0) ? $0 : nil } }
    private var shown: [String] { only.map { [$0] } ?? ais }

    var body: some View {
        Page(title: "Usage") {
            tabs
            if store.route.id == "mac" {
                MacPane()
                Text("Memory in use counts apps, system and compressed memory, as Activity Monitor does. Cached files give way when an app needs the space.").quiet().fixedSize(horizontal: false, vertical: true)
            } else if store.route.id == "week" { WeekView() } else { plans; tokens; byModel }
        }.task(id: days) { await feed.follow("usage?days=\(days)") }
    }

    private var tabs: some View {
        let value: String = ["mac", "week"].contains(store.route.id ?? "") ? store.route.id! : only ?? "all"
        var options: [Choice<String>] = [Choice("all", "All AIs")]
        for a in ais { options.append(Choice(a, Words.name(a), ai: a)) }
        options.append(Choice("week", "Your week", icon: "calendar")); options.append(Choice("mac", store.macName, icon: "laptopcomputer"))
        let row = Segments("Usage of", value, options) { v in store.go(.usage, v == "all" ? nil : v) }
        // In a narrow window the row scrolls, and the chosen one comes into view.
        return ViewThatFits(in: .horizontal) { row; ScrollViewReader { r in ScrollView(.horizontal, showsIndicators: false) { row }.onChange(of: value, initial: true) { r.scrollTo(value, anchor: .center) } } }
    }

    // ---- Plans ----
    @ViewBuilder private var plans: some View {
        if let only {
            if room > 940 { HStack(alignment: .top, spacing: 20) { card(only, big: true); facts(only) }.fixedSize(horizontal: false, vertical: true) } else { card(only, big: true); facts(only) }
        } else {
            let n = room <= 940 ? 1 : ais.count > 3 && room <= 1180 ? 2 : ais.count, gap: CGFloat = n > 3 ? 14 : room < 1070 ? 12 : 20
            let rows: [[String]] = stride(from: 0, to: ais.count, by: max(1, n)).map { Array(ais[$0..<min($0 + max(1, n), ais.count)]) }
            VStack(spacing: gap) { ForEach(rows, id: \.self) { row in HStack(alignment: .top, spacing: gap) { ForEach(row, id: \.self) { card($0, big: false) } }.fixedSize(horizontal: false, vertical: true) } }
        }
    }
    @ViewBuilder private func card(_ ai: String, big: Bool) -> some View {
        if store.s.has { PlanCard(ai: ai, big: big).id(ai) } else { Color.clear.frame(maxWidth: .infinity, minHeight: 150).slab() }
    }
    @ViewBuilder private func facts(_ ai: String) -> some View {
        if store.s.has {
            let p = store.ai(ai), st = p.status, plan = store.settings.plans[ai]
            Card(title: "Plan") {
                VStack(spacing: 9) {
                    fact("Plan") { Text(st.plan.has ? st.plan.str : plan.name.str) }
                    fact("Price") { if let n = plan.price.double { Text("\(UsagePage.money(n)) a month") } else { Button("Add price") { store.go(.settings, "ais") }.buttonStyle(.wordy) } }
                    fact("Renews") { if plan.renewsOn.int > 0 { Text(UsagePage.renewal(plan.renewsOn.int)) } else { Button("Add date") { store.go(.settings, "ais") }.buttonStyle(.wordy) } }
                    fact("Signed in as") { Text(st.account.has ? st.account.str : st.state.str == "ready" ? "Not reported" : "Not signed in").textSelection(.enabled) }
                    fact("Runs through") { Text("\(p.tool.str) \(st.version.str)") }
                }
                Text(UsagePage.covers[ai] ?? "").quiet().fixedSize(horizontal: false, vertical: true).padding(.top, 4)
                Button { Out.open(Words.sites[ai] ?? "") } label: { Label("Open \(Words.name(ai))", systemImage: "arrow.up.right.square") }.buttonStyle(.pill).help(Words.sites[ai] ?? "").accessibilityAddTraits(.isLink).padding(.top, 4)
                Spacer(minLength: 0)
            }
        }
    }
    private func fact<V: View>(_ name: String, @ViewBuilder _ value: () -> V) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 18) { Text(name).quiet(); Spacer(minLength: 0); value().multilineTextAlignment(.trailing) }.accessibilityElement(children: .contain)
    }
    private static let covers = [
        "claude": "This limit covers claude.ai, the Claude apps and Claude Code together.",
        "chatgpt": "This is the Codex limit of your plan. OpenAI doesn’t publish how many messages are left on chatgpt.com.",
        "gemini": "This is the Antigravity limit of your plan. Google doesn’t publish how much is left in the Gemini app.",
        "grok": "This limit covers grok.com, the Grok apps and Grok Build together.",
    ]
    private static func money(_ n: Double) -> String { n.formatted(.currency(code: "USD").precision(.fractionLength(n == n.rounded() ? 0 : 2))) }
    /// The next time this day of the month comes. In a shorter month it's the last day.
    private static func renewal(_ day: Int) -> String {
        let c = Calendar.current, today = c.startOfDay(for: .now), first = c.date(from: c.dateComponents([.year, .month], from: today)) ?? today
        func at(_ month: Date) -> Date { let n = c.range(of: .day, in: .month, for: month)?.count ?? 28; return c.date(byAdding: .day, value: min(day, n) - 1, to: month) ?? month }
        let this = at(first), next = c.date(byAdding: .month, value: 1, to: first).map { at($0) } ?? this
        return (this < today ? next : this).formatted(.dateTime.month(.wide).day())
    }

    // ---- Tokens ----
    private func total(_ d: JSON) -> Double { shown.reduce(0.0) { $0 + (d[$1].double ?? 0) } }
    private var tokens: some View {
        let list: [JSON] = feed.data?.days.list ?? [], sum: Double = list.reduce(0.0) { $0 + total($1) }, today: Double = list.last.map { total($0) } ?? 0
        return Card(title: "Tokens per day") {
            HStack(alignment: .firstTextBaseline, spacing: 10) { Text(feed.data == nil ? " " : Words.short(sum)).font(.system(size: 34, weight: .light)).kerning(-1.1); if feed.data != nil { Text("in \(days) days, \(Words.short(today)) today").quiet() } }.monospacedDigit().accessibilityElement(children: .combine)
            if let e = feed.error { Failed(error: e, retry: feed.load) }
            else if feed.data == nil { RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Look.fill).frame(height: 210).phaseAnimator([1, 0.5]) { v, o in v.opacity(o) } animation: { _ in .easeInOut(duration: 0.9) }.accessibilityLabel("Loading") }
            else if table { DayTable(days: list, only: only) } else { DayChart(days: list, height: 210, only: only) }
        } side: {
            HStack(spacing: 14) {
                Segments("Period", $days, [Choice(7, "7 days"), Choice(14, "14 days"), Choice(30, "30 days")])
                Button(table ? "Show chart" : "Show table") { table.toggle() }.buttonStyle(.wordy).accessibilityAddTraits(table ? .isSelected : [])
            }
        }
    }

    // ---- Models ----
    private struct Used: Identifiable { let id: String, ai: String, name: String, source: String; var replies = 0.0, input = 0.0, cached = 0.0, output = 0.0 }
    /// Models under the names that their menus use. One that was noted with and without its date is one row.
    private func rows(_ all: [JSON]) -> [Used] {
        var out: [Used] = []
        for m in all {
            let ai = m.provider.str; if let only, ai != only { continue }
            let plain = Pick.readable(m.model.string); var name = plain.isEmpty ? "Usual model" : plain
            if let hit = Pick.find(store.ai(ai).status.models.list, m.model.string) { let level = Pick.levelName(hit.level); name = level.isEmpty ? hit.m.name.str : "\(hit.m.name.str) \(level)" }
            let id = "\(ai),\(name),\(m.source.str)", i: Int
            if let at = out.firstIndex(where: { $0.id == id }) { i = at } else { i = out.count; out.append(Used(id: id, ai: ai, name: name, source: m.source.str)) }
            out[i].replies += m.replies.double ?? 0; out[i].input += m.input.double ?? 0; out[i].cached += m.cached.double ?? 0; out[i].output += m.output.double ?? 0
        }
        return out
    }
    private static func from(_ source: String) -> String { source == "app" ? "Chats in this app" : source == "group-chat" ? "Group chats" : Words.sources[source] ?? source }
    @ViewBuilder private var byModel: some View {
        let all = rows(feed.data?.models.list ?? []), wide = room > 830
        if !all.isEmpty {
            Card(title: "By model") {
                Grid(alignment: .trailing, horizontalSpacing: 26, verticalSpacing: 8) {
                    GridRow { Text("Model").frame(maxWidth: .infinity, alignment: .leading); if wide { Text("Used in").gridColumnAlignment(.leading) }; Text("Replies"); if wide { Text("Read"); Text("Reread from cache") }; Text("Written") }.fontWeight(.semibold).quiet()
                    ForEach(all) { m in
                        Divider().gridCellUnsizedAxes(.horizontal)
                        GridRow {
                            HStack(spacing: 8) { Avatar(ai: m.ai, size: 21); Text(m.name) }.frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .combine)
                            if wide { Text(UsagePage.from(m.source)) }
                            Text(Int(m.replies), format: .number)
                            if wide { Text(Words.short(m.input)); Text(Words.short(m.cached)) }
                            Text(Words.short(m.output))
                        }.monospacedDigit()
                    }
                }.font(.system(size: 13))
                Text("Counted on this computer, from the coding tools and the chats in this app. Chats on the websites aren’t included.").quiet().fixedSize(horizontal: false, vertical: true).padding(.top, 4)
            }
        }
    }
}

/// One plan on black glass: the limit that counts as a ring, the others as bars, and when it was asked last.
private struct PlanCard: View {
    let ai: String, big: Bool
    @Environment(Store.self) private var store
    @State private var busy = false
    @State private var error: String?
    var body: some View {
        let p = store.ai(ai), limits = p.limits.list, main = limits.first(where: { !$0.expired.isTrue && $0.left.double != nil })
        VStack(alignment: .leading, spacing: 16) {
            head(p, main, limits.count)
            if let main, let pace = Words.pace(main) { Label(pace, systemImage: "clock").labelStyle(Tight()).font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true) }
            if let trouble = trouble(p) { setUp(p, trouble); Spacer(minLength: 0) } else {
                ForEach(limits.filter { $0 != main && (big || !$0.key.str.hasPrefix("other:")) }) { l in limit(l, title(l, limits.count)) }
                if limits.isEmpty { none(p) }
                Spacer(minLength: 0); foot(limits.first)
            }
            if let error { ErrorText(error) }
        }.padding(big ? 24 : 20).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).foregroundStyle(Look.ink).slab(30).accessibilityElement(children: .contain).accessibilityLabel(Words.name(ai))
    }
    private func title(_ l: JSON, _ count: Int) -> String { let t = l.label.str; return count > 2 || t.count < 12 ? t : Words.windowTitle(t) }

    private func head(_ p: JSON, _ main: JSON?, _ count: Int) -> some View {
        let own = store.settings.plans[ai].name, plan: String = p.status.plan.has ? p.status.plan.str : own.has ? own.str : p.plan.str
        return HStack(spacing: big ? 20 : 15) {
            Gauge(ai: ai, left: main?.left.double, size: big ? 112 : 92, busy: store.busy.contains(ai)).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(plan).font(.system(size: 15.5, weight: .semibold)).accessibilityAddTraits(.isHeader)
                if let main {
                    HStack(alignment: .firstTextBaseline, spacing: 2) { Num(value: main.left.int, size: 42); Text("%").font(.system(size: 19, weight: .light)).quiet() }.accessibilityElement(children: .ignore).accessibilityLabel("\(main.left.int)%")
                    Text("\(title(main, count)) limit" + (main.resetsAt.date.map { ", until \(Words.when($0))" } ?? "")).font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true)
                } else { Text(p.tool.str).font(.system(size: 12.5)).quiet() }
            }.frame(maxWidth: .infinity, alignment: .leading)
        }.frame(minHeight: 100)
    }
    private func limit(_ l: JSON, _ title: String) -> some View {
        let on = !l.expired.isTrue, left = l.left.double
        return VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 10) { Text(title).fontWeight(.medium); Spacer(minLength: 0); Text(!on ? "Reset since the last check" : left != nil ? "\(l.left.int)% left" : l.leftText.str).monospacedDigit().multilineTextAlignment(.trailing) }
            if on, let left { Bar(ai: ai, left: left).accessibilityHidden(true) }
            if on, let t = l.resetsAt.date { Text("Resets \(Words.when(t))").font(.system(size: 12.5)).quiet() }
            if on, let pace = Words.pace(l) { Text(pace).font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true) }
        }.accessibilityElement(children: .combine)
    }

    /// Why this plan can't be read, if the tool isn't there or not ready.
    private func trouble(_ p: JSON) -> String? {
        let tool = p.tool.str, st = p.status
        switch st.state.str {
        case "missing": return "\(tool) isn’t installed on this computer yet."
        case "signed-out": return "\(tool) isn’t signed in."
        case "outdated": return "\(tool) \(st.version.str) is too old for this app\(st.updating.has ? " and is being updated" : "")."
        case "error": return "\(tool) didn’t start: \(st.detail.str)"
        default: return nil
        }
    }
    @ViewBuilder private func setUp(_ p: JSON, _ text: String) -> some View {
        let old = p.status.state.str == "outdated"
        Text(text).fixedSize(horizontal: false, vertical: true)
        Button(!old ? "Set up \(p.tool.str)" : p.status.updating.has ? "See how it’s going" : "Update it") { store.go(.settings, old ? "updates" : "ais") }.buttonStyle(.pill)
    }
    @ViewBuilder private func none(_ p: JSON) -> some View {
        let checking = p.status.state.str == "checking"
        Text(checking ? "Checking." : p.status.limitsError.has ? p.status.limitsError.str : "No limits reported yet.").quiet().fixedSize(horizontal: false, vertical: true)
        if ai == "claude", !checking { Button("Find out with one tiny message") { check(send: true) }.buttonStyle(.wordy).disabled(busy) }
    }
    private func foot(_ seen: JSON?) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            if let seen { TimelineView(.everyMinute) { _ in Text("Checked \(Words.since(seen.checkedAt.date))").font(.system(size: 12.5)).quiet() } }
            Spacer(minLength: 0); Button(busy ? "Checking" : "Check now") { check() }.buttonStyle(.wordy).disabled(busy).fixedSize()
        }
    }
    /// Asking costs nothing. Only an old Claude Code can't answer, and then a tiny message finds out.
    private func check(send: Bool = false) {
        busy = true; error = nil
        Task {
            do {
                if send { try await API.call("limits/claude-now", [:]) }
                let s = try await API.call("limits/check", ["provider": ai])
                if s.limitsError.has { self.error = s.limitsError.str } else { store.toast("\(Words.name(ai)) checked.") }
            } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}

/// This Mac's memory and network, with the last five minutes.
private struct MacPane: View {
    @Environment(Store.self) private var store
    @Environment(\.room) private var room
    private struct Part: Identifiable { let id: String, name: String, n: Double, color: Color }
    private static let means = ["normal": "Your Mac has room for what you’re doing.", "warning": "Your Mac is making room by compressing memory. Closing apps you don’t need helps.", "critical": "Your Mac is short on memory. Close something big, or things will slow down."]

    var body: some View {
        let m = store.now.memory, n = store.now.network
        if !m.has && !n.has { Text("Reading memory and network.").quiet().padding(28).frame(maxWidth: .infinity, alignment: .leading).slab(32) }
        else {
            Group {
                if room > 940 { HStack(alignment: .top, spacing: 0) { memory(m); Rectangle().fill(rule(.vertical)).frame(width: 1).padding(.vertical, 30); network(n) }.fixedSize(horizontal: false, vertical: true) }
                else { VStack(spacing: 0) { memory(m); Rectangle().fill(rule(.horizontal)).frame(height: 1).padding(.horizontal, 30); network(n) } }
            }.foregroundStyle(Look.ink).slab(32).accessibilityElement(children: .contain).accessibilityLabel("\(store.macName): memory and network")
        }
    }
    private func rule(_ axis: Axis) -> LinearGradient {
        let c = Color.white, stops: [Gradient.Stop] = [.init(color: c.opacity(0), location: 0), .init(color: c.opacity(0.15), location: 0.15), .init(color: c.opacity(0.15), location: 0.85), .init(color: c.opacity(0), location: 1)]
        return axis == .vertical ? LinearGradient(stops: stops, startPoint: .top, endPoint: .bottom) : LinearGradient(stops: stops, startPoint: .leading, endPoint: .trailing)
    }
    private func series(_ key: String) -> [(at: Double, v: Double)] { store.readings.compactMap { r in r[key].double.map { (at: r.at.double ?? 0, v: $0) } } }
    private var ends: some View { HStack { Text("5 minutes ago"); Spacer(); Text("Now") }.font(.system(size: 12)).quiet().accessibilityHidden(true) }
    private func name(_ s: String) -> some View { Text(s).font(.system(size: 15.5, weight: .semibold)).accessibilityAddTraits(.isHeader) }
    private func hint(_ s: String) -> some View { Text(s).quiet().fixedSize(horizontal: false, vertical: true).frame(maxWidth: 400, alignment: .leading) }

    // ---- Memory ----
    private func memory(_ m: JSON) -> some View {
        let level = m.level.str, word = Words.levels[level] ?? "", all = parts(m), total = m.total.double ?? 1
        let said: String = word.isEmpty ? "–" : String(word.prefix(1)).uppercased() + String(word.dropFirst())
        return VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                name("Memory pressure")
                Text(said).font(.system(size: 38, weight: .light)).kerning(-1).foregroundStyle(level == "normal" || word.isEmpty ? Look.ink : Look.level(level).mix(with: .white, by: 0.4))
                hint(MacPane.means[level] ?? "")
            }.frame(minHeight: 128, alignment: .topLeading)
            Trace(points: series("pressure"), color: Look.level(level)).frame(height: 120); ends
            if m.has { Text("\(Words.gb(m.used.double)) of \(Int((total / 1_073_741_824).rounded())) GB used").font(.system(size: 14, weight: .semibold)).monospacedDigit().padding(.top, 4).accessibilityAddTraits(.isHeader) }
            GeometryReader { g in HStack(spacing: 2) { ForEach(all) { p in Rectangle().fill(p.color).frame(width: max(3, (g.size.width - CGFloat(all.count - 1) * 2) * CGFloat(p.n / total))) } } }.frame(height: 12).clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous)).accessibilityHidden(true)
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 30), GridItem(.flexible())], spacing: 8) { ForEach(all) { row($0) }; if let s = m.swap.double { row(Part(id: "swap", name: "Moved to disk (swap)", n: s, color: .clear)) } }
        }.padding(.horizontal, 30).padding(.vertical, 28).frame(maxWidth: .infinity, alignment: .topLeading)
    }
    private func row(_ p: Part) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) { RoundedRectangle(cornerRadius: 3).fill(p.color).frame(width: 9, height: 9); Text(p.name).quiet(); Spacer(minLength: 0); Text("\(Words.gb(p.n)) GB").monospacedDigit().fixedSize() }.font(.system(size: 13)).accessibilityElement(children: .combine)
    }
    /// What the memory is used for. An older engine only knows how much is in use.
    private func parts(_ m: JSON) -> [Part] {
        guard let total = m.total.double else { return [] }
        let light = Color(0xf3f3f6), cached = Color(0x56565d); var out: [Part]
        if m.app.double != nil {
            out = [Part(id: "app", name: "Apps", n: m.app.double ?? 0, color: light), Part(id: "wired", name: "System", n: m.wired.double ?? 0, color: Color(0xb9b9c0)), Part(id: "compressed", name: "Compressed", n: m.compressed.double ?? 0, color: Color(0x85858d))]
        } else { out = [Part(id: "app", name: "Used", n: m.used.double ?? 0, color: light)] }
        out.append(Part(id: "cached", name: "Cached files", n: m.cached.double ?? 0, color: cached))
        let sum: Double = out.reduce(0.0) { $0 + $1.n }
        return out + [Part(id: "free", name: "Free", n: max(0, total - sum), color: Color.white.opacity(0.1))]
    }

    // ---- Network ----
    private func network(_ n: JSON) -> some View {
        let down = series("down"), up = series("up"), top: Double = (down + up).reduce(1e6) { max($0, $1.v) }
        return VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                name("Network")
                HStack(spacing: 30) { rate("arrow.down", "Download", n.down.double); rate("arrow.up", "Upload", n.up.double) }
                hint("What this computer receives and sends right now, not the most your connection can do.")
            }.frame(minHeight: 128, alignment: .topLeading)
            ZStack(alignment: .topLeading) {
                VStack(spacing: 0) { Trace(points: down, top: top).frame(height: 176); Rectangle().fill(Look.line).frame(height: 1); Trace(points: up, top: top, color: Color(0xa9a9b2), flip: true).frame(height: 112) }
                Text("Down").offset(y: 155); Text("Up").offset(y: 182)
            }.font(.system(size: 12)).quiet().accessibilityHidden(true)
            ends
        }.padding(.horizontal, 30).padding(.vertical, 28).frame(maxWidth: .infinity, alignment: .topLeading)
    }
    private func rate(_ icon: String, _ name: String, _ v: Double?) -> some View {
        let said = Words.speed(v), s = said.split(separator: " ").map(String.init)
        return HStack(alignment: .firstTextBaseline, spacing: 6) { Image(systemName: icon).font(.system(size: 15, weight: .medium)).quiet(); Text(s.first ?? "–").font(.system(size: 38, weight: .light)).kerning(-1).monospacedDigit(); if s.count > 1 { Text(s[1]).font(.system(size: 15)).quiet() } }.lineLimit(1).fixedSize().accessibilityElement(children: .ignore).accessibilityLabel("\(name) \(said)")
    }
}
