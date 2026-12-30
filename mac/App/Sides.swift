// Split screen: two chats or groups next to each other, each with its own message box, and the list on their left.
// What's on the second side stands in the address (beside=…), so going to another page and coming back keep it.
import AppKit
import SwiftUI
import UniformTypeIdentifiers

/// Which chats are open next to each other, which side you're in, and where the next one goes.
/// What stands on a side is written as "chats/…" or "groups/…".
@Observable final class SidesState {
    enum Half { case left, right }
    /// The second side is open, and you're choosing what goes there.
    fileprivate static let pick = "pick"
    let section: Section
    /// Two sides need some room. In a narrower window you see one of them, and the other one comes back once there's room again.
    fileprivate(set) var wide = true
    private var on = Half.left
    /// What was opened just now from inside a chat, so its message box is ready to write in.
    @ObservationIgnored private var fresh: String?
    @ObservationIgnored private var last: Route

    init(_ section: Section) { self.section = section; last = Route(section) }

    /// While the page fades out, it goes on showing what it showed.
    var route: Route { let r = Store.shared.route; if r.section == section { last = r }; return last }
    fileprivate var left: String? { SidesState.spot(route) }
    fileprivate var right: String? {
        guard wide, let left, let b = route.query["beside"], b != left else { return nil }
        return b == SidesState.pick || SidesState.route(b) != nil ? b : nil
    }
    fileprivate var two: Bool { right != nil && right != SidesState.pick }
    /// The side you used last. An empty one goes first: it's waiting for a chat.
    fileprivate var active: Half { right == nil ? .left : two ? on : .right }

    fileprivate static func spot(_ r: Route) -> String? {
        guard r.section == .chats || r.section == .groups, let id = r.id, !id.isEmpty, !Route.pages.contains(id) else { return nil }
        return "\(r.section.rawValue)/\(id)"
    }
    fileprivate static func route(_ spot: String) -> Route? {
        let p = spot.split(separator: "/", maxSplits: 1).map(String.init)
        guard p.count == 2, let s = Section(rawValue: p[0]), s == .chats || s == .groups else { return nil }
        return Route(s, p[1])
    }
    private func place(_ s: String?) -> Half? { guard let s else { return nil }; return s == left ? .left : s == right ? .right : nil }
    private func go(_ left: String, _ right: String? = nil) {
        guard var r = SidesState.route(left) else { return }
        if let right { r.query["beside"] = right }
        Store.shared.go(r)
    }

    // ---- For the rows of the list ----
    /// Opens a chat or a group on the side you're in. If it's open already, it stays where it is, and you go there.
    func open(_ route: Route) { open(route, on: active, byHand: true) }
    func isCurrent(_ route: Route) -> Bool { place(SidesState.spot(route)) == active }
    func isBeside(_ route: Route) -> Bool { let p = place(SidesState.spot(route)); return p != nil && p != active }

    private func open(_ route: Route, on side: Half, byHand: Bool) {
        guard let s = SidesState.spot(route) else { Store.shared.go(route); return }
        let there = place(s), l = left, r = right
        fresh = byHand ? nil : s; on = there ?? side
        if there != nil, let l { go(l, r) } else if side == .right, let l { go(l, s) } else { go(s, r) }
    }
    // ---- For the sides ----
    fileprivate func use(_ half: Half) { if on != half { on = half } }
    fileprivate func choose(_ route: Route) { open(route, on: .right, byHand: false) }
    fileprivate func close(_ half: Half) {
        guard let l = left else { return }
        let stays = half == .left ? right ?? l : l
        on = .left; fresh = stays; go(stays)
    }
    /// ⌘\ opens the second side, and closes the one you're not in.
    fileprivate func split() {
        if !wide { Store.shared.toast("Make the window wider to see two chats."); return }
        guard let l = left else { Store.shared.toast("Open a chat first. The second one then goes next to it."); return }
        if right != nil { close(!two || on == .left ? .right : .left) } else { go(l, SidesState.pick) }
    }
    /// The chat on the side you're in gets a window of its own.
    fileprivate func apart() { if let r = (active == .right ? right : nil).flatMap(Route.init(spot:)) ?? left.flatMap(Route.init(spot:)) { Windows.shared.open(r) } }
    /// A chat was dropped on this half. The one that was there makes room, or they change places.
    fileprivate func drop(_ route: Route, on half: Half) {
        guard let s = SidesState.spot(route) else { return }
        var a = s, b: String?
        if let l = left {
            if let there = place(s) { if two, there != half, let r = right { a = r; b = l } else { a = l; b = right } }
            else if half == .right { a = l; b = s } else { b = right ?? l }
        }
        on = b == s ? .right : .left; go(a, b)
    }
    /// For the chat on this side: how it opens another one, and its button in the header.
    fileprivate func side(_ half: Half) -> Side {
        let mine = half == .left ? left : right
        return Side(can: wide, two: two, picking: right == SidesState.pick, fresh: mine != nil && fresh == mine, open: { [self] r in
            // The answer can come late. Whoever is somewhere else by then stays there.
            if Store.shared.route.section == section, mine == (half == .left ? left : right) { open(r, on: half, byHand: false) } else { Store.shared.toast("What you started went on in a new chat.", action: "Open") { Store.shared.go(r) } }
        }, split: { [self] in split() }, close: { [self] in close(half) })
    }
}

