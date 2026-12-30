// The look: quiet plates around one piece of black glass, on which everything that is measured glows.
import AppKit
import SwiftUI

extension Color {
    init(_ hex: UInt32, _ alpha: Double = 1) { self.init(.sRGB, red: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255, blue: Double(hex & 255) / 255, opacity: alpha) }
    /// One color for light and one for dark.
    static func pair(_ light: Color, _ dark: Color) -> Color {
        let l = NSColor(light), d = NSColor(dark)
        return Color(nsColor: NSColor(name: nil) { $0.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? d : l })
    }
}

enum Look {
    static let bg = Color.pair(Color(0xececed), Color(0x0d0d0f)), lamp = Color.pair(.white, Color(0x28282c))
    static let ink = Color.pair(Color(0x1b1b1d), Color(0xf5f5f7)), ink2 = Color.pair(Color(0x626267), Color(0xa6a6ad)), ink3 = Color(0x85858b)
    static let line = Color.pair(Color(0, 0.09), Color(0xffffff, 0.11)), fill = Color.pair(Color(0, 0.05), Color(0xffffff, 0.08)), fill2 = Color.pair(Color(0, 0.11), Color(0xffffff, 0.16))
    static let face1 = Color.pair(.white, Color(0x222225)), face2 = Color.pair(Color(0xf8f8f9), Color(0x18181a)), pane = Color.pair(Color(0xfdfdfd), Color(0x161618))
    static let edge = Color.pair(.white, Color(0xffffff, 0.13)), rim = Color.pair(Color(0, 0.055), Color(0xffffff, 0.07))
    static let blue = Color(0x1c70e6), blue2 = Color(0x0b5ccf), blueText = Color.pair(Color(0x0062cc), Color(0x66b2ff))
    static let bubble = Color.pair(Color(0xe9e9eb), Color(0x37373b)), bubbleLow = Color.pair(Color(0xe4e4e7), Color(0x2f2f33))
    static let red = Color.pair(Color(0xcd001e), Color(0xff7a75)), green = Color.pair(Color(0x1c7c34), Color(0x4cd06f)), amber = Color.pair(Color(0x8f5300), Color(0xf5b14c))
    static func ai(_ id: String) -> Color {
        switch id {
        case "claude": return .pair(Color(0xec6420), Color(0xf26a25))
        case "chatgpt": return .pair(Color(0x00a383), Color(0x00ab8c))
        case "gemini": return .pair(Color(0x6a4ce2), Color(0x9181f0))
        case "grok": return .pair(Color(0xb31e7d), Color(0xd43cba))
        case "duet": return .pair(Color(0x8e4c2c), Color(0xb05861))
        default: return .pair(Color(0x6d6d73), Color(0xd9d9df))
        }
    }
    static func level(_ level: String) -> Color { level == "warning" ? Color(0xf5b14c) : level == "critical" ? Color(0xff6b63) : ai("mac") }
}

extension View {
    /// A quiet plate.
    func plate(_ radius: CGFloat = 26) -> some View {
        background { RoundedRectangle(cornerRadius: radius, style: .continuous).fill(LinearGradient(colors: [Look.face1, Look.face2], startPoint: .top, endPoint: .bottom)).overlay { RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(LinearGradient(colors: [Look.edge, Look.rim], startPoint: .top, endPoint: .bottom), lineWidth: 0.75) }.shadow(color: .black.opacity(0.12), radius: 14, y: 8) }
    }
    /// Black glass, the same in both looks. What's on it glows.
    func slab(_ radius: CGFloat = 30) -> some View {
        environment(\.colorScheme, .dark).background {
            let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
            shape.fill(Color(0x0a0a0c)).overlay { shape.fill(EllipticalGradient(colors: [Color(0x45454b), Color(0x1d1d20), Color(0x0a0a0c)], center: UnitPoint(x: 0.5, y: -0.5), startRadiusFraction: 0, endRadiusFraction: 1.3)) }
                .overlay { shape.strokeBorder(LinearGradient(colors: [.white.opacity(0.26), .white.opacity(0.09)], startPoint: .top, endPoint: .bottom), lineWidth: 0.75) }
                .shadow(color: .black.opacity(0.2), radius: 18, y: 12)
        }
    }
    /// The system's own glass, where there is one.
    @ViewBuilder func glass(_ shape: some Shape = Capsule(), tint: Color? = nil) -> some View {
        if #available(macOS 26, *) { glassEffect(.regular.tint(tint).interactive(), in: shape) } else { background(.regularMaterial, in: shape).overlay { shape.stroke(Look.line, lineWidth: 0.5) } }
    }
    func quiet() -> some View { foregroundStyle(Look.ink2) }
}

