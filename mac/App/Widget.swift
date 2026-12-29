// The floating widget: a tiny strip of black glass at the edge of every screen, a ring with a number for each AI. A click opens the card towards the middle.
// It floats above every app, on every Space and over full-screen apps, and never takes the keyboard away from the app you're in.
import AppKit
import SwiftUI

/// A window without a frame that floats above other apps and doesn't bring this app to the front. The quick question uses it too.
final class Floating: NSPanel {
    var takesKeys = false
    var onKey: (NSEvent) -> Bool = { _ in false }
    override var canBecomeKey: Bool { takesKeys }
    override var canBecomeMain: Bool { false }
    convenience init(_ view: some View, title: String, level: NSWindow.Level) {
        self.init(contentRect: NSRect(x: 0, y: 0, width: 40, height: 40), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        self.title = title; self.level = level; collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        isOpaque = false; backgroundColor = .clear; hasShadow = false; hidesOnDeactivate = false; isReleasedWhenClosed = false; isExcludedFromWindowsMenu = true; animationBehavior = .none
        let host = FloatingHost(rootView: view); host.sizingOptions = []; contentView = host
    }
    override func constrainFrameRect(_ r: NSRect, to s: NSScreen?) -> NSRect { r }
    override func sendEvent(_ e: NSEvent) { if e.type == .keyDown, onKey(e) { return }; super.sendEvent(e) }
    override func performKeyEquivalent(with e: NSEvent) -> Bool { if isKeyWindow, onKey(e) { return true }; return super.performKeyEquivalent(with: e) }
}
/// The first click counts, although another app is in front.
private final class FloatingHost<Content: View>: NSHostingView<Content> { override func acceptsFirstMouse(for e: NSEvent?) -> Bool { true } }

/// One strip for each display.
final class Widgets {
    static let shared = Widgets()
    private var strips: [CGDirectDisplayID: Strip] = [:]
    /// hidden: the display where the main window is in front. It has the same numbers in its corner, so the strip steps aside there.
    func show(_ on: Bool, hidden: NSScreen?) {
        let screens = on ? NSScreen.screens : []
        for (id, s) in strips where !screens.contains(where: { $0.number == id }) { s.end(); strips[id] = nil }
        for d in screens {
            let s = strips[d.number] ?? Strip(String(d.number)); strips[d.number] = s
            s.place(d.visibleFrame); s.appear(d.number != hidden?.number)
        }
    }
}
private extension NSScreen { var number: CGDirectDisplayID { (deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? 0 } }

/// Where one strip is and what it does. A spot is a share of the way, 0 to 1 from the left and from the top, so it survives a change of resolution.
@Observable final class Strip {
    private(set) var open = false
    /// The strip itself and its window, both as places on the screen. The window is only as large as it has to be, so clicks beside it reach the app underneath.
    private(set) var rect = CGRect.zero
    private(set) var stage = CGRect.zero
    private(set) var area = CGRect.zero
    /// Goes up with every change that moves softly.
    private(set) var beat = 0
    private(set) var left = false
    /// How high the opened card would like to be.
    private(set) var tall: CGFloat = 340
    @ObservationIgnored private let id: String
    @ObservationIgnored private var spot: CGPoint
    @ObservationIgnored private var panel: Floating?
    @ObservationIgnored private var since = Date.distantPast
    @ObservationIgnored private var moving = false
    @ObservationIgnored private var later: Task<Void, Never>?
    @ObservationIgnored private var watching: Task<Void, Never>?
    /// For pictures: nothing closes it.
    @ObservationIgnored var pinned = false
    private static let gap: CGFloat = 6
    private static let near: CGFloat = 72

    init(_ id: String) { self.id = id; let p = Strip.saved()[id] ?? []; spot = p.count == 2 ? CGPoint(x: p[0], y: p[1]) : CGPoint(x: 1, y: 0.5) }
    /// The places from before this app was native count too.
    private static func saved() -> [String: [Double]] {
        if let d = UserDefaults.standard.dictionary(forKey: "strips") as? [String: [Double]] { return d }
        let old: JSON = (try? Data(contentsOf: URL.applicationSupportDirectory.appending(path: "AI Command Center/windows.json"))).flatMap { JSON(data: $0) } ?? .null
        return old.strips.fields.mapValues { [$0.x.double ?? 1, $0.y.double ?? 0.5] }
    }
    var still: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
    var most: CGFloat { max(120, area.height - Strip.gap * 2) }
    var wide: CGFloat { Store.shared.plans.count > 3 ? 392 : 360 }
    static var showsMac: Bool { Store.shared.l.ui.widgetMac != .bool(false) && Store.shared.now.memory.used.has }
    /// One ring on top, then a ring with its number for each plan and for this Mac.
    private var small: CGSize { CGSize(width: 26, height: 34 + 35 * CGFloat(Store.shared.plans.count + (Strip.showsMac ? 1 : 0))) }
    /// How far the middle of the closed strip can go.
    private var way: CGSize { let s = small; return CGSize(width: max(1, area.width - Strip.gap * 2 - s.width), height: max(1, area.height - Strip.gap * 2 - s.height)) }