/// The list on the left, and next to it one chat or two. In a narrow window you see either the list or what's open.
struct Sides<List: View>: View {
    private let section: Section, list: (SidesState) -> List
    @State private var s: SidesState
    @Environment(\.room) private var room
    init(_ section: Section, @ViewBuilder list: @escaping (SidesState) -> List) { self.section = section; self.list = list; _s = State(initialValue: SidesState(section)) }
    var body: some View {
        let narrow = room < 831, open = s.route.id != nil
        // Two chats need the room of the list.
        let listed = narrow ? !open : room >= 1080 || s.right == nil
        let width: CGFloat = room <= 1180 ? 308 : 340, most: CGFloat = narrow ? .infinity : width
        ZStack(alignment: .topLeading) {
            // The list stays there while you don't see it, so it keeps what you were looking for and where you were.
            list(s).frame(maxWidth: most, maxHeight: .infinity, alignment: .top).accessibilityElement(children: .contain).accessibilityLabel(section.title)
                .opacity(listed ? 1 : 0).disabled(!listed).allowsHitTesting(listed).accessibilityHidden(!listed)
            if !narrow || open { Stage(s: s).padding(.leading, listed ? width + 10 : 0) }
        }
        .padding(.horizontal, 12).padding(.bottom, 12)
        .onChange(of: narrow, initial: true) { if s.wide == narrow { s.wide = !narrow } }
        .onReceive(NotificationCenter.default.publisher(for: .split)) { _ in s.split() }.onReceive(NotificationCenter.default.publisher(for: .apart)) { _ in s.apart() }
        .onReceive(NotificationCenter.default.publisher(for: .land)) { n in if let r = (n.object as? String).flatMap({ Route($0) }) { s.drop(r, on: n.userInfo?["right"] as? Bool == true ? .right : .left) } }
    }
}

/// The look of a row in the list: blue while it's open on the side you're in, light blue while it's open on the other one.
struct Sided: ButtonStyle {
    var current = false, beside = false, radius: CGFloat = 16
    @State private var over = false
    private var fill: AnyShapeStyle {
        if current { return AnyShapeStyle(LinearGradient(colors: [Look.blue, Look.blue2], startPoint: .top, endPoint: .bottom)) }
        return AnyShapeStyle(beside ? Look.blue.opacity(0.17) : over ? Look.fill : Color.clear)
    }
    func makeBody(configuration c: Configuration) -> some View {
        c.label.contentShape(RoundedRectangle(cornerRadius: radius, style: .continuous)).background(fill, in: RoundedRectangle(cornerRadius: radius, style: .continuous)).scaleEffect(c.isPressed ? 0.99 : 1).onHover { over = $0 }
    }
}

/// What's on one side. id: the chat itself, so it moves over as it is when the sides change, with what you scrolled to and what you were writing.
private struct Shown: Identifiable { let id: String, half: SidesState.Half, view: AnyView }

