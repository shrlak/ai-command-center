// Chats and groups in windows of their own. Each one has a pin that keeps it above every other app, and they're back when the app starts the next time.
import AppKit
import SwiftUI

extension Notification.Name { static let apart = Notification.Name("apart") }
extension Route {
    /// "chats/…" or "groups/…" for one chat or one group, nil for every other page.
    var spot: String? {
        guard section == .chats || section == .groups, let id, !id.isEmpty, !Route.pages.contains(id) else { return nil }
        return "\(section.rawValue)/\(id)"
    }
    init?(spot: String) {
        let p = spot.split(separator: "/", maxSplits: 1).map(String.init)
        guard p.count == 2, let s = Section(rawValue: p[0]) else { return nil }
        self.init(s, p[1])
        if self.spot == nil { return nil }
    }
}

/// One of these windows: what's in it, where it is, and whether it stays on top.
@Observable final class Apart {
    fileprivate(set) var route: Route
    fileprivate(set) var pinned: Bool
    @ObservationIgnored fileprivate var window: NSWindow?
    @ObservationIgnored fileprivate var frame = NSRect.zero
    fileprivate init(_ route: Route, pinned: Bool = false) { self.route = route; self.pinned = pinned }
}

@Observable final class Windows: NSObject, NSWindowDelegate {
    static let shared = Windows()
    /// The one you used last. nil: that was the main window. Dialogs and other apps don't change it.
    private(set) var front: Apart?
    @ObservationIgnored private var all: [Apart] = []
    @ObservationIgnored private var asked = false
    /// Nothing is saved before the ones from the last time are back.
    @ObservationIgnored private var back = false
    @ObservationIgnored private var later: Task<Void, Never>?
    /// The sample chats are new ones at every start, and a hidden test leaves nothing behind.
    private static let keeps = !Engine.demo && Snapshot.folder == nil
    private static let least: CGFloat = 420

    /// Opens a chat or a group in a window of its own, or brings the one it has to the front.
    func open(_ route: Route) {
        guard Store.shared.ready, route.spot != nil, !forward(route) else { return }
        let a = Apart(Route(route.section, route.id)), from = NSApp.keyWindow?.screen ?? NSScreen.main, w = make(a)
        // Each one stands a little lower than the one before, so none hides another.
        if let v = from?.visibleFrame { let n = CGFloat((all.count - 1) % 8) * 28; w.setFrameOrigin(NSPoint(x: (v.midX - w.frame.width / 2 + n).rounded(), y: max(v.minY, (v.midY - w.frame.height / 2 - n).rounded()))) }
        a.frame = w.frame; name(a); bring(a)
    }
    /// False if this chat has no window of its own.
    @discardableResult func forward(_ route: Route) -> Bool {
        guard let s = route.spot, let a = all.first(where: { $0.route.spot == s }) else { return false }
        bring(a); return true
    }
    private func bring(_ a: Apart) {
        guard let w = a.window else { return }
        if w.isMiniaturized { w.deminiaturize(nil) }
        NSApp.activate(ignoringOtherApps: true); w.makeKeyAndOrderFront(nil)
        front = a; keep(); System.shared.arrange()
    }
    /// You're in the main window now.
    func leave() { if front != nil { front = nil } }
    /// This chat is what you're looking at, in its own window.
    func looking(_ route: Route) -> Bool {
        guard let front, let s = route.spot, NSApp.isActive || Drive.on, !Quick.shared.isKey, let w = front.window else { return false }
        return front.route.spot == s && w.isVisible && !w.isMiniaturized
    }
    /// At least one of them can be seen.
    var seen: Bool { all.contains { a in a.window.map { $0.isVisible && ($0.occlusionState.contains(.visible) || Drive.on) } ?? false } }