    func place(_ a: CGRect) { area = a; if !moving { fit() } }
    func appear(_ on: Bool) {
        guard on else { if open { close() }; panel?.orderOut(nil); return }
        let p = panel ?? make(); panel = p
        if !p.isVisible { p.orderFrontRegardless() }
    }
    private func make() -> Floating {
        let p = Floating(StripView(strip: self).environment(Store.shared), title: "AI Command Center widget", level: .popUpMenu)
        p.appearance = NSAppearance(named: .darkAqua); p.ignoresMouseEvents = false; p.setFrame(stage, display: false); return p
    }
    func end() { later?.cancel(); watching?.cancel(); open = false; panel?.close(); panel = nil }

    /// Where the strip is now. The open card grows towards the middle of the screen, and moves up or down as far as it has to, to stay on it.
    private func goal(_ open: Bool) -> CGRect {
        let s = small, w = way
        let x: CGFloat = area.minX + Strip.gap + spot.x * w.width, y: CGFloat = area.maxY - Strip.gap - s.height - spot.y * w.height
        let r = CGRect(x: x.rounded(), y: y.rounded(), width: s.width, height: s.height)
        guard open else { return r }
        let h = min(tall, most), low = area.minY + h / 2 + Strip.gap, high = area.maxY - h / 2 - Strip.gap, mid = min(max(r.midY, low), high)
        return CGRect(x: left ? r.minX : r.maxX - wide, y: (mid - h / 2).rounded(), width: wide, height: h)
    }
    /// soft: it grows or shrinks there, and until it has arrived the window also holds where it came from, so nothing is cut off.
    func fit(soft: Bool = false, open next: Bool? = nil) {
        left = spot.x < 0.5
        let will = next ?? open, r = goal(will), room: CGFloat = will ? 30 : Strip.gap, new = r.insetBy(dx: -room, dy: -room)
        guard r != rect || stage.isEmpty else { open = will; return }
        later?.cancel()
        guard soft, !stage.isEmpty, !still else { open = will; rect = r; stand(new); return }
        stand(new.union(stage)); beat += 1; open = will; rect = r
        later = Task { try? await Task.sleep(for: .milliseconds(700)); if !Task.isCancelled { stand(new) } }
    }
    private func stand(_ f: CGRect) { stage = f; panel?.setFrame(f, display: true) }

    // ---- Open and closed ----
    func unfold() { guard !open, !moving else { return }; since = .now; fit(soft: true, open: true); if !pinned { watch() } }
    func close() { guard open else { return }; watching?.cancel(); fit(soft: true, open: false) }
    func measured(_ h: CGFloat) { let t = 2 * (h / 2).rounded(.up); guard t > 0, t != tall else { return }; tall = t; if open { fit(soft: true) } }
    /// The second half of a double click lands on the card, and nobody meant to press what appeared there.
    func pick(_ r: Route) { guard Date.now.timeIntervalSince(since) > 0.45 else { return }; close(); System.shared.open(r) }
    /// It closes a moment after the pointer has gone. A pointer that hasn't moved since it opened doesn't count as gone.
    private func watch() {
        let start = NSEvent.mouseLocation
        watching = Task {
            var moved = false
            var away = 0
            while open, !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(100))
                let p = NSEvent.mouseLocation, here = rect.insetBy(dx: -8, dy: -8).contains(p)
                moved = moved || p != start; away = here || !moved ? 0 : away + 100
                if away >= 700 { close() }
            }
        }
    }