/// Decides what stands on each side. It's drawn again only when that changes, not with every change in the list.
private struct Stage: View {
    let s: SidesState
    var body: some View { Halves(s: s, shown: shown) }
    private var shown: [Shown] {
        guard let l = s.left else { return [start] }
        guard let r = s.right else { return [one(l, .left)] }
        return [one(l, .left), one(r, .right)]
    }
    private func one(_ spot: String, _ half: SidesState.Half) -> Shown {
        guard let r = SidesState.route(spot), let id = r.id else { return Shown(id: spot, half: half, view: AnyView(SecondChat(s: s))) }
        let side = s.side(half)
        return Shown(id: spot, half: half, view: r.section == .groups ? AnyView(GroupView(id: id, side: side).id(id)) : AnyView(ChatView(id: id, side: side).id(id)))
    }
    /// What's there while no chat is open.
    private var start: Shown {
        let r = s.route
        if s.section == .chats, r.id == "starred" { return Shown(id: "starred", half: .left, view: AnyView(StarsPage())) }
        if s.section == .chats, r.id == "cards" { return Shown(id: "cards", half: .left, view: AnyView(CardsPage())) }
        guard s.section == .groups else { return Shown(id: "start", half: .left, view: AnyView(Empty(icon: Section.chats.symbol, title: "Pick a chat", text: "Every chat with every AI, in one list. A blue dot marks what you haven’t read yet."))) }
        if r.id == "scheduled" { return Shown(id: "scheduled", half: .left, view: AnyView(ScheduledPage())) }
        if r.id == "queue" { return Shown(id: "queue", half: .left, view: AnyView(QueuePage())) }
        if r.id == "saved" { return Shown(id: "saved", half: .left, view: AnyView(SavedPage())) }
        if r.id == "new" {
            let key = r.query.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: "&")
            return Shown(id: "new?\(key)", half: .left, view: AnyView(NewGroup(query: r.query)))
        }
        return Shown(id: "start", half: .left, view: AnyView(Empty(icon: Section.groups.symbol, title: "Put your AIs in one room", text: "Give them something to work on. Each one takes a role, they talk it through, and one of them writes the final answer.") { Button("New group") { Store.shared.go(.groups, "new") }.buttonStyle(.primary) }))
    }
}