    private func make(_ a: Apart, at frame: NSRect? = nil) -> NSWindow {
        var size = NSSizeFromString(UserDefaults.standard.string(forKey: "windowSize") ?? "")
        if size.width < Windows.least || size.height < Windows.least || !Windows.keeps { size = NSSize(width: 540, height: 700) }
        let w = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        w.title = a.route.section == .groups ? "Group" : "Chat"; w.titleVisibility = .hidden; w.titlebarAppearsTransparent = true; w.isReleasedWhenClosed = false; w.tabbingMode = .disallowed; w.isRestorable = false
        w.contentMinSize = NSSize(width: Windows.least, height: Windows.least); w.collectionBehavior = [.fullScreenPrimary]
        let host = NSHostingView(rootView: ApartView(a: a).environment(Store.shared)); host.sizingOptions = []; w.contentView = host
        // The pin stands in the title bar, across from the three buttons.
        let pin = NSHostingView(rootView: OnTop(a: a)), bar = NSTitlebarAccessoryViewController()
        pin.safeAreaRegions = []; pin.frame = NSRect(origin: .zero, size: pin.fittingSize); bar.layoutAttribute = .trailing; bar.view = pin; w.addTitlebarAccessoryViewController(bar)
        w.setContentSize(size)
        // A display that isn't there any more would leave the window out of sight.
        if let frame, NSScreen.screens.contains(where: { $0.visibleFrame.intersects(frame) }) { w.setFrame(frame, display: false) } else { w.center() }
        w.level = a.pinned ? .floating : .normal
        a.window = w; a.frame = w.frame; w.delegate = self; all.append(a)
        return w
    }

    // ---- What the window itself asks for ----
    fileprivate func pin(_ a: Apart) { a.pinned.toggle(); a.window?.level = a.pinned ? .floating : .normal; keep() }
    /// A chat that goes on in another one takes its window along. Any other page belongs in the main window.
    fileprivate func turn(_ a: Apart, _ route: Route) {
        guard route.spot != nil else { Store.shared.go(route); return }
        if forward(route) { return }
        a.route = Route(route.section, route.id); name(a); keep()
    }
    fileprivate func close(_ a: Apart) { guard let w = a.window else { return }; if let s = w.attachedSheet { w.endSheet(s) }; w.close() }

    // ---- Their names, for the Window menu and for VoiceOver ----
    private func name(_ a: Apart) { let r = a.route; Task { if let t = try? await Windows.title(r), a.route == r { a.window?.title = t; keep() } } }
    /// nil: it's gone. If the engine doesn't answer, that's an error.
    private static func title(_ r: Route) async throws -> String? {
        guard let id = r.id else { return nil }
        if r.section == .groups { return try await API.call("rooms").list.first(where: { $0["id"].str == id })?.title.str }
        // Without its messages.
        do { return try await API.call(API.path("chat", ["id": id, "before": "0"])).chat.title.str } catch { if error.localizedDescription.contains("no longer exists") { return nil }; throw error }
    }

    // ---- The next time ----
    /// What's open is written down shortly after every change, so it doesn't matter how the app ends.
    private func keep() {
        guard Windows.keeps, back else { return }
        later?.cancel()
        later = Task {
            try? await Task.sleep(for: .milliseconds(400))
            if Task.isCancelled { return }
            let list: [[String: Any]] = all.compactMap { a in a.route.spot.map { ["chat": $0, "frame": NSStringFromRect(a.frame), "top": a.pinned, "title": a.window?.title ?? ""] } }
            UserDefaults.standard.set(list, forKey: "windows")
        }
    }
    /// Those from the last time, without coming to the front. A chat that's gone since then stays away.
    func comeBack() {
        guard Windows.keeps, !asked, Store.shared.ready else { return }
        asked = true
        let list = UserDefaults.standard.array(forKey: "windows") as? [[String: Any]] ?? []
        Task {
            for one in list {
                guard let spot = one["chat"] as? String, let r = Route(spot: spot) else { continue }
                // The engine may be busy starting. Then the window has the name from last time.
                let title: String?; do { title = try await Windows.title(r) } catch { title = one["title"] as? String ?? "" }
                guard let title, !all.contains(where: { $0.route.spot == spot }) else { continue }
                let w = make(Apart(r, pinned: one["top"] as? Bool ?? false), at: NSRectFromString(one["frame"] as? String ?? ""))
                w.title = title; w.orderFront(nil)
            }
            back = true; keep(); System.shared.arrange()
        }
    }

