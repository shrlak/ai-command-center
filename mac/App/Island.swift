// The live capsule in the corner of every page: what is being worked on, what's left of each plan, and this Mac.
import SwiftUI

/// One activity at a time, moving on every few seconds.
struct Turn<Content: View>: View {
    let sessions: [JSON]; @ViewBuilder let content: (JSON?) -> Content
    var body: some View { TimelineView(.periodic(from: .distantPast, by: sessions.count > 1 ? 6 : 3600)) { t in content(sessions.isEmpty ? nil : sessions[Int(t.date.timeIntervalSinceReferenceDate / 6) % sessions.count]) } }
}
struct SessionFace: View { let s: JSON; var size: CGFloat = 34; var body: some View { let who = s.providers.list.map(\.str); if s.kind.str == "group" { GroupAvatar(ais: who.isEmpty ? Store.shared.ais : who, size: size) } else { Avatar(ai: who.first ?? "claude", size: size) } } }
extension JSON { var route: Route { self["kind"].str == "group" ? .group(self["id"].str) : .chat(self["id"].str) } }

/// The narrower the window, the less stands in it: first the speed goes, then the memory, the percentages, the title and the rings.
struct Island: View {
    let width: CGFloat
    @Environment(Store.self) private var store
    @State private var open = false
    var body: some View {
        let l = store.l, waiting = l.waiting.int
        Button { open.toggle() } label: {
            HStack(spacing: 14) {
                Turn(sessions: l.sessions.list) { s in
                    HStack(spacing: 8) {
                        if let s {
                            SessionFace(s: s, size: 24)
                            if width > 740 { Text(s.title.str).fontWeight(.semibold).lineLimit(1).truncationMode(.tail).frame(maxWidth: width > 1500 ? 210 : width > 1300 ? 130 : 96, alignment: .leading) }
                            if s.tasks.has { Text("\(s.tasks.done.int)/\(s.tasks.total.int)").monospacedDigit().quiet().fixedSize() } else { Dots(ai: s.providers[0].string ?? "claude") }
                        } else if waiting > 0 { Circle().fill(Color(0x66b2ff)).frame(width: 9, height: 9); Text(Words.plural(waiting, "new reply", "new replies")).fontWeight(.semibold).fixedSize() }
                        else { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).quiet(); Text("All caught up").fontWeight(.medium).fixedSize() }
                    }
                }
                if width > 680 { HStack(spacing: 11) { ForEach(store.plans, id: \.self) { a in
                    let left = l.limits[a].now.left.double
                    HStack(spacing: 5) { Gauge(ai: a, left: left, size: 24, busy: store.busy.contains(a)); if width > 880 { Text(left.map { "\(Int($0))%" } ?? "–").fontWeight(.semibold).monospacedDigit().contentTransition(.numericText()).fixedSize() } }
                } } }
                if width > 1260 || (width > 960 && width <= 1180), l.ui.widgetMac != .bool(false) { let m = store.full; if let n = m.percent {
                    HStack(spacing: 5) { Image(systemName: m.level == "normal" || m.level.isEmpty ? "memorychip" : "exclamationmark.triangle.fill").foregroundStyle(Look.level(m.level)); Text("\(n)%").fontWeight(.semibold).monospacedDigit().fixedSize()
                        if width > 1430 { Speed() } }
                } }
            }.font(.system(size: 12.5)).padding(.leading, 8).padding(.trailing, 13).frame(height: 38).foregroundStyle(Look.ink).slab(19).contentShape(Capsule())
        }
        .buttonStyle(.plain).accessibilityLabel("Status: \(Glance.summary(store))").help("What’s running and what’s left")
        .popover(isPresented: $open, arrowEdge: .bottom) { Details { open = false; store.go($0) }.frame(width: 390) }
    }
}

/// How fast this Mac is downloading. It's a view of its own, because it changes every two seconds.
private struct Speed: View {
    @Environment(Store.self) private var store
    var body: some View { HStack(spacing: 3) { Image(systemName: "arrow.down").font(.system(size: 9.5, weight: .bold)).quiet(); Text(Words.speed(store.now.network.down.double)).fontWeight(.semibold).monospacedDigit().fixedSize() }.frame(minWidth: 76, alignment: .leading).padding(.leading, 3) }
}

