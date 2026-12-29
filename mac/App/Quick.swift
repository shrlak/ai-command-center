// The small window that a shortcut opens from any app: pick an AI, ask, and read the answer right there. It's a normal chat, so you can go on with it later.
import AppKit
import SwiftUI

/// Who is asked, and the chat the answers come from.
@Observable final class QuickAsk {
    static let all = ["auto"] + Store.order + ["group"]
    private(set) var who = QuickAsk.last()
    private(set) var id: String?
    private(set) var feed: RoomFeed?
    private(set) var round = 0
    @ObservationIgnored private var used = Date.now
    /// With “Automatic” it's the one with the most left right now. Once you've asked, it stays the one that answered.
    private var chosen: String?
    var group: Bool { who == "group" }
    var auto: Bool { who == "auto" }
    var ai: String? { auto ? chosen ?? Auto.pick(Store.shared.s)?.ai : who }
    private static func last() -> String { let v = UserDefaults.standard.string(forKey: "quickAi") ?? ""; return all.contains(v) ? v : "claude" }

    func choose(_ v: String) { who = v; UserDefaults.standard.set(v, forKey: "quickAi"); clear(); Quick.shared.focus() }
    func anew() { clear(); round += 1; Quick.shared.focus() }
    /// Ten minutes after your last question the window starts over.
    func wake() { if Date.now.timeIntervalSince(used) > 600 { clear() } }
    private func clear() { id = nil; feed = nil; chosen = nil }
    func send(_ text: String, _ files: [String]) async throws {
        used = .now
        if let feed { try await feed.say(["text": text, "files": files]); return }
        let mine = who
        var state = Store.shared.s
        if !state.setup.has { state = try await API.call("state") }
        let setup = state.setup
        guard let ai = auto ? Auto.pick(state)?.ai : who else { throw Trouble(Auto.nobody(state)) }
        var body: [String: Any] = ["text": text, "files": files]
        if group { let last = setup.any as? [String: Any] ?? [:]; body.merge(last) { mine, _ in mine } }
        else { body.merge(QuickAsk.alone(ai, setup)) { $1 } }
        let new = try await API.call("rooms", body)
        // Whoever you picked in the meantime: what you just asked is what you see.
        who = mine; chosen = ai; id = new["id"].str; feed = RoomFeed(new["id"].str)
    }
    /// A chat with just this one, with the model it had in your last group. Shortcuts asks the same way.
    static func alone(_ ai: String, _ setup: JSON) -> [String: Any] {
        let known = setup.seats.list.first(where: { $0.provider.str == ai }), seat: Any = known?.any ?? Seat.blank(ai).body
        return ["seats": [seat], "lead": ai, "places": [Any](), "one": true]
    }
}

/// Who answers when you leave the choice to the app. The rules, in this order:
/// 1. Only an AI that's ready can answer: never one whose tool is missing, signed out or broken.
/// 2. Of an AI's known limits the tightest one counts, because that's the one that stops it. With 80% of the 5 hours and 5% of the week left, it has 5%.
///    A limit that has reset since it was last read isn't known.
/// 3. An AI with a limit that's used up never answers.
/// 4. The one with the most left answers. If two have the same, it's the one that comes first in the app.
/// 5. An AI without a known limit comes last: it answers only if there's no other one.
enum Auto {
    struct Pick: Equatable { let ai: String, left: Int? }
    /// state: what the engine says about the AIs. Nothing else plays a part.
    static func pick(_ state: JSON) -> Pick? {
        var best: Pick?, unknown: Pick?
        for ai in Store.order where ready(state, ai) {
            guard let left = tightest(state.providers[ai].limits)?.left.int else { unknown = unknown ?? Pick(ai: ai, left: nil); continue }
            if left > best?.left ?? 0 { best = Pick(ai: ai, left: left) }
        }
        return best ?? unknown
    }
    static func tightest(_ limits: JSON) -> JSON? { let w = Words.windows(limits); return [w.short, w.long].compactMap { $0 }.min { $0.left.int < $1.left.int } }
    private static func ready(_ state: JSON, _ ai: String) -> Bool { state.providers[ai].status.state.str == "ready" }

    /// "Claude, 64% left"
    static func words(_ state: JSON, _ ai: String) -> String { "\(Words.name(ai)), " + (tightest(state.providers[ai].limits).map { "\($0.left.int)% left" } ?? "limit not known yet") }
    /// Why nobody can answer, and which one is back first. An AI is back once the last of its used-up limits has reset.
    static func nobody(_ state: JSON) -> String {
        guard Store.order.contains(where: { ready(state, $0) }) else {
            let looking = Store.order.contains { let s = state.providers[$0].status.state.str; return s.isEmpty || s == "checking" }
            return looking ? "The app is still looking which AIs are ready. Try again in a moment." : "None of your AIs is ready. See Settings, AIs."
        }
        var first: (ai: String, at: Date)?
        for ai in Store.order where ready(state, ai) {
            let w = Words.windows(state.providers[ai].limits), empty = [w.short, w.long].compactMap { $0 }.filter { $0.left.int <= 0 }
            guard let at = empty.compactMap({ $0.resetsAt.date }).max(), at < first?.at ?? .distantFuture else { continue }
            first = (ai, at)
        }
        return "The limits of all your AIs are used up." + (first.map { " \(Words.name($0.ai)) is back \(Words.atTime($0.at))." } ?? "")
    }
}