// ---- One or two plates ----
private let gap: CGFloat = 10, narrowest: CGFloat = 340
/// How wide the left side is, with the divider at this percentage.
private func middle(_ width: CGFloat, _ at: CGFloat) -> CGFloat { let room = max(0, width - gap); return max(min(narrowest, room / 2), min(room - narrowest, room * at / 100)) }
nonisolated private struct Slot: LayoutValueKey { static let defaultValue = 0 }
/// Slot 0 is the left side, 1 the right one, 2 the divider between them.
private struct SideBySide: Layout {
    let at: CGFloat, two: Bool
    func sizeThatFits(proposal p: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize { p.replacingUnspecifiedDimensions() }
    func placeSubviews(in b: CGRect, proposal p: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let room = max(0, b.width - gap), left = two ? middle(b.width, at) : b.width
        for v in subviews {
            let slot = v[Slot.self]
            let x: CGFloat = slot == 0 ? 0 : slot == 1 ? left + gap : left
            let w: CGFloat = slot == 0 ? left : slot == 1 ? max(0, room - left) : gap
            v.place(at: CGPoint(x: b.minX + x, y: b.minY), anchor: .topLeading, proposal: ProposedViewSize(width: w, height: b.height))
        }
    }
}
/// The plates stay where they are, and what's on them changes. Moving the divider only moves them: the chats themselves aren't drawn again for it.
private struct Halves: View {
    let s: SidesState, shown: [Shown]
    @State private var at: Double = Halves.kept
    @State private var over: Over?
    @State private var areas = Areas()
    private static var kept: Double { let v = UserDefaults.standard.double(forKey: "splitAt"); return v > 0 && v < 100 ? v : 50 }
    var body: some View {
        GeometryReader { g in
            let two = shown.count > 1
            SideBySide(at: CGFloat(at), two: two) {
                ForEach(0..<shown.count, id: \.self) { i in Pane { Color.clear }.transition(.opacity).layoutValue(key: Slot.self, value: i) }
                ForEach(shown) { p in inside(p, two).environment(\.area, areas[p.id]).layoutValue(key: Slot.self, value: p.half == .left ? 0 : 1) }
                ForEach(0..<shown.count, id: \.self) { i in Ring(s: s, half: i == 0 ? .left : .right).layoutValue(key: Slot.self, value: i) }
                if two { Grip(at: $at, width: g.size.width).layoutValue(key: Slot.self, value: 2) }
            }
            .coordinateSpace(.named("sides"))
            .overlay(alignment: .topLeading) { if let over { Here(over: over, line: middle(g.size.width, CGFloat(at)), width: g.size.width) } }
            .onDrop(of: [UTType.plainText, UTType.fileURL], delegate: Landing(s: s, line: middle(g.size.width, CGFloat(at)), areas: shown.map { areas[$0.id] }, all: areas, over: $over))
        }
    }
    private func inside(_ p: Shown, _ two: Bool) -> some View {
        p.view.frame(maxWidth: .infinity, maxHeight: .infinity).clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous)).background(Watch { s.use(p.half) })
            .accessibilityElement(children: .contain).accessibilityLabel(!two ? "" : p.half == .left ? "Left side" : "Right side").transition(.opacity)
    }
}
/// The line around the side you're in, while there are two.
private struct Ring: View {
    let s: SidesState, half: SidesState.Half
    var body: some View {
        let on = s.right != nil && s.active == half
        RoundedRectangle(cornerRadius: 26, style: .continuous).strokeBorder(Look.blue.opacity(on ? 0.55 : 0), lineWidth: 1.5).animation(.easeOut(duration: 0.25), value: on).allowsHitTesting(false).accessibilityHidden(true)
    }
}
/// Tells when you click or write on a side, because that's the one you're in. A message box keeps its clicks to itself, so the window is asked.
private struct Watch: NSViewRepresentable {
    let used: () -> Void
    init(_ used: @escaping () -> Void) { self.used = used }
    func makeNSView(context: Context) -> Area { Area() }
    func updateNSView(_ v: Area, context: Context) { v.used = used }
    final class Area: NSView {
        var used: () -> Void = {}
        private var monitor: Any?
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            if let monitor { NSEvent.removeMonitor(monitor) }
            monitor = window == nil ? nil : NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown, .keyUp]) { [weak self] e in self?.look(e); return e }
        }
        private func look(_ e: NSEvent) {
            guard let window, e.window === window else { return }
            if e.type != .keyUp { if bounds.contains(convert(e.locationInWindow, from: nil)) { used() } }
            else if let t = window.firstResponder as? NSTextView { let f = convert(t.bounds, from: t); if bounds.contains(NSPoint(x: f.midX, y: f.midY)) { used() } }
        }
        override func hitTest(_ p: NSPoint) -> NSView? { nil }
    }
}
/// Drag it, or use the arrow keys. A double click makes both sides the same.
private struct Grip: View {
    @Binding var at: Double
    let width: CGFloat
    @State private var over = false
    @State private var held = false
    @FocusState private var on: Bool
    var body: some View {
        let lit = over || held || on
        Capsule().fill(lit ? Look.blue : Look.ink3.opacity(0.5)).frame(width: 4, height: lit ? 64 : 44).animation(.spring(duration: 0.4), value: lit)
            .frame(width: gap).frame(maxHeight: .infinity).contentShape(Rectangle().inset(by: -4)).onHover { over = $0 }.pointerStyle(.columnResize)
            .gesture(DragGesture(minimumDistance: 1, coordinateSpace: .named("sides")).onChanged { d in held = true; show(Double((d.location.x - gap / 2) / max(1, width - gap)) * 100) }.onEnded { _ in held = false; keep() })
            .onTapGesture(count: 2) { withAnimation(.spring(duration: 0.35)) { show(50) }; keep() }
            .focusable().focused($on).focusEffectDisabled().onKeyPress(keys: [.leftArrow, .rightArrow, .home, .end]) { k in
                show(k.key == .leftArrow ? at - 2 : k.key == .rightArrow ? at + 2 : k.key == .home ? 0 : 100); keep(); return .handled
            }
            .help("Drag to change the width. Double-click to make both the same.")
            .accessibilityRepresentation { Slider(value: Binding { at } set: { show($0); keep() }, in: 0...100, step: 2) { Text("Width of the two sides") }.accessibilityValue("\(Int(at.rounded()))%") }
    }
    private func show(_ v: Double) { let least = min(50, Double(narrowest / max(1, width - gap)) * 100); at = (min(100 - least, max(least, v)) * 10).rounded() / 10 }
    private func keep() { UserDefaults.standard.set(at, forKey: "splitAt") }
}