// ---- Buttons ----
struct Pill: ButtonStyle {
    var primary = false, small = false
    @Environment(\.isEnabled) private var on
    @State private var over = false
    func makeBody(configuration c: Configuration) -> some View {
        c.label.font(.system(size: small ? 12.5 : 13.5, weight: .medium)).lineLimit(1).padding(.horizontal, small ? 12 : 16).frame(height: small ? 26 : 32)
            .foregroundStyle(primary ? .white : Look.ink).background(primary ? AnyShapeStyle(LinearGradient(colors: [Look.blue, Look.blue2], startPoint: .top, endPoint: .bottom)) : AnyShapeStyle(over ? Look.fill2 : Look.fill), in: Capsule())
            .opacity(on ? 1 : 0.5).scaleEffect(c.isPressed ? 0.97 : 1).animation(.spring(duration: 0.25), value: c.isPressed).onHover { over = $0 }.contentShape(Capsule())
    }
}
struct Wordy: ButtonStyle {
    var danger = false
    @State private var over = false
    func makeBody(configuration c: Configuration) -> some View { c.label.foregroundStyle(danger ? Look.red : Look.blueText).underline(over).opacity(c.isPressed ? 0.6 : 1).onHover { over = $0 }.contentShape(Rectangle()) }
}
struct Round: ButtonStyle {
    var size: CGFloat = 32, on = false
    @State private var over = false
    @Environment(\.isEnabled) private var able
    func makeBody(configuration c: Configuration) -> some View {
        c.label.font(.system(size: size * 0.47, weight: .medium)).foregroundStyle(on ? Look.blueText : over ? Look.ink : Look.ink2).frame(width: size, height: size)
            .background(over && able ? Look.fill : .clear, in: Circle()).opacity(able ? 1 : 0.35).scaleEffect(c.isPressed ? 0.9 : 1).onHover { over = $0 }.contentShape(Circle())
    }
}
/// A row that lights up under the pointer and gives a little when it's pressed.
struct RowStyle: ButtonStyle {
    var chosen = false, radius: CGFloat = 16
    @State private var over = false
    func makeBody(configuration c: Configuration) -> some View {
        c.label.contentShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
            .background(chosen ? Look.fill2 : over ? Look.fill : .clear, in: RoundedRectangle(cornerRadius: radius, style: .continuous)).scaleEffect(c.isPressed ? 0.99 : 1).onHover { over = $0 }
    }
}
extension ButtonStyle where Self == Pill { static var pill: Pill { Pill() }; static var primary: Pill { Pill(primary: true) }; static var smallPill: Pill { Pill(small: true) } }
extension ButtonStyle where Self == Wordy { static var wordy: Wordy { Wordy() }; static var danger: Wordy { Wordy(danger: true) } }
extension ButtonStyle where Self == Round { static var round: Round { Round() } }