final class Quick: NSObject, NSWindowDelegate {
    static let shared = Quick()
    static let width: CGFloat = 640
    let ask = QuickAsk()
    private var panel: Floating?
    var isOpen: Bool { panel?.isVisible == true }
    var isKey: Bool { panel?.isKeyWindow == true }

    func toggle() { if isOpen { close() } else { show() } }
    /// On the display where the pointer is, a little above the middle.
    func show() {
        guard Store.shared.ready else { return }
        let p = panel ?? make(); panel = p; ask.wake()
        let d = NSScreen.screens.first(where: { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) }) ?? NSScreen.main
        if let a = d?.visibleFrame { p.setFrame(NSRect(x: (a.midX - Quick.width / 2).rounded(), y: (a.maxY - a.height * 0.2).rounded() - p.frame.height, width: Quick.width, height: p.frame.height), display: true) }
        p.orderFrontRegardless(); p.makeKey(); focus(); System.shared.arrange()
    }
    func close() { panel?.orderOut(nil); System.shared.arrange() }
    private func make() -> Floating {
        let p = Floating(QuickView(ask: ask).environment(Store.shared), title: "Quick question", level: .floating)
        p.takesKeys = true; p.hasShadow = true; p.delegate = self; p.onKey = { [weak self] e in self?.key(e) ?? false }
        p.setContentSize(NSSize(width: Quick.width, height: 132)); return p
    }
    /// The window is as high as what's in it. Its upper edge stays where it is.
    func fit(_ height: CGFloat) {
        guard let p = panel, height > 0 else { return }
        let h = min(760, max(80, height.rounded(.up))), f = p.frame
        if h != f.height { p.setFrame(NSRect(x: f.minX, y: f.maxY - h, width: f.width, height: h), display: true); p.invalidateShadow() }
    }
    func focus() { DispatchQueue.main.async { if let p = self.panel, let v = Quick.field(p.contentView) { p.makeFirstResponder(v) } } }
    private static func field(_ v: NSView?) -> NSTextView? {
        guard let v else { return nil }
        if let t = v as? NSTextView, t.isEditable { return t }
        for s in v.subviews { if let t = field(s) { return t } }
        return nil
    }
    /// Escape puts it away. Command 1 to 6 pick who answers.
    private func key(_ e: NSEvent) -> Bool {
        let mods = e.modifierFlags.intersection([.command, .control, .option, .shift]), typed = e.charactersIgnoringModifiers ?? ""
        if e.keyCode == 53, mods.isEmpty { if (panel?.firstResponder as? NSTextView)?.hasMarkedText() == true { return false }; close(); return true }
        if mods == .command, typed == "w" { close(); return true }
        if mods == .command || mods == .control, let n = Int(typed), n >= 1, n <= QuickAsk.all.count { ask.choose(QuickAsk.all[n - 1]); return true }
        return false
    }
    /// Clicking anywhere else puts it away. What you wrote and what's being answered stays. While you choose a file, the window stays too.
    func windowDidResignKey(_ n: Notification) {
        Task {
            try? await Task.sleep(for: .milliseconds(60))
            var chose = false
            while NSApp.modalWindow != nil { if !chose { chose = true; NSApp.activate(ignoringOtherApps: true) }; try? await Task.sleep(for: .milliseconds(100)) }
            guard let p = panel, p.isVisible, !p.isKeyWindow else { return }
            if chose { p.makeKey(); focus() } else { close() }
        }
    }
}