// ---- Dragging a chat from the list ----
private enum Over { case all, left, right }
/// Where the chat goes if you let go now.
private struct Here: View {
    let over: Over, line: CGFloat, width: CGFloat
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 26, style: .continuous)
        shape.fill(Look.blue.opacity(0.15)).overlay { shape.strokeBorder(Look.blue, lineWidth: 2) }
            .overlay { Text("Open here").fontWeight(.semibold).foregroundStyle(.white).padding(.horizontal, 16).padding(.vertical, 8).background(LinearGradient(colors: [Look.blue, Look.blue2], startPoint: .top, endPoint: .bottom), in: Capsule()) }
            .frame(width: max(0, over == .all ? width : over == .left ? line : width - line - gap)).offset(x: over == .right ? line + gap : 0)
            .allowsHitTesting(false).accessibilityHidden(true).transition(.opacity)
    }
}
/// Where the files for each chat go. It stays the same while a chat is moved to the other side.
private final class Areas {
    private var kept: [String: DropArea] = [:]
    /// What was dragged is down. macOS 27.0 reports one more movement after that, which would bring the hint back for good.
    var down = false
    subscript(id: String) -> DropArea { if let a = kept[id] { return a }; let a = DropArea(); kept[id] = a; return a }
}
/// Takes chats from the list for one of the sides, and files for the chat under them.
/// Rows are dragged as the text of their address. Text with a look of its own comes from somewhere else.
private struct Landing: DropDelegate {
    let s: SidesState, line: CGFloat, areas: [DropArea], all: Areas
    @Binding var over: Over?
    private func half(_ i: DropInfo) -> Over { s.left == nil ? .all : i.location.x < line + gap / 2 ? .left : .right }
    private func files(_ i: DropInfo) -> Bool { i.hasItemsConforming(to: [UTType.fileURL]) }
    /// The page under the files, if it takes any.
    private func area(_ i: DropInfo) -> DropArea? { let a = areas.count > 1 && i.location.x >= line + gap / 2 ? areas[1] : areas.first; return a?.draft == nil ? nil : a }
    private func hint(_ a: DropArea?) { for x in areas where x.over != (x === a) { x.over = x === a } }
    private func show(_ o: Over?) { if over != o { withAnimation(.snappy(duration: 0.2)) { over = o } } }
    func validateDrop(info: DropInfo) -> Bool { files(info) ? areas.contains { $0.draft != nil } : s.wide && info.hasItemsConforming(to: [UTType.plainText]) && !info.hasItemsConforming(to: [UTType.rtf, UTType.html, UTType.url, UTType.fileURL]) }
    func dropEntered(info: DropInfo) { all.down = false; if files(info) { hint(area(info)) } else { show(half(info)) } }
    func dropUpdated(info: DropInfo) -> DropProposal? {
        if all.down { return nil }
        guard files(info) else { show(half(info)); return DropProposal(operation: .copy) }
        let a = area(info); hint(a); return DropProposal(operation: a == nil ? .forbidden : .copy)
    }
    func dropExited(info: DropInfo) { show(nil); hint(nil) }
    func performDrop(info: DropInfo) -> Bool {
        let side: SidesState.Half = half(info) == .right ? .right : .left, state = s
        all.down = true; show(nil); hint(nil)
        if files(info) {
            guard let a = area(info) else { return false }
            let given = info.itemProviders(for: [UTType.fileURL])
            Task { @MainActor in var f: [URL] = []; for p in given { if let u = await address(p) { f.append(u) } }; _ = a.take(f) }
            return true
        }
        guard let p = info.itemProviders(for: [UTType.plainText]).first else { return false }
        _ = p.loadObject(ofClass: NSString.self) { @Sendable text, _ in
            guard let hash = text as? String, hash.hasPrefix("#/") else { return }
            Task { @MainActor in if let r = Route(hash) { state.drop(r, on: side) } }
        }
        return true
    }
    private func address(_ p: NSItemProvider) async -> URL? { await withCheckedContinuation { c in _ = p.loadObject(ofClass: URL.self) { @Sendable u, _ in c.resume(returning: u?.isFileURL == true ? u : nil) } } }
}