// ---- Faces ----
/// Pictures you put into the folder “logos” next to your data. The app itself comes without the companies' logos, because they may only be passed on with permission.
/// openai.png and, for dark backgrounds, openai-dark.png. The README has all the names.
enum Own {
    private static let all: [String: NSImage] = {
        let env = ProcessInfo.processInfo.environment, home = env["ACC_HOME"].map { URL(fileURLWithPath: $0) } ?? URL.homeDirectory.appending(path: ".ai-command-center")
        // With the sample data there are none, unless a test names a folder.
        guard let folder = Engine.demo ? env["ACC_LOGOS"].map({ URL(fileURLWithPath: $0) }) : home.appending(path: "logos") else { return [:] }
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        var found: [String: NSImage] = [:]
        for f in files where f.pathExtension.lowercased() == "png" { if let i = NSImage(contentsOf: f), i.size.height > 0 { found[f.deletingPathExtension().lastPathComponent] = i } }
        return found
    }()
    static func has(_ name: String) -> Bool { all[name] != nil }
    static func picture(_ name: String, dark: Bool) -> NSImage? { (dark ? all[name + "-dark"] : nil) ?? all[name] }
    /// Width by height.
    static func shape(_ name: String) -> CGFloat { all[name].map { $0.size.width / $0.size.height } ?? 1 }
}
/// One of your own pictures, as big as it's allowed to be.
struct OwnPicture: View {
    let name: String
    @Environment(\.colorScheme) private var scheme
    init(_ name: String) { self.name = name }
    var body: some View { if let i = Own.picture(name, dark: scheme == .dark) { Image(nsImage: i).resizable() } }
}
/// An AI as a contact: the first letters of its name on its color, or its logo if you've added that yourself.
struct Avatar: View {
    let ai: String; var size: CGFloat = 34
    private static let logos = ["claude": "claude-icon", "chatgpt": "openai", "gemini": "gemini", "grok": "grok", "duet": "duet"]
    private var own: Bool { Avatar.logos[ai].map(Own.has) ?? false }
    var body: some View {
        ZStack {
            if own { logo } else if ai == "you" { Circle().fill(Look.fill2); Image(systemName: "person.fill").font(.system(size: size * 0.45)).foregroundStyle(Look.ink2) } else {
                let sign = Words.sign(ai)
                Circle().fill(sign.isEmpty ? Look.fill2 : Look.ai(ai).mix(with: .black, by: 0.18))
                Text(sign).font(.system(size: size * 0.42, weight: .semibold, design: .rounded)).foregroundStyle(.white).fixedSize()
            }
        }
        .frame(width: size, height: size).clipShape(Circle()).overlay { if ai == "you" || own && ai != "claude" { Circle().strokeBorder(Look.line, lineWidth: 0.5) } }.accessibilityElement(children: .ignore).accessibilityLabel(Words.name(ai))
    }
    @ViewBuilder private var logo: some View {
        switch ai {
        case "claude": OwnPicture("claude-icon")
        case "chatgpt": Circle().fill(Color.pair(.white, Color(0x0d0d0f))); OwnPicture("openai")
        case "gemini": Circle().fill(Color.pair(.white, Color(0x0d0d0f))); OwnPicture("gemini").scaledToFit().frame(width: size * 0.58)
        case "grok": Circle().fill(Color(0x050505)); OwnPicture("grok").scaledToFit().frame(width: size * 0.6).environment(\.colorScheme, .dark)
        default: Circle().fill(Color(0xfafaf8)); OwnPicture("duet").scaledToFit().frame(width: size * 1.04)
        }
    }
}
/// The same without the circle, for the middle of a ring. size: of the logo, because the logos have different margins and weights.
struct Sign: View {
    let ai: String, letters: CGFloat, size: CGFloat
    static func logo(_ ai: String) -> String { ["claude": "claude-spark", "chatgpt": "openai", "grok": "grok"][ai] ?? "gemini" }
    var body: some View {
        if Own.has(Sign.logo(ai)) { OwnPicture(Sign.logo(ai)).scaledToFit().frame(width: size, height: size) } else { Text(Words.sign(ai)).font(.system(size: letters, weight: .semibold, design: .rounded)).foregroundStyle(Look.ink).fixedSize() }
    }
}
/// The faces of a group, one over the other.
struct GroupAvatar: View {
    let ais: [String]; var size: CGFloat = 42
    var body: some View {
        let n = min(4, ais.count), small = size * (n > 2 ? 0.52 : 0.64)
        ZStack {
            ForEach(Array(ais.prefix(4).enumerated()), id: \.offset) { i, a in
                let at = n < 2 ? CGPoint(x: 0.5, y: 0.5) : n == 2 ? [CGPoint(x: 0.32, y: 0.32), CGPoint(x: 0.68, y: 0.68)][i] : n == 3 ? [CGPoint(x: 0.5, y: 0.27), CGPoint(x: 0.26, y: 0.7), CGPoint(x: 0.74, y: 0.7)][i] : [CGPoint(x: 0.27, y: 0.27), CGPoint(x: 0.73, y: 0.27), CGPoint(x: 0.27, y: 0.73), CGPoint(x: 0.73, y: 0.73)][i]
                Avatar(ai: a, size: n < 2 ? size : small).position(x: at.x * size, y: at.y * size)
            }
        }.frame(width: size, height: size).accessibilityElement().accessibilityLabel(Words.list(ais.map(Words.name)))
    }
}