    // ---- Moving it ----
    /// It follows the pointer until you let go. Close to a side it then glides to the edge, anywhere else it stays.
    func drag() {
        guard !open, !moving else { return }
        moving = true
        let start = NSEvent.mouseLocation, from = spot
        Task {
            while NSEvent.pressedMouseButtons & 1 == 1 {
                let p = NSEvent.mouseLocation, w = way
                spot = CGPoint(x: min(1, max(0, from.x + (p.x - start.x) / w.width)), y: min(1, max(0, from.y - (p.y - start.y) / w.height)))
                fit(); try? await Task.sleep(for: .milliseconds(8))
            }
            await settle(); moving = false; fit()
        }
    }
    private func settle() async {
        let w = way, x = spot.x, y = spot.y
        spot = CGPoint(x: x * w.width < Strip.near ? 0 : (1 - x) * w.width < Strip.near ? 1 : x, y: abs(y - 0.5) * w.height < 12 ? 0.5 : y)
        var all = Strip.saved(); all[id] = [Double(spot.x), Double(spot.y)]; UserDefaults.standard.set(all, forKey: "strips")
        left = spot.x < 0.5
        let r = goal(false), new = r.insetBy(dx: -Strip.gap, dy: -Strip.gap)
        guard r != rect, !still, let panel else { return }
        rect = r; stage = new
        glide(panel, new); try? await Task.sleep(for: .milliseconds(350))
    }
    private func glide(_ p: NSWindow, _ to: NSRect) { NSAnimationContext.runAnimationGroup { c in c.duration = 0.32; c.timingFunction = CAMediaTimingFunction(name: .easeOut); p.animator().setFrame(to, display: true) } }
}

// ---- What it looks like ----
struct StripView: View {
    let strip: Strip
    @Environment(Store.self) private var store
    @State private var below = false
    @State private var over = false
    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.clear
            if store.l.has {
                glass.frame(width: strip.rect.width, height: strip.rect.height).offset(x: strip.rect.minX, y: -strip.rect.maxY).animation(strip.still ? nil : .spring(duration: 0.5, bounce: 0.12), value: strip.beat)
                    .offset(x: -strip.stage.minX, y: strip.stage.maxY)
            }
        }
        // The strip is small, so a little room around it counts as well.
        .contentShape(Rectangle()).onHover { over = $0 }.onTapGesture { strip.unfold() }
        .gesture(DragGesture(minimumDistance: 5).onChanged { _ in strip.drag() }, including: strip.open ? .subviews : .all).allowsWindowActivationEvents(true)
        .onChange(of: count) { strip.fit() }
        .font(.system(size: 13.5)).foregroundStyle(Look.ink).tint(Look.blue).environment(\.colorScheme, .dark)
    }
    private var count: Int { store.plans.count + (Strip.showsMac ? 1 : 0) }
    private var glass: some View {
        let shape = RoundedRectangle(cornerRadius: strip.open ? 30 : 13, style: .continuous), side: Alignment = strip.left ? .leading : .trailing
        let black = LinearGradient(stops: [.init(color: Color(0x262629), location: 0), .init(color: Color(0x131315), location: 0.2), .init(color: Color(0x0a0a0c), location: 1)], startPoint: .top, endPoint: .bottom)
        return shape.fill(black)
            .overlay(alignment: side) { if strip.open { card.transition(.opacity) } }
            .overlay(alignment: side) { StripRings().accessibilityAction { strip.unfold() }.opacity(strip.open ? 0 : 1).allowsHitTesting(false).accessibilityHidden(strip.open) }
            .clipShape(shape).overlay { shape.strokeBorder(Color.white.opacity(strip.open ? 0.18 : 0.24), lineWidth: 0.5).allowsHitTesting(false) }
            .brightness(over && !strip.open ? 0.05 : 0)
            .background { shape.fill(Color.black).shadow(color: .black.opacity(strip.open ? 0.36 : 0.26), radius: strip.open ? 11 : 2.5, y: strip.open ? 9 : 1) }
    }
    /// The same card as in the corner of the window. If there's more further down, it fades out there.
    private var card: some View {
        let fade = LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: 0.86), .init(color: .black.opacity(below ? 0.15 : 1), location: 1)], startPoint: .top, endPoint: .bottom)
        return ScrollView {
            Details(titles: store.l.ui.widgetTitles != .bool(false), most: 3) { strip.pick($0) }.frame(width: strip.wide).fixedSize(horizontal: false, vertical: true)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { strip.measured($0) }
        }
        .scrollIndicators(.never).scrollBounceBehavior(.basedOnSize)
        .onScrollGeometryChange(for: Bool.self) { g in g.contentSize.height - g.visibleRect.maxY > 4 } action: { _, n in below = n }
        .mask { fade }.frame(width: strip.wide, height: min(strip.tall, strip.most)).accessibilityElement(children: .contain).accessibilityLabel("Status")
    }
}