// ---- The empty second side ----
/// Your chats and groups, newest first. The list on the left works too.
private struct SecondChat: View {
    let s: SidesState
    @State private var search = ""
    @State private var find = ""
    @State private var asked = ""
    @State private var chats = Feed("chats")
    @State private var rooms = Feed("rooms", "room")
    @State private var found: Found?
    private struct Match: Identifiable { let id: String, route: Route, title: String, from: String, at: Double, ais: [String], group: Bool }
    /// While the next answer is on its way, the last one stays.
    private struct Found { let word: String, rows: [Match] }
    private struct Heard: Equatable { let word: String, chats: JSON?, rooms: JSON? }
    private var typed: String { search.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var rows: [Match]? { found?.rows.filter { $0.id != s.left } }

    var body: some View {
        VStack(spacing: 0) {
            ThreadHead(back: nil) { Text("Pick a second chat").font(.system(size: 15.5, weight: .semibold)).lineLimit(1).accessibilityAddTraits(.isHeader) } tools: {
                Button { s.close(.right) } label: { Image(systemName: "xmark") }.buttonStyle(.round).help("Close this side").accessibilityLabel("Close this side")
            }
            ScrollView {
                VStack(spacing: 8) {
                    SearchField(placeholder: "Search chats and groups", text: $search, focus: 1) { if let f = rows?.first, found?.word == typed { s.choose(f.route) } }.padding(.horizontal, 6)
                    results
                }.padding(.horizontal, 10).padding(.top, 12).padding(.bottom, 20)
            }
        }
        // Asks once you pause, not after every letter.
        .task(id: search) { let w = typed; if !w.isEmpty { try? await Task.sleep(for: .milliseconds(180)) }; if !Task.isCancelled { find = w } }
        .task(id: find) { asked = find; await chats.follow(API.path("chats", ["limit": "40", "search": find.isEmpty ? nil : find])) }
        .task { await rooms.follow("rooms") }
        .onChange(of: Heard(word: asked, chats: chats.data, rooms: rooms.data), initial: true) { take() }
    }
    @ViewBuilder private var results: some View {
        if let e = chats.error { Failed(error: e, retry: chats.load) }
        else if let rows {
            if rows.isEmpty { Text(found.map { $0.word.isEmpty ? "There’s no other chat yet." : "No chat contains “\($0.word)”." } ?? "").quiet().multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.horizontal, 24).padding(.vertical, 18) }
            LazyVStack(spacing: 2) { ForEach(rows) { m in row(m) } }
        } else { Waiting(rows: 6).padding(8).frame(maxWidth: .infinity, alignment: .leading) }
    }
    private func row(_ m: Match) -> some View {
        Button { s.choose(m.route) } label: {
            HStack(spacing: 11) {
                if m.group { GroupAvatar(ais: m.ais, size: 34) } else { Avatar(ai: m.ais[0], size: 34) }
                VStack(alignment: .leading, spacing: 1) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) { Text(m.title).fontWeight(.semibold).lineLimit(1); Spacer(minLength: 0); Clock(at: Date(timeIntervalSince1970: m.at / 1000)) }
                    Text(m.from).font(.system(size: 11.5)).quiet().lineLimit(1)
                }
            }.padding(.horizontal, 12).padding(.vertical, 7).frame(minHeight: 50)
        }.buttonStyle(RowStyle())
    }
    private func take() {
        guard let c = chats.data, let r = rooms.data else { return }
        let word = asked
        var all: [Match] = c.chats.list.map { x in
            let id = x["id"].str, from = [Words.sources[x.source.str] ?? Words.name(x.provider.str), Words.home(x)].filter { !$0.isEmpty }
            return Match(id: "chats/\(id)", route: .chat(id), title: x.title.str, from: from.joined(separator: ", "), at: x.updatedAt.double ?? 0, ais: [Words.face(x)], group: false)
        }
        for x in r.list where word.isEmpty || x.title.str.localizedCaseInsensitiveContains(word) {
            let id = x["id"].str, who = x.seats.list.map(\.provider.str)
            all.append(Match(id: "groups/\(id)", route: .group(id), title: x.title.str, from: "Group with \(Words.list(who.map(Words.name)))", at: x.updatedAt.double ?? 0, ais: who, group: true))
        }
        found = Found(word: word, rows: all.sorted { $0.at > $1.at })
    }
}