// ---- What moves ----
// These run in the system's own animation layer, so they cost the app nothing while an AI works.
struct Orbit: NSViewRepresentable {
    var width: CGFloat = 5
    func makeNSView(context: Context) -> NSView { Spinner(width) }
    func updateNSView(_ v: NSView, context: Context) {}
    private final class Spinner: NSView {
        let light = CAGradientLayer(), ring = CAShapeLayer(), w: CGFloat
        init(_ w: CGFloat) {
            self.w = w; super.init(frame: .zero); wantsLayer = true
            light.type = .conic; light.startPoint = CGPoint(x: 0.5, y: 0.5); light.endPoint = CGPoint(x: 0.5, y: 0)
            light.colors = [NSColor.clear.cgColor, NSColor.clear.cgColor, NSColor.white.withAlphaComponent(0.95).cgColor, NSColor.clear.cgColor]; light.locations = [0, 0.58, 0.96, 1]
            ring.fillColor = nil; ring.strokeColor = NSColor.black.cgColor; ring.lineWidth = w; light.mask = ring; layer?.addSublayer(light)
        }
        required init?(coder: NSCoder) { nil }
        override func layout() { super.layout(); CATransaction.begin(); CATransaction.setDisableActions(true); light.frame = bounds; ring.frame = bounds; ring.path = CGPath(ellipseIn: bounds.insetBy(dx: w / 2, dy: w / 2), transform: nil); CATransaction.commit() }
        override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); guard window != nil else { return }; if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion { light.isHidden = true; return }
            let a = CABasicAnimation(keyPath: "transform.rotation.z"); a.fromValue = 0; a.toValue = -2 * Double.pi; a.duration = 2.4; a.repeatCount = .infinity; a.isRemovedOnCompletion = false; light.add(a, forKey: "turn") }
        override func hitTest(_ p: NSPoint) -> NSView? { nil }
    }
}
struct Dots: View {
    var ai = "claude", ais: [String]? = nil
    var body: some View { let c = ais ?? [ai, ai, ai]; DotRow(colors: c.map { NSColor(Look.ai($0)) }).frame(width: CGFloat(c.count) * 11 - 4, height: 12).accessibilityHidden(true) }
}
private struct DotRow: NSViewRepresentable {
    let colors: [NSColor]
    func makeNSView(context: Context) -> Row { Row() }
    func updateNSView(_ v: Row, context: Context) { v.show(colors) }
    final class Row: NSView {
        private var dots: [CALayer] = [], colors: [NSColor] = []
        override init(frame: NSRect) { super.init(frame: frame); wantsLayer = true }
        required init?(coder: NSCoder) { nil }
        func show(_ c: [NSColor]) {
            if c.count != dots.count { dots.forEach { $0.removeFromSuperlayer() }; dots = c.map { _ in let d = CALayer(); d.cornerRadius = 3.5; d.opacity = 0.5; layer?.addSublayer(d); return d }; needsLayout = true; move() }
            colors = c; tint()
        }
        private func tint() { effectiveAppearance.performAsCurrentDrawingAppearance { for (d, c) in zip(dots, colors) { d.backgroundColor = c.cgColor } } }
        override func viewDidChangeEffectiveAppearance() { super.viewDidChangeEffectiveAppearance(); tint() }
        override func layout() { super.layout(); CATransaction.begin(); CATransaction.setDisableActions(true); for (i, d) in dots.enumerated() { d.frame = CGRect(x: CGFloat(i) * 11, y: bounds.midY - 3.5, width: 7, height: 7) }; CATransaction.commit() }
        override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); if window != nil { move() } }
        private func move() {
            guard window != nil, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else { return }
            for (i, d) in dots.enumerated() {
                let up = CAKeyframeAnimation(keyPath: "transform.translation.y"), lit = CAKeyframeAnimation(keyPath: "opacity"), g = CAAnimationGroup()
                up.values = [0, 3, 0, 0]; lit.values = [0.45, 1, 0.45, 0.45]; up.keyTimes = [0, 0.28, 0.6, 1]; lit.keyTimes = up.keyTimes
                up.calculationMode = .cubic; g.animations = [up, lit]; g.duration = 1.25; g.repeatCount = .infinity; g.beginTime = CACurrentMediaTime() + Double(i) * 0.16; g.fillMode = .backwards; g.isRemovedOnCompletion = false; d.add(g, forKey: "work")
            }
        }
        override func hitTest(_ p: NSPoint) -> NSView? { nil }
    }
}

