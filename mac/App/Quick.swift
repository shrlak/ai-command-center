// The small window that a shortcut opens from any app: pick an AI, ask, and read the answer right there. It's a normal chat, so you can go on with it later.
import AppKit
import SwiftUI

/// Who is asked, and the chat the answers come from.
@Observable final class QuickAsk {
    static let all = Store.order + ["group"]
    private(set) var who = QuickAsk.last()
    private(set) var id: String?
    private(set) var feed: RoomFeed?
    private(set) var round = 0
    @ObservationIgnored private var used = Date.now
    var group: Bool { who == "group" }
    private static func last() -> String { let v = UserDefaults.standard.string(forKey: "quickAi") ?? ""; return all.contains(v) ? v : "claude" }

    func choose(_ v: String) { who = v; UserDefaults.standard.set(v, forKey: "quickAi"); clear(); Quick.shared.focus() }
    func anew() { clear(); round += 1; Quick.shared.focus() }
    /// Ten minutes after your last question the window starts over.
    func wake() { if Date.now.timeIntervalSince(used) > 600 { clear() } }
    private func clear() { id = nil; feed = nil }
    func send(_ text: String, _ files: [String]) async throws {
        used = .now
        if let feed { try await feed.say(["text": text, "files": files]); return }
        let ai = who
        var state = Store.shared.s
        if !state.setup.has { state = try await API.call("state") }
        let setup = state.setup
        var body: [String: Any] = ["text": text, "files": files]
        if group { let last = setup.any as? [String: Any] ?? [:]; body.merge(last) { mine, _ in mine } }
        else {
            let known = setup.seats.list.first(where: { $0.provider.str == ai }), seat: Any = known?.any ?? Seat.blank(ai).body
            body["seats"] = [seat]; body["lead"] = ai; body["places"] = [Any](); body["one"] = true
        }
        let new = try await API.call("rooms", body)
        guard who == ai else { return }
        id = new["id"].str; feed = RoomFeed(new["id"].str)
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
    private func show() {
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
    /// Escape puts it away. Command 1 to 5 pick who answers.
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
    private var name: String { Words.name(ask.who) }
    private var options: [Choice<String>] { Store.order.map { Choice($0, Words.name($0), ai: $0) } + [Choice("group", "Group", icon: "bubble.left.and.bubble.right")] }
    var body: some View {
        let state = ask.group ? "" : store.ai(ask.who).status.state.str, off = !state.isEmpty && state != "ready" && state != "checking"
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Segments("Who answers", ask.who, options) { ask.choose($0) }
                Color.clear.frame(height: 30).contentShape(Rectangle()).gesture(WindowDragGesture())
                Button { Quick.shared.close() } label: { Image(systemName: "xmark") }.buttonStyle(Round(size: 28)).help("Close (Esc)").accessibilityLabel("Close")
            }
            if let feed = ask.feed { QuickAnswer(feed: feed).id(ask.id) }
            composer(off ? "\(name) isn’t set up yet. See Settings, AIs." : nil).id(ask.round).padding(.vertical, 4)
            foot(off ? "\(name) isn’t set up yet" : left)
        }
        .padding(.horizontal, 12).padding(.vertical, 10).frame(width: Quick.width).fixedSize(horizontal: false, vertical: true)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { Quick.shared.fit($0) }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Look.pane).clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous)).overlay { RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(Look.line, lineWidth: 0.75).allowsHitTesting(false) }
        .font(.system(size: 13.5)).foregroundStyle(Look.ink).tint(Look.blue)
    }
    private func composer(_ hold: String?) -> some View {
        let hint = ask.feed != nil ? "Ask more" : ask.group ? "What should they work on?" : "Ask \(name)"
        return Composer(placeholder: hint, draft: "quick", running: running, stopLabel: "Stop", hold: hold, autofocus: true, onStop: { stop() }, onSend: { t, f in try await ask.send(t, f) })
    }
    private func foot(_ text: String) -> some View {
        HStack(spacing: 14) {
            Text(text).monospacedDigit().quiet()
            Spacer(minLength: 0)
            if let id = ask.id { Button("New question") { ask.anew() }.buttonStyle(.wordy); Button("Open chat") { System.shared.open(.group(id)); Quick.shared.close() }.buttonStyle(.wordy) }
        }.font(.system(size: 12.5)).frame(minHeight: 24).padding(.horizontal, 8)
    }
    private var running: Bool { guard let id = ask.id else { return false }; return store.l.sessions.list.contains { $0.kind.str == "group" && $0["id"].str == id } }
    private var left: String { guard !ask.group else { return "" }; let w = Words.windows(store.ai(ask.who).limits), n = (w.short ?? w.long)?.left.double; return n.map { "\(Int($0))% left" } ?? "" }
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
        let all = room.messages.list, i = all.lastIndex(where: { $0.author.str == "you" }), mine = i.map { Attached.apart(all[$0].text.str).text } ?? "", from = i.map { $0 + 1 } ?? 0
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