/// The opened card: every session, what waits for you, each plan, and this Mac.
struct Details: View {
    var titles = true, most = 6; let pick: (Route) -> Void
    @Environment(Store.self) private var store
    var body: some View {
        let l = store.l, all = l.sessions.list, waiting = l.waiting.int
        VStack(alignment: .leading, spacing: 4) {
            Text(all.isEmpty ? waiting > 0 ? "Waiting for you" : "All caught up" : "Working now").font(.system(size: 17, weight: .semibold)).padding(.horizontal, 10).padding(.bottom, 6)
            ForEach(all.prefix(most)) { s in
                Button { pick(s.route) } label: { HStack(spacing: 11) {
                    SessionFace(s: s)
                    VStack(alignment: .leading, spacing: 3) { Text(titles ? s.title.str : s.kind.str == "group" ? "Group chat" : "\(Words.name(s.providers[0].str)) chat").fontWeight(.semibold).lineLimit(1)
                        if s.tasks.has { Text("\(s.tasks.done.int) of \(s.tasks.total.int) steps done").font(.system(size: 12)).quiet(); Bar(ai: s.providers[0].string ?? "claude", left: s.tasks.done.double! / max(1, s.tasks.total.double!) * 100, height: 4) }
                        else { Text(Words.doing(s, titles: titles)).font(.system(size: 12)).quiet().lineLimit(1) } }
                    Spacer(minLength: 0); if !s.tasks.has { Dots(ai: s.providers[0].string ?? "claude") }
                }.padding(.horizontal, 10).padding(.vertical, 8) }.buttonStyle(RowStyle())
            }
            if all.count > most { line("\(all.count - most)", "More working right now", quiet: true) { pick(Route(.chats, nil, ["show": "working"])) } }
            if waiting > 0 { line("\(waiting)", waiting == 1 ? "New reply" : "New replies") { pick(Route(.chats, nil, ["show": "waiting"])) } }
            HStack(alignment: .top, spacing: 0) { ForEach(store.plans, id: \.self) { a in
                let p = l.limits[a], n = p.now, week = p.long.has && n.label == p.long.label
                Button { pick(Route(.usage, a)) } label: { VStack(spacing: 3) {
                    Gauge(ai: a, left: n.left.double, size: 58, busy: store.busy.contains(a)); Text(Words.name(a)).font(.system(size: 12, weight: .semibold)).padding(.top, 4)
                    if n.has { HStack(alignment: .firstTextBaseline, spacing: 1) { Num(value: n.left.int, size: 24); Text("%").font(.system(size: 13)).quiet() }
                        Text(n.resetsAt.date.map { "until \(week ? Words.onDay($0) : Words.when($0))" } ?? "left").font(.system(size: 11)).quiet().multilineTextAlignment(.center)
                        if p.short.has, p.long.has { Text(week ? "\(Words.windowTitle(p.short.label.str)) \(p.short.left.int)%" : "Week \(p.long.left.int)%").font(.system(size: 11)).monospacedDigit().quiet() }
                    } else { Text("Not known yet").font(.system(size: 11)).quiet() }
                }.frame(maxWidth: .infinity).padding(.vertical, 8) }.buttonStyle(RowStyle())
            } }.padding(.top, 6)
            ForEach(store.plans.filter { Words.ending(l.limits[$0]) != nil }.prefix(2), id: \.self) { a in
                if let w = Words.ending(l.limits[a]), let pace = Words.pace(w) { Button { pick(Route(.usage, a)) } label: { Label("\(Words.name(a)), \(Words.windowTitle(w.label.str) == "Weekly" ? "week" : Words.windowTitle(w.label.str)): \(pace.replacingOccurrences(of: "At", with: "at", options: .anchored))", systemImage: "clock").font(.system(size: 12)).quiet().frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 10).padding(.vertical, 6) }.buttonStyle(RowStyle()) }
            }
            if l.ui.widgetMac != .bool(false), store.full.percent != nil { Button { pick(Route(.usage, "mac")) } label: { MacLine().padding(.horizontal, 10).padding(.vertical, 8) }.buttonStyle(RowStyle()) }
        }.padding(12).foregroundStyle(Look.ink).environment(\.colorScheme, .dark).background { EllipticalGradient(colors: [Color(0x45454b), Color(0x1d1d20), Color(0x0a0a0c)], center: UnitPoint(x: 0.5, y: -0.4), startRadiusFraction: 0, endRadiusFraction: 1.2).ignoresSafeArea() }
    }
    private func line(_ n: String, _ text: String, quiet: Bool = false, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { HStack(spacing: 11) { Text(n).font(.system(size: 13, weight: .bold)).monospacedDigit().foregroundStyle(.white).frame(minWidth: 34, minHeight: 34).background(quiet ? Look.fill2 : Look.blue, in: Circle()); Text(text).fontWeight(.semibold); Spacer(); Image(systemName: "chevron.right").quiet() }.padding(.horizontal, 10).padding(.vertical, 7) }.buttonStyle(RowStyle())
    }
}
struct MacLine: View {
    @Environment(Store.self) private var store
    var body: some View {
        let m = store.now.memory, level = m.level.str
        HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 3) { Text(store.macName).fontWeight(.semibold); Text("\(Words.gb(m.used.double)) of \(Int((m.total.double ?? 0) / 1_073_741_824)) GB used").font(.system(size: 12)).monospacedDigit().quiet(); Flow(size: 12) }
            VStack(spacing: 3) { Trace(points: store.series("pressure"), color: Look.level(level)).frame(height: 38); if !level.isEmpty { Text("Pressure \(Words.levels[level] ?? level)").font(.system(size: 11)).quiet() } }
        }
    }
}
/// What this Mac receives and sends right now.
struct Flow: View {
    var size: CGFloat = 13
    @Environment(Store.self) private var store
    var body: some View { let n = store.now.network; HStack(spacing: 10) { Label(Words.speed(n.down.double), systemImage: "arrow.down").accessibilityLabel("Download \(Words.speed(n.down.double))"); Label(Words.speed(n.up.double), systemImage: "arrow.up").accessibilityLabel("Upload \(Words.speed(n.up.double))") }.labelStyle(Tight()).font(.system(size: size)).monospacedDigit().quiet().lineLimit(1) }
}
struct Tight: LabelStyle { func makeBody(configuration c: Configuration) -> some View { HStack(spacing: 4) { c.icon.imageScale(.small).fontWeight(.semibold); c.title } } }