// ---- What is measured ----
/// How much of a plan is left, as a glowing ring around its letters.
struct Gauge: View {
    let ai: String; var left: Double?; var size: CGFloat = 104; var busy = false
    @State private var shown = 0.0
    private var w: CGFloat { max(2.2, size * 0.068) }
    var body: some View {
        let c = Look.ai(ai)
        ZStack {
            Circle().stroke(Color.black.opacity(0.5), lineWidth: w * 1.3); Circle().stroke(Look.fill2, lineWidth: w * 0.9)
            if left != nil {
                Circle().trim(from: 0, to: max(0.0001, shown)).stroke(c, style: StrokeStyle(lineWidth: w, lineCap: .round)).shadow(color: c.opacity(0.75), radius: w * 1.1).shadow(color: c.opacity(0.4), radius: w * 2.4)
                Circle().trim(from: 0, to: max(0.0001, shown)).stroke(Color.white.opacity(0.72), style: StrokeStyle(lineWidth: w * 0.36, lineCap: .round))
            }
            if busy { Orbit(width: w).padding(-w / 2) }
            Sign(ai: ai, letters: size * 0.3, size: size * (ai == "chatgpt" ? 0.72 : 0.42)).rotationEffect(.degrees(90))
        }
        .rotationEffect(.degrees(-90)).padding(w / 2).frame(width: size, height: size)
        .onAppear { withAnimation(.spring(duration: 1.1, bounce: 0.1)) { shown = (left ?? 0) / 100 } }.onChange(of: left) { withAnimation(.spring(duration: 0.9, bounce: 0.1)) { shown = (left ?? 0) / 100 } }
        .accessibilityElement().accessibilityLabel(left.map { "\(Words.name(ai)): \(Int($0))% left" } ?? "\(Words.name(ai)): not known yet")
    }
}
struct Bar: View {
    let ai: String; let left: Double; var height: CGFloat = 6
    var body: some View {
        let c = Look.ai(ai)
        GeometryReader { g in Capsule().fill(Look.fill2).overlay(alignment: .leading) { Capsule().fill(LinearGradient(colors: [c, c.mix(with: .white, by: 0.45), c], startPoint: .top, endPoint: .bottom)).frame(width: max(height, g.size.width * min(1, max(0, left / 100)))).shadow(color: c.opacity(0.5), radius: 4) } }
            .frame(height: height).animation(.spring(duration: 0.9), value: left).accessibilityElement().accessibilityValue("\(Int(left))%")
    }
}
/// A big number whose digits roll over.
struct Num: View { let value: Int; var size: CGFloat = 46; var body: some View { Text("\(value)").font(.system(size: size, weight: .light)).monospacedDigit().kerning(-size * 0.04).contentTransition(.numericText(value: Double(value))).animation(.spring(duration: 0.5), value: value) } }
/// The last few minutes of one reading, with the newest at the right.
struct Trace: View {
    let points: [(at: Double, v: Double)]; var top = 100.0, span = 300_000.0, color = Look.ai("mac"), flip = false
    var body: some View {
        Canvas { g, size in
            guard let end = points.last?.at, points.count > 1 else { return }
            let w = size.width - 6, p = points.filter { $0.at > end - span * 1.05 }.map { CGPoint(x: w * (1 - (end - $0.at) / span), y: { let f = min(1, $0 / top) * 0.9; return size.height * (flip ? f + 0.05 : 0.95 - f) }($0.v)) }
            var line = Path(); line.addLines(p)
            var area = line; area.addLine(to: CGPoint(x: p.last!.x, y: flip ? 0 : size.height)); area.addLine(to: CGPoint(x: p[0].x, y: flip ? 0 : size.height)); area.closeSubpath()
            let fade = GraphicsContext.Shading.linearGradient(Gradient(stops: [.init(color: color.opacity(0), location: 0), .init(color: color, location: 0.22)]), startPoint: .zero, endPoint: CGPoint(x: w, y: 0))
            var soft = g; soft.opacity = 0.1; soft.fill(area, with: fade); soft.opacity = 0.16; soft.stroke(line, with: fade, style: StrokeStyle(lineWidth: 6, lineJoin: .round))
            g.stroke(line, with: fade, style: StrokeStyle(lineWidth: 1.8, lineCap: .round, lineJoin: .round))
            var lit = g; lit.addFilter(.shadow(color: color, radius: 5)); lit.fill(Path(ellipseIn: CGRect(x: p.last!.x - 3, y: p.last!.y - 3, width: 6, height: 6)), with: .color(.white))
        }.accessibilityHidden(true)
    }
}