    // ---- What happens to them ----
    private func of(_ n: Notification) -> Apart? { guard let w = n.object as? NSWindow else { return nil }; return all.first { $0.window === w } }
    private func moved(_ n: Notification) {
        guard let a = of(n), let w = a.window, !w.styleMask.contains(.fullScreen), w.isVisible else { return }
        if Windows.keeps, w.frame.size != a.frame.size { UserDefaults.standard.set(NSStringFromSize(w.frame.size), forKey: "windowSize") }
        a.frame = w.frame; keep()
    }
    func windowDidMove(_ n: Notification) { moved(n) }
    func windowDidResize(_ n: Notification) { moved(n) }
    func windowDidBecomeKey(_ n: Notification) { if let a = of(n) { front = a; name(a) }; System.shared.arrange() }
    func windowDidResignKey(_ n: Notification) { System.shared.arrange() }
    func windowDidMiniaturize(_ n: Notification) { if let a = of(n), a === front { front = nil }; System.shared.arrange() }
    func windowDidDeminiaturize(_ n: Notification) { System.shared.arrange() }
    func windowDidChangeOcclusionState(_ n: Notification) { System.shared.arrange() }
    func windowWillClose(_ n: Notification) {
        guard let a = of(n), let w = a.window else { return }
        all.removeAll { $0 === a }; a.window = nil
        if a === front { front = nil }
        keep(); System.shared.arrange()
        // What's in it stops following its chat.
        Task { w.contentView = nil }
    }
}

/// The chat as it is in the main window, without the list next to it.
private struct ApartView: View {
    let a: Apart
    @Environment(Store.self) private var store
    var body: some View {
        let here = Windows.shared.front === a, r = a.route
        ZStack { talk(r).id(r.spot) }
            .frame(maxWidth: .infinity, maxHeight: .infinity).background { Look.pane.ignoresSafeArea() }
            .overlay(alignment: .bottom) { if here { Toasts() } }
            .overlay(alignment: .top) { if here { AloudBar().padding(.top, 72) } }
            .sheet(item: Binding<Picture?> { here ? store.picture : nil } set: { store.picture = $0 }) { p in PictureView(path: p.id) }
            // Links to other pages lead to the main window.
            .onChange(of: store.route) { if Windows.shared.front === a { Main.shared?.open(nil) } }
            .font(.system(size: 13.5)).foregroundStyle(Look.ink).tint(Look.blue)
    }
    private var side: Side { Side(two: true, fresh: true, open: { Windows.shared.turn(a, $0) }, close: { Windows.shared.close(a) }, closing: "Close this window") }
    @ViewBuilder private func talk(_ r: Route) -> some View { if r.section == .groups { GroupView(id: r.id ?? "", side: side) } else { ChatView(id: r.id ?? "", side: side) } }
}
private struct OnTop: View {
    let a: Apart
    var body: some View {
        Button { Windows.shared.pin(a) } label: { Label("Keep on top", systemImage: a.pinned ? "pin.fill" : "pin").labelStyle(Tight()).font(.system(size: 12, weight: .medium)).foregroundStyle(a.pinned ? Look.blueText : Look.ink2).padding(.horizontal, 12).frame(height: 26).contentShape(Rectangle()) }
            .buttonStyle(.plain).fixedSize().help(a.pinned ? "This window stays above all others. Click to let it go behind them." : "Keep this window above all others").accessibilityLabel("Keep on top").accessibilityAddTraits(a.pinned ? .isSelected : [])
    }
}
/// Short messages, in the window you're in.
struct Toasts: View {
    @Environment(Store.self) private var store
    var body: some View { VStack(spacing: 8) { ForEach(store.toasts) { t in ToastView(t: t).transition(.move(edge: .bottom).combined(with: .opacity)) } }.padding(.horizontal, 12).padding(.bottom, 26) }
}
/// For a right click on a chat or a group in a list. hash: its address.
struct OpenApart: View {
    let hash: String
    var body: some View { Button("Open in a New Window", systemImage: "macwindow.badge.plus") { if let r = Route(hash) { Windows.shared.open(r) } } }
}
