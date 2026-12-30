// The frame of the app: its window, its menus, and what happens when it starts and quits.
import AppKit
import SwiftUI

final class Main: NSObject, NSApplicationDelegate, NSWindowDelegate, NSMenuItemValidation {
    static var shared: Main? { NSApp.delegate as? Main }
    private(set) var window: NSWindow?
    /// Whether somebody can see it right now, not just the widget or a chat in a window of its own.
    var seen: Bool { window.map { $0.isVisible && ($0.occlusionState.contains(.visible) || Drive.on) } ?? false }
    private var closing = false
    private var store: Store { .shared }

    func applicationDidFinishLaunching(_ n: Notification) {
        buildMenu()
        // Opened by the login item: only the widget, no window in the way.
        let quietly = NSAppleEventManager.shared().currentAppleEvent?.isLoginItem ?? false
        if Drive.on { Drive.hide(); begin(false) }
        else if Snapshot.folder != nil { Task { await run() } }
        else if Mover.astray { Task { if await Mover.settle() { begin(quietly) } else { NSApp.terminate(nil) } } }
        else { begin(quietly) }
    }
    private func begin(_ quietly: Bool) {
        System.shared.start(); Capture.shared.start()
        // After an update that went in by itself it's as it was before: the same page, or only the widget.
        if !Drive.on, let was = System.shared.cameBack() { if let page = was.page { comeBack(page, full: was.full) } } else if !quietly { open() }
        Task { await run(quietly) }
    }
    private func run(_ quietly: Bool = false) async {
        do { try await Engine.shared.start(); store.begin(); Agenda.shared.start(); Snapshot.start(); Drive.start(); Spotlight.shared.start(); if !quietly { Windows.shared.comeBack() } }
        catch { store.problem = error.localizedDescription; if Snapshot.folder != nil { print("failed: \(error.localizedDescription)"); NSApp.terminate(nil) } else { open() } }
    }
    func applicationShouldHandleReopen(_ a: NSApplication, hasVisibleWindows: Bool) -> Bool { open(); return false }
    /// A chat you picked in Spotlight.
    func application(_ a: NSApplication, continue activity: NSUserActivity, restorationHandler: @escaping ([any NSUserActivityRestoring]) -> Void) -> Bool {
        guard let to = Spotlight.route(activity) else { return false }
        System.shared.open(to); return true
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { false }
    func applicationWillTerminate(_ n: Notification) { System.shared.leaving(); Engine.shared.stop() }
    func applicationSupportsSecureRestorableState(_ a: NSApplication) -> Bool { true }

    /// Brings the window to the front, on the page you asked for.
    @objc func open() { open(nil) }
    func open(_ to: Route?) {
        let w = ready()
        if let to { store.go(to) }
        if w.isMiniaturized { w.deminiaturize(nil) }
        // Also when you clicked the widget while another app was in front.
        NSApp.activate(ignoringOtherApps: true); w.makeKeyAndOrderFront(nil); Windows.shared.leave(); Windows.shared.comeBack()
    }
    private func ready() -> NSWindow { if let window { return window }; let w = Main.window(); w.delegate = self; window = w; return w }
    /// Shows the window without coming to the front.
    private func comeBack(_ page: Route, full: Bool) { let w = ready(); store.route = page; w.orderFront(nil); if full { w.toggleFullScreen(nil) } }
    /// Closing only hides it. The widget, the notifications and the AIs go on.
    func windowShouldClose(_ w: NSWindow) -> Bool {
        if w.styleMask.contains(.fullScreen) { closing = true; w.toggleFullScreen(nil) } else { w.orderOut(nil) }
        return false
    }
    static func window() -> NSWindow {
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        w.title = "AI Command Center"; w.titleVisibility = .hidden; w.titlebarAppearsTransparent = true; w.isReleasedWhenClosed = false; w.tabbingMode = .disallowed
        w.contentMinSize = NSSize(width: 620, height: 560); w.collectionBehavior = [.fullScreenPrimary]
        // The window has the size you give it. What's in it follows, never the other way round.
        let host = NSHostingView(rootView: Root().environment(Store.shared)); host.sizingOptions = []; w.contentView = host
        w.setContentSize(NSSize(width: 1280, height: 820)); w.center(); w.setFrameAutosaveName("main")
        Lights.place(w)
        return w
    }
    // The three buttons stand in the middle of the header, and stay there while the window changes.
    func windowDidResize(_ n: Notification) { window.map(Lights.place) }
    func windowDidExitFullScreen(_ n: Notification) { window.map(Lights.place); if closing { closing = false; window?.orderOut(nil) }; System.shared.arrange() }
    func windowDidBecomeKey(_ n: Notification) { window.map(Lights.place); Windows.shared.leave(); System.shared.arrange() }
    func windowDidResignKey(_ n: Notification) { window.map(Lights.place); System.shared.arrange() }
    // The widget steps aside on the display where this window is in front, and the engine works less when nobody can see it.
    func windowDidMiniaturize(_ n: Notification) { System.shared.arrange() }
    func windowDidDeminiaturize(_ n: Notification) { System.shared.arrange() }
    func windowDidChangeScreen(_ n: Notification) { System.shared.arrange() }
    func windowDidChangeOcclusionState(_ n: Notification) { System.shared.arrange() }

    // ---- Menus ----
    private func item(_ title: String, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command, to: Any? = nil, _ run: (() -> Void)? = nil) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: #selector(menu(_:)), keyEquivalent: key); i.keyEquivalentModifierMask = mods; i.target = self; i.representedObject = run.map(Run.init); return i
    }
    private final class Run { let go: () -> Void; init(_ go: @escaping () -> Void) { self.go = go } }
    @objc private func menu(_ i: NSMenuItem) { (i.representedObject as? Run)?.go() }
    func validateMenuItem(_ i: NSMenuItem) -> Bool { if i.title == "Back" { return store.canGoBack }; if i.title == "Make Text Bigger" { return !TextSize.shared.most }; if i.title == "Make Text Smaller" { return TextSize.shared.at > 0 }; if i.title == "Make Text Normal Size" { return TextSize.shared.at != 2 }; if i.title == "Open Chat in a New Window" { return Windows.shared.front == nil && window?.isVisible == true && store.route.spot != nil }; if i.title == "Show Widget" { i.state = store.l.ui.widget.isTrue ? .on : .off }; return true }
    private lazy var question = item("Quick Question") { Quick.shared.toggle() }
    /// ⌘+ without the Shift key.
    private lazy var equals: NSMenuItem = { let i = item("Bigger", "=") { TextSize.shared.set(TextSize.shared.at + 1) }; i.isHidden = true; i.allowsKeyEquivalentWhenHidden = true; return i }()
    private lazy var restart = item("Restart to Update") { [self] in store.call("updates/restart", ["on": true]) }
    /// The keys for a quick question stand in the menu if they work, and a new version shows up there once it's ready.
    func refreshMenu() {
        let k = System.shared.quickKeys
        question.keyEquivalent = k?.key ?? ""; question.keyEquivalentModifierMask = k?.mods ?? []
        restart.isHidden = !System.shared.update.has
    }
    private func split() {
        open(nil)
        if store.route.section == .chats || store.route.section == .groups { NotificationCenter.default.post(name: .split, object: nil) } else { store.tab(.chats) }
    }
    /// The page has to be there before it can hear this. An open chat stays if the list is next to it.
    private func find() {
        open(store.route.section == .chats && (window?.frame.width ?? 0) >= 1080 ? nil : Route(.chats))
        Task { try? await Task.sleep(for: .milliseconds(150)); NotificationCenter.default.post(name: .find, object: nil) }
    }
    private func buildMenu() {
        func sub(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem { let i = NSMenuItem(title: title, action: nil, keyEquivalent: ""), m = NSMenu(title: title); m.items = items; i.submenu = m; return i }
        func own(_ title: String, _ s: Selector, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem { let i = NSMenuItem(title: title, action: s, keyEquivalent: key); i.keyEquivalentModifierMask = mods; return i }
        let line = NSMenuItem.separator, all = Section.allCases
        let main = NSMenu()
        main.items = [
            sub("AI Command Center", [item("About AI Command Center") { Help.about() }, item("Check for Updates…") { [self] in open(Route(.settings, "updates", ["check": "now"])) }, restart, line(), item("Settings…", ",") { [self] in open(Route(.settings)) }, line(),
                own("Hide AI Command Center", #selector(NSApplication.hide(_:)), "h"), own("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]), own("Show All", #selector(NSApplication.unhideAllApplications(_:))), line(), own("Quit AI Command Center", #selector(NSApplication.terminate(_:)), "q")]),
            sub("File", [item("New Group", "n") { [self] in open(Route(.groups, "new")) }, question, item("Open Chat in a New Window", "n", [.command, .shift]) { NotificationCenter.default.post(name: .apart, object: nil) }, item("Connect or Import Chats…") { [self] in open(Route(.settings, "sync")) }, line(), own("Close", #selector(NSWindow.performClose(_:)), "w")]),
            sub("Edit", [own("Undo", Selector(("undo:")), "z"), own("Redo", Selector(("redo:")), "z", [.command, .shift]), line(), own("Cut", #selector(NSText.cut(_:)), "x"), own("Copy", #selector(NSText.copy(_:)), "c"), own("Paste", #selector(NSText.paste(_:)), "v"), own("Paste and Match Style", #selector(NSTextView.pasteAsPlainText(_:)), "v", [.command, .option, .shift]), own("Select All", #selector(NSText.selectAll(_:)), "a"), line(), item("Find in Chats…", "f") { [self] in find() }, item("Jump Anywhere…", "k") { [self] in if !store.jumping { open(nil) }; withAnimation(.snappy(duration: 0.22)) { store.jumping.toggle() } }]),
            sub("View", all.enumerated().map { n, s in item(s.title, "\(n + 1)") { [self] in open(nil); store.tab(s) } } + [line(), item("Back", "[") { [self] in store.back() }, item("Split Screen", "\\") { [self] in split() }, item("Show Widget") { [self] in store.set(["ui": ["widget": !store.l.ui.widget.isTrue]]) }, line(), item("Make Text Bigger", "+") { TextSize.shared.set(TextSize.shared.at + 1) }, equals, item("Make Text Smaller", "-") { TextSize.shared.set(TextSize.shared.at - 1) }, item("Make Text Normal Size", "0", [.command, .option]) { TextSize.shared.set(2) }, line(), own("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])]),
            sub("Window", [own("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), own("Zoom", #selector(NSWindow.performZoom(_:))), line(), item("AI Command Center", "0") { [self] in open() }]),
            sub("Help", [item("Read How It Works") { Help.open("#readme") }, item("What’s New") { Help.open("/releases") }, line(), item("Report a Problem…") { Help.report() }]),
        ]
        NSApp.mainMenu = main; NSApp.windowsMenu = main.items[main.items.count - 2].submenu; NSApp.helpMenu = main.items.last?.submenu; refreshMenu()
    }
}
/// The Help menu and the About window.
enum Help {
    static let home = "https://github.com/shrlak/ai-command-center"
    static func open(_ page: String) { if let url = URL(string: home + page) { NSWorkspace.shared.open(url) } }
    /// A report starts with the two versions and nothing else. Chats, names and settings never go along.
    static func report() {
        let app = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "", mac = ProcessInfo.processInfo.operatingSystemVersion
        let text = "What did you do?\n\n\nWhat happened, and what did you expect?\n\n\nAI Command Center \(app), macOS \(mac.majorVersion).\(mac.minorVersion)\n\nThis page is public. Please leave out private chats and pictures of them."
        var to = URLComponents(string: home + "/issues/new")
        to?.queryItems = [URLQueryItem(name: "body", value: text)]
        if let url = to?.url { NSWorkspace.shared.open(url) }
    }
    static func about() {
        let look = NSMutableParagraphStyle(); look.alignment = .center
        let credits = NSAttributedString(string: "Your chats are kept on this Mac, and what you write goes only to the AIs you ask. An independent app, not made or endorsed by Anthropic, OpenAI, Google or xAI. Their names and logos belong to them.", attributes: [.font: NSFont.systemFont(ofSize: 11), .foregroundColor: NSColor.secondaryLabelColor, .paragraphStyle: look])
        NSApp.orderFrontStandardAboutPanel(options: [.credits: credits]); NSApp.activate()
    }
}
extension Notification.Name { static let split = Notification.Name("split"), find = Notification.Name("find"), land = Notification.Name("land") }
private extension NSAppleEventDescriptor { var isLoginItem: Bool { eventID == kAEOpenApplication && paramDescriptor(forKeyword: keyAEPropData)?.enumCodeValue == keyAELaunchedAsLogInItem } }

enum Lights {
    static let height: CGFloat = 56
    static func place(_ w: NSWindow) {
        guard !w.styleMask.contains(.fullScreen), let bar = w.standardWindowButton(.closeButton)?.superview?.superview else { return }
        bar.frame = NSRect(x: 0, y: w.frame.height - height, width: bar.frame.width, height: height)
        for (i, k) in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].enumerated() { if let b = w.standardWindowButton(k) { b.setFrameOrigin(NSPoint(x: 20 + CGFloat(i) * (b.frame.width + 9), y: (height - b.frame.height) / 2)) } }
    }
}

// ---- The window's content ----
struct Root: View {
    @Environment(Store.self) private var store
    var body: some View {
        // Messages and pictures show in the window you're in.
        let here = Windows.shared.front == nil
        ZStack(alignment: .top) {
            Look.bg.overlay(alignment: .top) { EllipticalGradient(colors: [Look.lamp, Look.lamp.opacity(0)], center: UnitPoint(x: 0.5, y: -0.1), startRadiusFraction: 0, endRadiusFraction: 0.75).frame(height: 760) }.ignoresSafeArea()
            if let p = store.problem { Empty(icon: "exclamationmark.triangle", title: "AI Command Center couldn’t start", text: p) { Button("Quit") { NSApp.terminate(nil) }.buttonStyle(.pill) } }
            else if store.ready { Pages().padding(.top, Lights.height) }
            Header()
        }
        .overlay(alignment: .bottom) { if here { Toasts() } }
        .overlay { if store.jumping { Jumping() } }.onChange(of: store.route) { store.jumping = false }
        .overlay(alignment: .top) { if here { AloudBar().padding(.top, Lights.height + 72) } }
        .sheet(item: Binding<Picture?> { here ? store.picture : nil } set: { store.picture = $0 }) { p in PictureView(path: p.id) }
        .font(.system(size: 13.5)).foregroundStyle(Look.ink).tint(Look.blue).preferredColorScheme(scheme).ignoresSafeArea()
    }
    private var scheme: ColorScheme? { switch store.settings.ui.appearance.str { case "light": .light; case "dark": .dark; default: nil } }
}
extension EnvironmentValues { @Entry var room: CGFloat = 1280 }
private struct Pages: View {
    @Environment(Store.self) private var store
    var body: some View {
        GeometryReader { g in pages.environment(\.room, g.size.width) }
    }
    private var pages: some View {
        VStack(spacing: 0) {
            if store.offline { Text("The app’s background part stopped. What you see may be old. Trying to reconnect.").padding(.vertical, 8).frame(maxWidth: .infinity).background(Look.fill) }
            Group {
                switch store.route.section {
                case .home: if store.route.id == "today" { TodayPage() } else { HomePage() }
                case .groups: GroupsPage()
                case .chats: ChatsPage()
                case .usage: UsagePage()
                case .projects: ProjectsPage()
                case .settings: SettingsPage()
                }
            }.frame(maxWidth: .infinity, maxHeight: .infinity).transition(.opacity)
        }
    }
}
struct ToastView: View {
    let t: Toast
    @Environment(Store.self) private var store
    var body: some View {
        HStack(spacing: 14) { Text(t.text).lineLimit(3); if let a = t.action { Button(a) { t.run(); withAnimation { store.toasts.removeAll { $0.id == t.id } } }.buttonStyle(.wordy).fontWeight(.semibold) } }
            .padding(.horizontal, 18).padding(.vertical, 11).frame(maxWidth: 560).fixedSize(horizontal: false, vertical: true).environment(\.colorScheme, .dark).foregroundStyle(Color(0xf5f5f7)).background(Color(0x1d1d20), in: Capsule()).overlay { Capsule(style: .circular).strokeBorder(.white.opacity(0.14)) }.shadow(color: .black.opacity(0.3), radius: 14, y: 8)
    }
}

/// The six sections, and the live capsule in the corner. The rest of the bar moves the window.
struct Header: View {
    @Environment(Store.self) private var store
    @Namespace private var lens
    var body: some View {
        GeometryReader { g in
            let names = g.size.width > 1180
            HStack(spacing: 12) {
                Spacer().frame(width: 84)
                HStack(spacing: 2) {
                    ForEach(Section.allCases) { s in
                        let on = store.route.section == s, waiting = s == .chats ? store.l.waiting.int : 0
                        Button { store.tab(s) } label: {
                            HStack(spacing: 6) {
                                Image(systemName: s.symbol).symbolVariant(on ? .fill : .none).font(.system(size: 13, weight: .medium)).frame(width: 18)
                                if names { Text(s.title).fontWeight(on ? .semibold : .medium).fixedSize() }
                                if waiting > 0 { Text(waiting > 999 ? "999+" : "\(waiting)").font(.system(size: 11, weight: .bold)).monospacedDigit().fixedSize().foregroundStyle(.white).padding(.horizontal, 5).frame(minWidth: 18, minHeight: 18).background(Look.blue, in: Capsule()) }
                                if s == .settings, store.l.update.has { Circle().fill(Look.blue).frame(width: 7, height: 7).accessibilityLabel("New version") }
                            }
                            .foregroundStyle(on ? Look.ink : Look.ink2).padding(.horizontal, names ? 12 : 10).frame(height: 30)
                            .background { if on { Capsule().fill(Look.fill2).matchedGeometryEffect(id: "lens", in: lens) } }.contentShape(Capsule())
                        }.buttonStyle(.plain).help(s.title).accessibilityLabel(waiting > 0 ? "\(s.title), \(waiting) new" : s.title).accessibilityAddTraits(on ? .isSelected : [])
                    }
                }.padding(3).glass()
                Spacer(minLength: 8)
                if store.ready, store.l.has { Island(width: g.size.width) }
            }.padding(.trailing, 14).frame(height: Lights.height)
        }
        .frame(height: Lights.height)
        .background { Color.clear.contentShape(Rectangle()).gesture(TapGesture(count: 2).onEnded { NSApp.keyWindow?.performZoom(nil) }).simultaneousGesture(WindowDragGesture()).allowsWindowActivationEvents(true) }
    }
}