// ---- States ----
struct Empty<Actions: View>: View {
    let icon: String, title: String; var text = ""; @ViewBuilder var actions: Actions
    var body: some View { VStack(spacing: 8) { Image(systemName: icon).font(.system(size: 34, weight: .light)).foregroundStyle(Look.ink3).padding(.bottom, 6).accessibilityHidden(true); Text(title).font(.system(size: 17, weight: .semibold)); if !text.isEmpty { Text(text).quiet().multilineTextAlignment(.center).frame(maxWidth: 380) }; HStack { actions }.padding(.top, 8) }.frame(maxWidth: .infinity, maxHeight: .infinity).padding(30) }
}
extension Empty where Actions == EmptyView { init(icon: String, title: String, text: String = "") { self.init(icon: icon, title: title, text: text) { EmptyView() } } }
/// What didn't load, and a way out.
struct Failed: View { let error: String; let retry: () async -> Void; var body: some View { HStack(spacing: 10) { Image(systemName: "exclamationmark.triangle").foregroundStyle(Look.red); Text(error).quiet(); Button("Try again") { Task { await retry() } }.buttonStyle(.wordy) }.padding(.vertical, 10) } }
/// Gray shapes where rows will be.
struct Waiting: View {
    var rows = 3, bubbles = false
    var body: some View {
        VStack(alignment: .leading, spacing: 18) { ForEach(0..<rows, id: \.self) { i in
            if bubbles { RoundedRectangle(cornerRadius: 18).fill(Look.fill).frame(width: [280, 200, 340, 240, 300][i % 5], height: [40, 34, 64, 40, 52][i % 5]).frame(maxWidth: .infinity, alignment: i % 3 == 1 ? .trailing : .leading) }
            else { HStack(spacing: 12) { Circle().fill(Look.fill).frame(width: 38, height: 38); VStack(alignment: .leading, spacing: 7) { Capsule().fill(Look.fill).frame(width: 150, height: 11); Capsule().fill(Look.fill).frame(width: 230, height: 9) } } }
        } }.phaseAnimator([1, 0.5]) { v, o in v.opacity(o) } animation: { _ in .easeInOut(duration: 0.9) }.accessibilityLabel("Loading")
    }
}