/// What there is to show right now in one sentence, for VoiceOver.
enum Glance {
    static func summary(_ store: Store) -> String {
        let l = store.l, w = l.waiting.int, m = store.now.memory, level = m.level.str
        guard l.has else { return "Loading" }
        let plans: [String] = store.plans.map { a -> String in
            let p = l.limits[a]; guard let n = p.now.left.double else { return "\(Words.name(a)) not known" }
            return "\(Words.name(a)) \(Int(n))% left" + (p.long.has && p.now.label == p.long.label ? " this week" : "")
        }
        let pressure = level.isEmpty || level == "normal" ? "" : ", pressure \(Words.levels[level] ?? level)"
        let memory = Strip.showsMac ? " Memory \(used(m))% used\(pressure)." : ""
        return "\(l.working.int > 0 ? "\(l.working.int) working" : "Nothing running"), \(w > 0 ? Words.plural(w, "new reply", "new replies") : "nothing new"). \(plans.joined(separator: ", ")).\(memory)"
    }
    static func used(_ m: JSON) -> Int { Int(((m.used.double ?? 0) / max(1, m.total.double ?? 1) * 100).rounded()) }
}

private enum Alarm { case low, out }
/// The closed strip: what is being worked on, each plan, and this Mac.
private struct StripRings: View {
    @Environment(Store.self) private var store
    var body: some View {
        let l = store.l
        VStack(spacing: 5) {
            Turn(sessions: l.sessions.list) { s in Doing(s: s, waiting: l.waiting.int) }.frame(width: 20, height: 20).padding(.bottom, 2)
            ForEach(store.plans, id: \.self) { plan($0, l.limits[$0].now.left.double) }
            if Strip.showsMac { mac(store.now.memory) }
        }
        .padding(.top, 3).padding(.bottom, 9).frame(width: 26).fixedSize()
        .accessibilityElement(children: .ignore).accessibilityLabel("Status: \(Glance.summary(store))").accessibilityAddTraits(.isButton)
    }
    private func plan(_ a: String, _ left: Double?) -> some View {
        var alarm: Alarm?
        if let left { alarm = left <= 0 ? .out : left < 15 ? .low : nil }
        return Share(color: Look.ai(a), value: left, alarm: alarm) { logo(a).opacity(alarm == .out ? 0.4 : 1) }
    }
    private func mac(_ m: JSON) -> some View {
        let level = m.level.str, alarm: Alarm? = level == "critical" ? .out : level == "warning" ? .low : nil
        let color = alarm == .out ? Color(0xff8078) : alarm == .low ? Color(0xf5b14c) : Color(0xa9a9b1)
        return Share(color: color, value: Double(Glance.used(m)), alarm: alarm) { Image(systemName: alarm == nil ? "memorychip" : "exclamationmark.triangle.fill").font(.system(size: 9.5, weight: .medium)).foregroundStyle(alarm == nil ? Color(0xc4c4ca) : color) }
    }
    /// The logos have different margins and weights. These sizes make them look equally large.
    private func logo(_ ai: String) -> some View {
        let name = ["claude": "claude-spark", "chatgpt": "openai", "grok": "grok"][ai] ?? "gemini", size: CGFloat = ai == "chatgpt" ? 22 : ai == "grok" ? 11 : 12.5
        return Image(name).resizable().scaledToFit().frame(width: size, height: size).frame(width: 14, height: 14)
    }
}
/// A share as a ring, with the number beneath. When it needs attention, the number stands in a filled field, so it doesn't take color to see it.
private struct Share<Middle: View>: View {
    let color: Color, value: Double?, alarm: Alarm?; @ViewBuilder let middle: Middle
    var body: some View {
        VStack(spacing: 2) {
            Ring(color: color, left: value) { middle }
            number.foregroundStyle(alarm == nil ? Look.ink : Color(0x0b0b0c)).padding(.horizontal, 1).frame(minWidth: 18).frame(height: 10)
                .background { if let alarm { RoundedRectangle(cornerRadius: 3.5, style: .continuous).fill(alarm == .out ? Color(0xff8078) : Color(0xf5b14c)) } }.padding(.vertical, -1)
        }.frame(width: 26, height: 30)
    }
    private var number: some View {
        Text(value.map { "\(Int($0))" } ?? "–").font(.system(size: 10, weight: alarm == nil ? .semibold : .bold)).monospacedDigit().kerning(-0.1).fixedSize().contentTransition(.numericText(value: value ?? 0)).animation(.spring(duration: 0.5), value: value)
    }
}
/// A ring for this size: a lighter groove and a softer light than the large ones, so the color of each AI stays clear.
private struct Ring<Middle: View>: View {
    let color: Color, left: Double?; var width: CGFloat = 2, busy = false; @ViewBuilder let middle: Middle
    var body: some View {
        let part: CGFloat = max(0.0001, min(1, (left ?? 0) / 100))
        ZStack {
            Circle().stroke(Color.white.opacity(0.19), lineWidth: width)
            if left != nil {
                Circle().trim(from: 0, to: part).stroke(color, style: StrokeStyle(lineWidth: width, lineCap: .round)).rotationEffect(.degrees(-90)).shadow(color: color.opacity(0.35), radius: 2)
                Circle().trim(from: 0, to: part).stroke(Color.white.opacity(0.35), style: StrokeStyle(lineWidth: width * 0.36, lineCap: .round)).rotationEffect(.degrees(-90))
            }
            if busy { Orbit(width: width).padding(-width / 2) }
            middle
        }.padding(width / 2).frame(width: 20, height: 20).animation(.spring(duration: 0.9, bounce: 0.1), value: left)
    }
}
/// The session in progress: the AI's icon in a white ring that fills with the steps, or with light running around it. Otherwise how many answers wait, or a check mark.
private struct Doing: View {
    let s: JSON?, waiting: Int
    var body: some View {
        ZStack {
            if let s { session(s).id(s.id).transition(swap) }
            else if waiting > 0 { badge.transition(swap) }
            else { Image(systemName: "checkmark").font(.system(size: 11.5, weight: .bold)).foregroundStyle(Color(0x4cd06f)).transition(swap) }
        }.animation(.spring(duration: 0.5, bounce: 0.25), value: s?.id ?? (waiting > 0 ? "waiting" : "idle"))
    }
    private var swap: AnyTransition { .scale(scale: 0.5).combined(with: .opacity) }
    private var badge: some View {
        let long = waiting > 99
        return Text(long ? "99+" : "\(waiting)").font(.system(size: long ? 10 : 10.5, weight: .bold)).monospacedDigit().fixedSize().contentTransition(.numericText()).foregroundStyle(.white).padding(.horizontal, long ? 0 : 4).frame(minWidth: long ? 22 : 18).frame(height: 18).background(Color(0x0a4fc0), in: Capsule())
    }
    private func session(_ s: JSON) -> some View {
        let who: [String] = s.providers.list.map(\.str), group = s.kind.str == "group" && who.count != 1, steps = s.tasks.has
        let part: Double? = steps ? (s.tasks.done.double ?? 0) / max(1, s.tasks.total.double ?? 1) * 100 : nil
        return Ring(color: Color(0xf2f2f5), left: part, width: 1.75, busy: !steps) {
            if group { dots(Array((who.isEmpty ? Store.order : who).prefix(4))) } else { Avatar(ai: who.first ?? "claude", size: 14).environment(\.colorScheme, .light) }
        }
    }
    /// A group is a white disc with a dot for each AI.
    private func dots(_ ais: [String]) -> some View {
        let two: [CGPoint] = [CGPoint(x: 4.5, y: 7), CGPoint(x: 9.5, y: 7)], three: [CGPoint] = [CGPoint(x: 7, y: 4), CGPoint(x: 4.5, y: 8.5), CGPoint(x: 9.5, y: 8.5)]
        let four: [CGPoint] = [CGPoint(x: 4.5, y: 4.5), CGPoint(x: 9.5, y: 4.5), CGPoint(x: 4.5, y: 9.5), CGPoint(x: 9.5, y: 9.5)], at = ais.count == 2 ? two : ais.count == 3 ? three : four
        return ZStack { Circle().fill(Color.white); ForEach(Array(ais.enumerated()), id: \.offset) { i, a in Circle().fill(Look.ai(a)).frame(width: 4, height: 4).position(at[i]) } }.frame(width: 14, height: 14).environment(\.colorScheme, .light)
    }
}
