// The controls every page is built from, so a choice, a dialog or a setting looks and works the same everywhere.
import AppKit
import SwiftUI

/// Example words in an empty field. With a color of their own, so nobody takes them for something that stands there.
func hint(_ s: String) -> Text { Text(s).foregroundStyle(Look.ink3) }

// ---- Choices ----
struct Choice<V: Hashable>: Identifiable {
    let value: V, label: String; var count = 0, ai: String?, icon: String?
    var id: V { value }
    init(_ value: V, _ label: String, count: Int = 0, ai: String? = nil, icon: String? = nil) { self.value = value; self.label = label; self.count = count; self.ai = ai; self.icon = icon }
}
/// One choice out of a few, with a highlight that slides to it. The arrow keys move it.
struct Segments<V: Hashable>: View {
    let label: String, value: V, options: [Choice<V>]; var fill = false, snug = false; let pick: (V) -> Void
    init(_ label: String, _ value: V, _ options: [Choice<V>], fill: Bool = false, snug: Bool = false, pick: @escaping (V) -> Void) { self.label = label; self.value = value; self.options = options; self.fill = fill; self.snug = snug; self.pick = pick }
    init(_ label: String, _ value: Binding<V>, _ options: [Choice<V>], fill: Bool = false, snug: Bool = false) { self.init(label, value.wrappedValue, options, fill: fill, snug: snug) { value.wrappedValue = $0 } }
    @Namespace private var lens
    var body: some View {
        HStack(spacing: 0) { ForEach(options) { o in
            let on = o.value == value
            Button { choose(o.value) } label: {
                HStack(spacing: 5) {
                    if let a = o.ai { Avatar(ai: a, size: 17).accessibilityHidden(true) }
                    if let i = o.icon { Image(systemName: i).font(.system(size: 12, weight: .medium)) }
                    Text(o.label).lineLimit(1)
                    if o.count > 0 { Text(o.count > 9999 ? Words.short(Double(o.count)) : "\(o.count)").monospacedDigit().foregroundStyle(Look.ink2).lineLimit(1) }
                }
                .font(.system(size: 12.5, weight: .medium)).padding(.horizontal, fill || snug ? 6 : 13).frame(maxWidth: fill ? .infinity : nil).frame(height: 27)
                .background { if on { Capsule().fill(Color.pair(.white, Color(0x5b5b61))).shadow(color: .black.opacity(0.14), radius: 1.5, y: 1).matchedGeometryEffect(id: "lens", in: lens) } }.contentShape(Capsule())
            }.buttonStyle(.plain).accessibilityLabel(o.count > 0 ? "\(o.label), \(o.count)" : o.label).accessibilityAddTraits(on ? .isSelected : [])
        } }
        .padding(3).background(Look.fill, in: Capsule()).focusable(interactions: .activate).onKeyPress(keys: [.leftArrow, .rightArrow, .home, .end]) { step($0.key) }
        .accessibilityElement(children: .contain).accessibilityLabel(label)
    }
    private func choose(_ v: V) { withAnimation(.spring(duration: 0.35, bounce: 0.15)) { pick(v) } }
    private func step(_ k: KeyEquivalent) -> KeyPress.Result {
        guard let i = options.firstIndex(where: { $0.value == value }), !options.isEmpty else { return .ignored }
        let n = k == .home ? 0 : k == .end ? options.count - 1 : (i + (k == .rightArrow ? 1 : -1) + options.count) % options.count
        choose(options[n].value); return .handled
    }
}
/// The system's own pop-up button: one choice out of many.
struct Pop: View {
    let label: String, value: String, options: [(id: String, name: String)]; var small = false; let pick: (String) -> Void
    init(_ label: String, _ value: String, _ options: [(id: String, name: String)], small: Bool = false, pick: @escaping (String) -> Void) { self.label = label; self.value = value; self.options = options; self.small = small; self.pick = pick }
    var body: some View {
        Picker(label, selection: Binding { value } set: { pick($0) }) { ForEach(options, id: \.id) { Text($0.name).tag($0.id) } }.pickerStyle(.menu).labelsHidden().controlSize(small ? .small : .regular).fixedSize()
    }
}
/// A switch that shows what the engine says, and asks it for a change.
struct Switch: View {
    let label: String, on: Bool; let change: (Bool) -> Void
    init(_ label: String, _ on: Bool, change: @escaping (Bool) -> Void) { self.label = label; self.on = on; self.change = change }
    @State private var wish: Bool?
    var body: some View {
        Toggle(label, isOn: Binding { wish ?? on } set: { wish = $0; change($0) }).toggleStyle(.switch).labelsHidden().accessibilityLabel(label)
            .onChange(of: on) { wish = nil }.task(id: wish) { if wish != nil { try? await Task.sleep(for: .seconds(3)); if !Task.isCancelled { wish = nil } } }
    }
}