struct QuickView: View {
    let ask: QuickAsk
    @Environment(Store.self) private var store
    private var name: String { ask.ai.map(Words.name) ?? "an AI" }
    /// Set if “Automatic” finds nobody who can answer.
    private var nobody: String? { ask.auto && ask.ai == nil ? Auto.nobody(store.s) : nil }
    private var options: [Choice<String>] { [Choice("auto", "Automatic", icon: "wand.and.stars")] + Store.order.map { Choice($0, Words.name($0), ai: $0) } + [Choice("group", "Group", icon: "bubble.left.and.bubble.right")] }
    var body: some View {
        let state = ask.group || ask.auto ? "" : store.ai(ask.who).status.state.str, off = !state.isEmpty && state != "ready" && state != "checking"
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Segments("Who answers", ask.who, options, snug: true) { ask.choose($0) }.fixedSize().layoutPriority(1)
                Color.clear.frame(minWidth: 0, maxWidth: .infinity).frame(height: 30).contentShape(Rectangle()).gesture(WindowDragGesture())
                Button { Quick.shared.close() } label: { Image(systemName: "xmark") }.buttonStyle(Round(size: 28)).help("Close (Esc)").accessibilityLabel("Close")
            }
            if let feed = ask.feed { QuickAnswer(feed: feed).id(ask.id) }
            CaptureNotes()
            composer(off ? "\(name) isn’t set up yet. See Settings, AIs." : nobody).id(ask.round).padding(.vertical, 4)
            foot(off ? "\(name) isn’t set up yet" : left)
        }
        .padding(.horizontal, 12).padding(.vertical, 10).frame(width: Quick.width).fixedSize(horizontal: false, vertical: true)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { Quick.shared.fit($0) }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Look.pane).clipShape(RoundedRectangle(cornerRadius: 24, style: .circular)).overlay { RoundedRectangle(cornerRadius: 24, style: .circular).strokeBorder(Look.line, lineWidth: 0.75).allowsHitTesting(false) }
        .font(.system(size: 13.5)).foregroundStyle(Look.ink).tint(Look.blue).modifier(TakesFiles())
    }
    private func composer(_ hold: String?) -> some View {
        let hint = ask.feed != nil ? "Ask more" : ask.group ? "What should they work on?" : "Ask \(name)"
        return Composer(placeholder: hint, draft: "quick", running: running, stopLabel: "Stop", hold: hold, autofocus: true, onStop: { stop() }, onSend: { t, f in try await ask.send(Capture.shared.with(t), f); Capture.shared.drop() }) { CaptureButton() }
    }
    private func foot(_ text: String) -> some View {
        HStack(spacing: 14) {
            Text(text).monospacedDigit().quiet()
            Spacer(minLength: 0)
            if let id = ask.id { Button("New question") { ask.anew() }.buttonStyle(.wordy); Button("Open chat") { System.shared.open(.group(id)); Quick.shared.close() }.buttonStyle(.wordy) }
        }.font(.system(size: 12.5)).frame(minHeight: 24).padding(.horizontal, 8)
    }
    private var running: Bool { guard let id = ask.id else { return false }; return store.l.sessions.list.contains { $0.kind.str == "group" && $0["id"].str == id } }
    private var left: String { guard !ask.group else { return "" }; if ask.auto { return nobody ?? ask.ai.map { "Automatic: \(Auto.words(store.s, $0))" } ?? "" }; let w = Words.windows(store.ai(ask.who).limits), n = (w.short ?? w.long)?.left.double; return n.map { "\(Int($0))% left" } ?? "" }
    private func stop() { guard let id = ask.id else { return }; Task { _ = try? await API.call("room/stop", ["id": id]) } }
}

/// The answer to your last message. Of a group it's the final one, or the newest until there is one.
private struct QuickAnswer: View {
    let feed: RoomFeed
    @State private var height: CGFloat = 30
    var body: some View {
        Group {
            if let e = feed.error { Text(e).foregroundStyle(Look.red).fixedSize(horizontal: false, vertical: true) }
            else if let room = feed.room { ScrollView { talk(room).frame(maxWidth: .infinity, alignment: .leading).onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 } }.scrollBounceBehavior(.basedOnSize).frame(height: min(height, 400)) }
            else { HStack { Dots() }.accessibilityElement(children: .ignore).accessibilityLabel("Loading") }
        }.padding(.horizontal, 8).padding(.top, 6).padding(.bottom, 8).frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .contain).accessibilityLabel("Answer").task { await feed.follow() }
    }
    private func talk(_ room: JSON) -> some View {
        let all = room.messages.list, i = all.lastIndex(where: { $0.author.str == "you" }), mine = i.map { Capture.bare(Attached.apart(all[$0].text.str).text) } ?? "", from = i.map { $0 + 1 } ?? 0
        let after: [JSON] = all[from...].filter { $0.author.str != "you" && $0.stage.str != "pass" }
        let group = room.seats.list.count > 1, busy = room.status.str == "running", final = group ? after.last(where: { $0.kind.str == "final" }) : nil
        return VStack(alignment: .leading, spacing: 8) {
            if !mine.isEmpty { Text(mine).font(.system(size: 13)).quiet().lineLimit(1) }
            if group, busy { Text(room.stage.has ? room.stage.str : "Starting").quiet() }
            answer(final ?? after.last ?? .null, room, group)
        }
    }
    @ViewBuilder private func answer(_ m: JSON, _ room: JSON, _ group: Bool) -> some View {
        if m.text.has {
            if group { Text(Words.name(m.author.str) + (m.kind.str == "final" ? ", final answer" : "")).fontWeight(.semibold) }
            Markdown(text: m.text.str)
        } else if m.status.str == "failed" { Text("\(Words.name(m.author.str)) couldn’t answer. \(m.error.str)").foregroundStyle(Look.red).fixedSize(horizontal: false, vertical: true) }
        else if m.status.str == "stopped" { Text("Stopped.").quiet() }
        else if room.again.has { Text("The limit is used up. The chat goes on by itself once it resets.").quiet() }
        else { atWork(m, room.seats.list.map(\.provider.str)) }
    }
    private func atWork(_ m: JSON, _ ais: [String]) -> some View {
        let step = m.steps.list.last, doing = step.map { $0.string ?? $0.text.str } ?? m.activity.str
        return HStack(spacing: 10) { Dots(ais: ais); Text(doing).font(.system(size: 12.5)).quiet().lineLimit(2) }.accessibilityElement(children: .ignore).accessibilityLabel("At work").accessibilityValue(doing)
    }
}