// ---- Fields ----
struct SearchField: View {
    let placeholder: String; @Binding var text: String; var focus = 0; var onSubmit: () -> Void = {}
    @FocusState private var on: Bool
    var body: some View {
        HStack(spacing: 7) {
            Image(systemName: "magnifyingglass").font(.system(size: 13, weight: .medium)).foregroundStyle(Look.ink2).accessibilityHidden(true)
            TextField(placeholder, text: $text, prompt: hint(placeholder)).textFieldStyle(.plain).focused($on).onSubmit(onSubmit).accessibilityLabel(placeholder).onExitCommand { if text.isEmpty { on = false } else { text = "" } }
            if !text.isEmpty { Button { text = ""; on = true } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Look.ink3) }.buttonStyle(.plain).accessibilityLabel("Clear search") }
        }
        .padding(.horizontal, 11).frame(height: 32).background(Look.fill, in: Capsule()).overlay { Capsule(style: .circular).strokeBorder(Look.blue.opacity(on ? 0.62 : 0), lineWidth: 2.5) }.contentShape(Capsule()).onTapGesture { on = true }
        .task(id: focus) { if focus > 0 { try? await Task.sleep(for: .milliseconds(60)); on = true } }
    }
}
extension View {
    /// The look of a field to write in.
    func field(_ radius: CGFloat = 10) -> some View { textFieldStyle(.plain).padding(.horizontal, 11).padding(.vertical, 8).background(Look.fill, in: RoundedRectangle(cornerRadius: radius, style: .continuous)).overlay { RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(Look.line, lineWidth: 0.5) } }
}
/// A field with its name above it.
struct Named<Content: View>: View {
    let name: String; @ViewBuilder let content: Content
    init(_ name: String, @ViewBuilder content: () -> Content) { self.name = name; self.content = content() }
    var body: some View { VStack(alignment: .leading, spacing: 6) { Text(name).font(.system(size: 13, weight: .medium)); content.accessibilityLabel(name) }.frame(maxWidth: .infinity, alignment: .leading) }
}
/// A field that keeps what you write until you leave it or press Return.
struct Saved: View {
    let placeholder: String, value: String; var lines = 1; let save: (String) -> Void
    init(_ placeholder: String, _ value: String, lines: Int = 1, save: @escaping (String) -> Void) { self.placeholder = placeholder; self.value = value; self.lines = lines; self.save = save }
    @State private var text = ""
    @FocusState private var on: Bool
    var body: some View {
        TextField(placeholder, text: $text, prompt: hint(placeholder), axis: lines > 1 ? .vertical : .horizontal).lineLimit(lines...max(lines, lines * 3)).focused($on).field()
            .onAppear { text = value }.onChange(of: value) { if !on { text = value } }.onSubmit(keep).onChange(of: on) { if !on { keep() } }.onDisappear(perform: keep)
    }
    private func keep() { if text != value { save(text) } }
}

// ---- Settings ----
/// Lines on one plate, with thin rules between them, as in System Settings.
struct Inset<Content: View, Head: View>: View {
    var foot = ""; @ViewBuilder let content: Content; @ViewBuilder let head: Head
    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            head.font(.system(size: 15, weight: .semibold)).padding(.leading, 14).accessibilityAddTraits(.isHeader)
            Group(subviews: content) { parts in VStack(spacing: 0) { ForEach(parts) { p in p.frame(maxWidth: .infinity, alignment: .leading); if p.id != parts.last?.id { Divider().padding(.leading, 16) } } } }.plate(20)
            if !foot.isEmpty { Text(foot).font(.system(size: 13)).quiet().fixedSize(horizontal: false, vertical: true).padding(.horizontal, 16) }
        }
    }
}
extension Inset where Head == Text? { init(_ title: String = "", foot: String = "", @ViewBuilder content: () -> Content) { self.init(foot: foot, content: content) { title.isEmpty ? nil : Text(title) } } }
/// One setting: its name, what it means, and the control at the end.
struct Setting<End: View>: View {
    let name: String; var hint = "", icon: String?; @ViewBuilder let end: End
    init(_ name: String, _ hint: String = "", icon: String? = nil, @ViewBuilder end: () -> End) { self.name = name; self.hint = hint; self.icon = icon; self.end = end() }
    var body: some View {
        HStack(spacing: 14) {
            if let icon { Image(systemName: icon).font(.system(size: 16)).foregroundStyle(Look.ink2).frame(width: 22) }
            VStack(alignment: .leading, spacing: 2) { Text(name).fontWeight(.medium); if !hint.isEmpty { Text(hint).font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true) } }.accessibilityElement(children: .combine)
            Spacer(minLength: 8); end.layoutPriority(1)
        }.padding(.horizontal, 16).padding(.vertical, 9).frame(minHeight: 46)
    }
}
extension Setting where End == EmptyView { init(_ name: String, _ hint: String = "", icon: String? = nil) { self.init(name, hint, icon: icon) { EmptyView() } } }

// ---- Dialogs ----
/// The inside of a sheet: a title, a body that scrolls if it has to, and the buttons below. Escape closes it.
struct Paper<Content: View, Foot: View>: View {
    let title: String; var wide = false; @ViewBuilder let content: Content; @ViewBuilder let foot: Foot
    @Environment(\.dismiss) private var dismiss
    @State private var height: CGFloat = 80
    var body: some View {
        VStack(spacing: 0) {
            HStack { Text(title).font(.system(size: 20, weight: .semibold)).accessibilityAddTraits(.isHeader); Spacer(); Button { dismiss() } label: { Image(systemName: "xmark") }.buttonStyle(Round(size: 28)).keyboardShortcut(.cancelAction).accessibilityLabel("Close") }.padding(.leading, 22).padding(.trailing, 14).padding(.top, 16).padding(.bottom, 10)
            ScrollView { VStack(alignment: .leading, spacing: 14) { content }.frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 22).padding(.top, 4).padding(.bottom, 20).onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 } }.scrollBounceBehavior(.basedOnSize).frame(height: min(height, 540))
            Divider(); HStack(spacing: 8) { Spacer(minLength: 0); foot }.padding(.horizontal, 20).padding(.vertical, 14)
        }.frame(width: wide ? 600 : 480).font(.system(size: 13.5)).foregroundStyle(Look.ink).tint(Look.blue).background(Look.pane)
    }
}
/// The two buttons most dialogs have. The first one leaves everything as it is.
struct Buttons: View {
    let action: String; var cancel = "Cancel", busy = false; let run: () async -> Void
    @Environment(\.dismiss) private var dismiss
    var body: some View { Button(cancel) { dismiss() }.buttonStyle(.pill); Button(action) { Task { await run() } }.buttonStyle(.primary).disabled(busy).keyboardShortcut(.defaultAction) }
}
/// A question before something that can't be undone. Put one into a state and add `.asks($question)`.
struct Question: Identifiable { let id = UUID(); let title: String, text: String, action: String; var cancel = "Cancel"; let run: () async throws -> Void }
extension View { func asks(_ q: Binding<Question?>) -> some View { sheet(item: q) { QuestionView(q: $0) } } }
private struct QuestionView: View {
    let q: Question
    @Environment(\.dismiss) private var dismiss
    @State private var busy = false
    @State private var error: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(q.title).font(.system(size: 17, weight: .semibold)).accessibilityAddTraits(.isHeader); Text(q.text).quiet().fixedSize(horizontal: false, vertical: true)
            if let error { ErrorText(error) }
            HStack(spacing: 8) { // Return keeps things as they are.
                Button(q.cancel) { dismiss() }.buttonStyle(Wide()).keyboardShortcut(.defaultAction)
                Button(q.action) { busy = true; Task { do { try await q.run(); dismiss() } catch { self.error = error.localizedDescription; busy = false } } }.buttonStyle(Wide(danger: true)).disabled(busy)
            }.padding(.top, 12)
            Button("") { dismiss() }.keyboardShortcut(.cancelAction).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
        }.padding(24).frame(width: 340).font(.system(size: 13.5)).foregroundStyle(Look.ink).background(Look.pane).interactiveDismissDisabled(busy)
    }
}
private struct Wide: ButtonStyle {
    var danger = false
    func makeBody(configuration c: Configuration) -> some View { c.label.fontWeight(.semibold).foregroundStyle(danger ? Look.red : Look.ink).multilineTextAlignment(.center).padding(.horizontal, 8).frame(maxWidth: .infinity, minHeight: 38).background(danger ? AnyShapeStyle(Look.red.opacity(0.12)) : AnyShapeStyle(Look.fill2), in: Capsule()).opacity(c.isPressed ? 0.7 : 1).contentShape(Capsule()) }
}

// ---- Small parts ----
/// What went wrong, right where it happened.
struct ErrorText: View {
    let text: String; init(_ text: String) { self.text = text }
    var body: some View { Label(text, systemImage: "exclamationmark.circle").labelStyle(Tight()).font(.system(size: 13)).foregroundStyle(Look.red).fixedSize(horizontal: false, vertical: true).onAppear { NSAccessibility.post(element: NSApp.mainWindow ?? NSApp!, notification: .announcementRequested, userInfo: [.announcement: text, .priority: NSAccessibilityPriorityLevel.high.rawValue]) } }
}
/// What the engine knows, or why not, or gray shapes until then.
struct Loaded<Content: View>: View {
    let feed: Feed; var rows = 4, bubbles = false; @ViewBuilder let content: (JSON) -> Content
    init(_ feed: Feed, rows: Int = 4, bubbles: Bool = false, @ViewBuilder content: @escaping (JSON) -> Content) { self.feed = feed; self.rows = rows; self.bubbles = bubbles; self.content = content }
    var body: some View { if let d = feed.data { content(d) } else if let e = feed.error { Failed(error: e, retry: feed.load) } else { Waiting(rows: rows, bubbles: bubbles) } }
}
/// How something is doing, in a word, with a sign, never by color alone.
struct Tag: View {
    enum Kind { case good, bad, busy, warn, plain }
    let text: String, kind: Kind
    init(_ text: String, _ kind: Kind = .plain) { self.text = text; self.kind = kind }
    var body: some View {
        HStack(spacing: 5) {
            switch kind { case .good: Image(systemName: "checkmark.circle.fill"); case .bad: Image(systemName: "exclamationmark.triangle.fill"); case .warn: Image(systemName: "exclamationmark.circle.fill"); case .busy: ProgressView().controlSize(.mini); case .plain: SwiftUI.EmptyView() }
            Text(text).lineLimit(1)
        }.font(.system(size: 13)).foregroundStyle(kind == .good ? Look.green : kind == .bad ? Look.red : kind == .warn ? Look.amber : Look.ink2).fixedSize().accessibilityElement(children: .combine)
    }
}
/// “Live”, “Connecting”, “Problem”: how one source is doing.
struct Live: View {
    let state: String; var words: [String: String] = [:]
    var body: some View {
        let t = words[state] ?? ["live": "Live", "connecting": "Connecting", "error": "Problem", "missing": "Not found", "off": "Off"][state] ?? state.capitalized
        if state == "live" { HStack(spacing: 6) { Circle().fill(Look.green).frame(width: 7, height: 7).phaseAnimator([1, 0.35]) { v, o in v.opacity(o) } animation: { _ in .easeInOut(duration: 1.2) }; Text(t).foregroundStyle(Look.green) }.font(.system(size: 13)).fixedSize() } else { Tag(t, state == "error" ? .bad : state == "connecting" ? .busy : .plain) }
    }
}
/// The sign of a service: a plain symbol, or its logo if you've added that yourself.
struct Logo: View {
    let name: String; var size: CGFloat = 18, tinted = false
    private static let symbols = ["github": "chevron.left.forwardslash.chevron.right", "git": "arrow.triangle.branch", "cloudflare-workers": "bolt.horizontal", "cloudflare-pages": "globe", "cloudflare-d1": "cylinder.split.1x2", "cloudflare-r2": "externaldrive"]
    var body: some View {
        Group {
            if Own.has(name) { if tinted, let i = Own.picture(name, dark: false) { Image(nsImage: i).renderingMode(.template).resizable().scaledToFit() } else { OwnPicture(name).scaledToFit() } } else { Image(systemName: Logo.symbols[name] ?? "cloud").font(.system(size: size * 0.72, weight: .medium)) }
        }.frame(width: size, height: size).accessibilityHidden(true)
    }
}
/// The name of one of the tools. Two of the logos you can add are the name itself.
struct Tool: View {
    let ai: String, name: String
    var body: some View {
        let l: (String, CGFloat, Bool) = ["claude": ("claude-code", 13, true), "chatgpt": ("codex", 34, true), "gemini": ("antigravity", 22, false), "grok": ("grok", 18, false), "duet": ("claude-code", 13, true)][ai] ?? ("git", 16, false)
        HStack(spacing: 7) {
            if Own.has(l.0) { OwnPicture(l.0).frame(width: l.1 * Own.shape(l.0), height: l.1); if !l.2 { Text(name).fontWeight(.semibold) } } else {
                if Words.sign(ai).isEmpty { Logo(name: "git", size: 18) } else { Avatar(ai: ai, size: 20) }
                Text(name).fontWeight(.semibold)
            }
        }.accessibilityElement(children: .ignore).accessibilityLabel(name)
    }
}
/// A link to a website.
struct Out: View {
    let title: String, to: String; init(_ title: String, _ to: String) { self.title = title; self.to = to }
    var body: some View { Button(title) { Out.open(to) }.buttonStyle(.wordy).help(to).accessibilityAddTraits(.isLink) }
    static func open(_ to: String) { if let u = URL(string: to), ["https", "http"].contains(u.scheme) { NSWorkspace.shared.open(u) } }
}
/// A line for Terminal, with a button that copies it.
struct Command: View {
    let text: String; init(_ text: String) { self.text = text }
    @State private var copied = false
    var body: some View {
        HStack(spacing: 10) { Text(text).font(.system(size: 12.5, design: .monospaced)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true); Spacer(minLength: 4); Button(copied ? "Copied" : "Copy") { Store.shared.copy(text); copied = true; Task { try? await Task.sleep(for: .seconds(1.6)); copied = false } }.buttonStyle(.smallPill).accessibilityLabel("Copy command") }
            .padding(.leading, 12).padding(.trailing, 6).padding(.vertical, 6).background(Look.fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}
/// Something you chose, as a capsule. The cross takes it away.
struct Token<Face: View>: View {
    let name: String; var note = "", on = false, tap: (() -> Void)?, remove: (() -> Void)?; @ViewBuilder let face: Face
    var body: some View {
        HStack(spacing: 6) {
            let inside = HStack(spacing: 6) { face; AtMost(190) { Text(name).fontWeight(.medium).lineLimit(1).truncationMode(.middle) }; if !note.isEmpty { Text(note).lineLimit(1) } }.padding(.leading, 6).frame(height: 30)
            if let tap { Button(action: tap) { inside.contentShape(Rectangle()) }.buttonStyle(.plain) } else { inside }
            if let remove { Button(action: remove) { Image(systemName: "xmark").font(.system(size: 9.5, weight: .bold)).frame(width: 22, height: 30).contentShape(Rectangle()) }.buttonStyle(.plain).accessibilityLabel("Remove \(name)").padding(.trailing, 3) } else { Spacer().frame(width: 6) }
        }.foregroundStyle(on ? .white : Look.blueText).background(on ? AnyShapeStyle(Look.blue) : AnyShapeStyle(Look.blue.opacity(0.13)), in: Capsule()).fixedSize()
    }
}
/// Things in a row that go on in the next line when there's no more room.
struct Wrap: Layout {
    var gap: CGFloat = 6, end = false
    private func rows(_ width: CGFloat, _ s: Subviews) -> [(items: [(Int, CGSize)], w: CGFloat, h: CGFloat)] {
        var out: [(items: [(Int, CGSize)], w: CGFloat, h: CGFloat)] = []
        for i in s.indices {
            var z = s[i].sizeThatFits(.unspecified); if z.width > width { z = s[i].sizeThatFits(.init(width: width, height: nil)) }
            if let l = out.last, l.w + gap + z.width <= width { out[out.count - 1].items.append((i, z)); out[out.count - 1].w += gap + z.width; out[out.count - 1].h = max(l.h, z.height) } else { out.append(([(i, z)], z.width, z.height)) }
        }
        return out
    }
    func sizeThatFits(proposal p: ProposedViewSize, subviews s: Subviews, cache: inout ()) -> CGSize { let r = rows(p.width ?? .infinity, s); return CGSize(width: r.map(\.w).max() ?? 0, height: r.map(\.h).reduce(0, +) + gap * CGFloat(max(0, r.count - 1))) }
    func placeSubviews(in b: CGRect, proposal p: ProposedViewSize, subviews s: Subviews, cache: inout ()) {
        var y = b.minY
        for r in rows(b.width, s) { var x = end ? b.maxX - r.w : b.minX; for (i, z) in r.items { s[i].place(at: CGPoint(x: x, y: y + (r.h - z.height) / 2), proposal: .init(z)); x += z.width + gap }; y += r.h + gap }
    }
}
/// As wide as it needs, up to a limit.
struct AtMost: Layout {
    let width: CGFloat; init(_ width: CGFloat) { self.width = width }
    private func size(_ s: Subviews) -> CGSize { guard let v = s.first else { return .zero }; let z = v.sizeThatFits(.unspecified); return z.width <= width ? z : v.sizeThatFits(.init(width: width, height: nil)) }
    func sizeThatFits(proposal p: ProposedViewSize, subviews s: Subviews, cache: inout ()) -> CGSize { size(s) }
    func placeSubviews(in b: CGRect, proposal p: ProposedViewSize, subviews s: Subviews, cache: inout ()) { s.first?.place(at: b.origin, proposal: .init(b.size)) }
}
/// Lights up for a moment when something new arrives in it.
struct Lit: ViewModifier {
    let value: AnyHashable, color: Color, radius: CGFloat
    @State private var glow = 0.0
    func body(content: Content) -> some View { content.background(color.opacity(glow), in: RoundedRectangle(cornerRadius: radius, style: .continuous)).onChange(of: value) { glow = 0.26; withAnimation(.easeOut(duration: 1.8)) { glow = 0 } } }
}
extension View { func lit(_ value: some Hashable, _ color: Color = Look.blue, radius: CGFloat = 16) -> some View { modifier(Lit(value: AnyHashable(value), color: color, radius: radius)) } }
/// The empty part on the right of a page with a list, and what's shown there: one plate over the whole height.
struct Pane<Content: View>: View { var on = false; @ViewBuilder let content: Content; var body: some View { content.frame(maxWidth: .infinity, maxHeight: .infinity).clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous)).plate(26).overlay { if on { RoundedRectangle(cornerRadius: 26, style: .continuous).strokeBorder(Look.blue.opacity(0.55), lineWidth: 1.5) } } } }
