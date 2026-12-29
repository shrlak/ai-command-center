// What the app does with the Mac around it: notifications, the number in the Dock, the shortcut for a quick question, opening at login,
// sleep and lock, and exchanging itself for a new version.
import AppKit
import Carbon.HIToolbox
import Observation
import ServiceManagement
import UserNotifications

@Observable final class System {
    static let shared = System()
    /// Another app already uses the keys for a quick question.
    private(set) var quickRefused = false
    private var login = false
    @ObservationIgnored private var live = JSON.null
    /// The new version that waits: its number, its installer and whether it goes in when you quit.
    @ObservationIgnored private(set) var update = JSON.null
    @ObservationIgnored private var shown = JSON.null
    @ObservationIgnored private let notices = Notices()
    @ObservationIgnored private let keys = Keys()
    @ObservationIgnored private var started = false
    @ObservationIgnored private var arranging = false
    @ObservationIgnored private var installing = false
    @ObservationIgnored private var shutdown = false
    @ObservationIgnored private var locked = false
    @ObservationIgnored private var here = Date.now
    @ObservationIgnored private let pace: Double = { let p = Double(ProcessInfo.processInfo.environment["ACC_PACE"] ?? "") ?? 1; return p > 0 ? p : 1 }()

    func start() {
        guard !started else { return }
        started = true
        login = SMAppService.mainApp.status == .enabled
        notices.start()
        Engine.shared.heard = { m in System.shared.heard(m) }
        let app = NotificationCenter.default, mac = NSWorkspace.shared.notificationCenter, all = DistributedNotificationCenter.default()
        on(app, NSApplication.didChangeScreenParametersNotification) { Task { try? await Task.sleep(for: .milliseconds(300)); System.shared.arrange() } }
        on(app, NSApplication.didBecomeActiveNotification) { let s = System.shared; s.login = SMAppService.mainApp.status == .enabled; s.arrange() }
        on(app, NSApplication.didResignActiveNotification) { System.shared.arrange() }
        // While the Mac slept, the connection to the mailbox went stale without anyone noticing.
        on(mac, NSWorkspace.didWakeNotification) { System.shared.here = .now; Engine.shared.say(["wake": true]) }
        // Nothing is exchanged while the Mac shuts down. There's another chance next time.
        on(mac, NSWorkspace.willPowerOffNotification) { System.shared.shutdown = true; Task { try? await Task.sleep(for: .seconds(180)); System.shared.shutdown = false } }
        on(all, Notification.Name("com.apple.screenIsLocked")) { System.shared.locked = true }
        on(all, Notification.Name("com.apple.screenIsUnlocked")) { System.shared.locked = false; System.shared.here = .now }
        follow()
        if !Engine.demo { Task { while true { try? await Task.sleep(for: .seconds(60 * pace)); away() } } }
    }
    private func on(_ c: NotificationCenter, _ name: Notification.Name, _ run: @escaping @MainActor @Sendable () -> Void) { _ = c.addObserver(forName: name, object: nil, queue: .main) { _ in MainActor.assumeIsolated { run() } } }

    // ---- What the engine says ----
    func heard(_ m: JSON) {
        if m.live.has { live = m.live; update = m.update; show() }
        if m.restart.has { restart(quiet: m.restart.quiet.isTrue) }
        if m.notice.has { Task { let why = Drive.on ? nil : await notices.show(m.notice); Engine.shared.say(["noticed": why.map { $0 as Any } ?? NSNull()]) } }
    }
    /// If another copy of the app runs the engine, its messages go there. What the pages know is enough for the rest.
    private func follow() {
        withObservationTracking { if Store.shared.l.has { live = Store.shared.l } } onChange: { Task { @MainActor in System.shared.follow() } }
        show()
    }
    private func show() {
        let now = JSON.array([live.ui, live.waiting, update.version])
        guard live.has, now != shown else { return }
        shown = now
        let look: NSAppearance.Name? = live.ui.appearance.str == "light" ? .aqua : live.ui.appearance.str == "dark" ? .darkAqua : nil
        NSApp.appearance = look.flatMap { NSAppearance(named: $0) }
        NSApp.dockTile.badgeLabel = live.waiting.int > 0 ? String(live.waiting.int) : nil
        take(live.ui.quick.str)
        Main.shared?.refreshMenu(); arrange()
    }

    // ---- Windows ----
    /// A chat that has a window of its own opens there.
    func open(_ to: Route?) { if let to, Windows.shared.forward(to) { return }; Main.shared?.open(to) }
    /// The main window is what you're looking at.
    var inFront: Bool { guard NSApp.isActive || Drive.front, !Quick.shared.isKey, Windows.shared.front == nil, let w = Main.shared?.window else { return false }; return w.isVisible && !w.isMiniaturized }
    /// After anything about the windows, the displays or the settings has changed. Several changes in a row count once.
    func arrange() {
        guard started, !arranging else { return }
        arranging = true
        Task { try? await Task.sleep(for: .milliseconds(60)); arranging = false; place() }
    }
    private func place() {
        let w = Main.shared?.window, seen = w.map { $0.isVisible && ($0.occlusionState.contains(.visible) || Drive.on) } ?? false, on = live.has && live.ui.widget != .bool(false)
        Widgets.shared.show(on, hidden: inFront ? w?.screen : nil)
        // The engine looks around less often when nobody is watching.
        Bus.shared.watch(seen || Windows.shared.seen ? "main" : on || Quick.shared.isOpen || Engine.shared.borrowed || !live.has ? "widget" : nil)
    }

    // ---- Opens at login ----
    var openAtLogin: Bool {
        get { login }
        set {
            if Drive.on { login = newValue; return }
            do { if newValue { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() } } catch { Store.shared.toast(error.localizedDescription) }
            if newValue, SMAppService.mainApp.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
            login = SMAppService.mainApp.status == .enabled
        }
    }

    // ---- Keys for a quick question ----
    @discardableResult private func take(_ next: String) -> Bool { if Drive.on { return true }; let ok = keys.take(next); if quickRefused != (!ok && !next.isEmpty) { quickRefused.toggle() }; return ok }
    /// Tries new keys, so Settings can say at once if another app has them. Then the ones from before stay.
    func tryQuick(_ next: String) -> Bool {
        let was = keys.now
        if take(next) || next.isEmpty { Main.shared?.refreshMenu(); return true }
        take(was); return false
    }
    /// For the menu: only keys that work.
    var quickKeys: (key: String, mods: NSEvent.ModifierFlags)? { keys.works ? Keys.read(keys.now).map { ($0.key, $0.mods) } : nil }

    // ---- Notifications ----
    func testNotice() async -> String? { if Drive.on { return nil }; return await notices.show(JSON(["id": "test", "title": "Notifications work", "body": "This is how AI Command Center tells you that an answer is ready.", "to": "#/home"] as [String: Any])) }
    /// The page that shows this is in front right now.
    func looking(_ to: String) -> Bool { guard let r = Route(to) else { return false }; if Windows.shared.looking(r) { return true }; guard inFront else { return false }; let now = Store.shared.route; return now.section == r.section && now.id == r.id }

    // ---- A new version of the app ----
    /// Starts the new version's installer. It waits until this app has quit, exchanges the two, and opens the new one if asked to: "open", or "quiet" for behind everything else.
    private func install(_ reopen: String = "") -> Bool {
        guard update.script.has, !installing, !shutdown else { return false }
        var env = Detached.basics
        for (k, v) in update.env.fields { if let v = v.string { env[k] = v } }
        env["ACC_PID"] = String(getpid()); env["ACC_REOPEN"] = reopen
        installing = Detached.launch("/bin/bash", [update.script.str, "--swap"], env)
        return installing
    }
    /// quiet: nobody is at the Mac. The new version finds a note with what was open, so it comes back the same way.
    private func restart(quiet: Bool) {
        guard install(quiet ? "quiet" : "open") else { return }
        if quiet {
            var note: [String: Any] = ["at": Date.now.timeIntervalSince1970]
            if let w = Main.shared?.window, w.isVisible { note["page"] = Store.shared.route.hash; note["query"] = Store.shared.route.query; note["full"] = w.styleMask.contains(.fullScreen) }
            UserDefaults.standard.set(note, forKey: "back")
        }
        // An open sheet would keep the app from quitting.
        for w in NSApp.windows { w.attachedSheet?.preventsApplicationTerminationWhenModal = false }
        NSApp.terminate(nil)
        // Still here: something kept it open. The installer gives up after a minute, then the button works again.
        Task { try? await Task.sleep(for: .seconds(65)); installing = false }
    }
    /// After an update that went in by itself: the page that was open, or none if only the widget was there. nil: this is a normal start.
    func cameBack() -> (page: Route?, full: Bool)? {
        let d = UserDefaults.standard
        guard let note = d.dictionary(forKey: "back") else { return nil }
        d.removeObject(forKey: "back")
        guard let at = note["at"] as? Double, Date.now.timeIntervalSince1970 - at < 600 else { return nil }
        var page = (note["page"] as? String).flatMap { Route($0) }
        page?.query = note["query"] as? [String: String] ?? [:]
        return (page, note["full"] as? Bool ?? false)
    }
    /// While a new version waits, the engine hears once a minute how long nobody has touched the Mac. Not while you choose a file or have a sheet open, which may hold something you wrote.
    private func away() {
        guard update.onQuit.isTrue, !installing, NSApp.modalWindow == nil, !NSApp.windows.contains(where: { ($0 is NSSavePanel && $0.isVisible) || $0.attachedSheet != nil }) else { return }
        let idle = min(CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!), Date.now.timeIntervalSince(here) / pace)
        Engine.shared.say(["away": ["locked": locked, "idle": idle] as [String: Any]])
    }
    /// The app quits. A version that waits goes in now.
    func leaving() { if update.onQuit.isTrue { _ = install() } }
    /// The button in Settings. It asks again, even if you once said “Not Now”.
    func moveHome() { guard Mover.astray else { return }; Task { if !(await Mover.settle(asked: true)) { NSApp.terminate(nil) } } }
}

// ---- The shortcut that works in every app ----
private final class Keys {
    private(set) var now = ""
    private(set) var works = false
    private var ref: EventHotKeyRef?
    private var listening = false
    /// "Alt+Shift+Space", as the settings write it.
    static func read(_ s: String) -> (code: Int, carbon: Int, key: String, mods: NSEvent.ModifierFlags)? {
        var carbon = 0
        var mods: NSEvent.ModifierFlags = []
        var code: Int?
        var key = ""
        for part in s.split(separator: "+") {
            switch part {
            case "Alt": carbon |= optionKey; mods.insert(.option)
            case "Shift": carbon |= shiftKey; mods.insert(.shift)
            case "Command": carbon |= cmdKey; mods.insert(.command)
            case "Control": carbon |= controlKey; mods.insert(.control)
            case "Space": code = kVK_Space; key = " "
            case "Q": code = kVK_ANSI_Q; key = "q"
            default: return nil
            }
        }
        return code.map { ($0, carbon, key, mods) }
    }
    /// Returns false if macOS or another app already uses these keys. Keys that didn’t work are tried again, because the other app may be gone.
    func take(_ next: String) -> Bool {
        if next == now, works || next.isEmpty { return works }
        if let ref { UnregisterEventHotKey(ref) }
        ref = nil; now = next; works = false
        guard let k = Keys.read(next) else { return false }
        if !listening {
            var kind = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
            listening = InstallEventHandler(GetApplicationEventTarget(), pressed, 1, &kind, nil, nil) == noErr
        }
        let name = EventHotKeyID(signature: 0x4143_4351, id: 1)
        works = RegisterEventHotKey(UInt32(k.code), UInt32(k.carbon), name, GetApplicationEventTarget(), OptionBits(kEventHotKeyExclusive), &ref) == noErr
        return works
    }
}
nonisolated private func pressed(_ next: EventHandlerCallRef?, _ event: EventRef?, _ data: UnsafeMutableRawPointer?) -> OSStatus { Task { @MainActor in Quick.shared.toggle() }; return noErr }

// ---- Notifications ----
private final class Notices: NSObject, UNUserNotificationCenterDelegate {
    private var center: UNUserNotificationCenter { .current() }
    /// An answer can be answered right in the notification. A question can be allowed or not, if the engine says which one it is.
    func start() {
        let reply = UNTextInputNotificationAction(identifier: "reply", title: "Reply", options: [], textInputButtonTitle: "Send", textInputPlaceholder: "Message")
        let yes = UNNotificationAction(identifier: "yes", title: "Allow", options: [.authenticationRequired]), no = UNNotificationAction(identifier: "no", title: "Don’t allow", options: [])
        center.delegate = self
        center.setNotificationCategories([UNNotificationCategory(identifier: "reply", actions: [reply], intentIdentifiers: [], options: []), UNNotificationCategory(identifier: "ask", actions: [yes, no], intentIdentifiers: [], options: [])])
    }
    /// Returns nil once it's shown, or the reason why macOS doesn't show it. macOS asks for permission the first time there's something to show.
    func show(_ n: JSON) async -> String? {
        if System.shared.looking(n.to.str) { return nil }
        let id = n["id"].str
        do {
            let state = await center.notificationSettings().authorizationStatus
            if state == .notDetermined { guard try await center.requestAuthorization(options: [.alert, .sound, .badge]) else { return "Notifications aren’t allowed" } }
            else if state == .denied { return "Notifications aren’t allowed" }
            let c = UNMutableNotificationContent()
            c.title = n.title.str; c.subtitle = n.subtitle.str; c.body = n.body.str; c.sound = .default; c.threadIdentifier = id
            c.categoryIdentifier = n.ask.has ? "ask" : id.hasPrefix("chat:") || id.hasPrefix("group:") ? "reply" : ""
            var info: [String: Any] = ["to": n.to.str, "url": n.url.str]
            if n.ask.has { info["ask"] = n.ask.any }
            c.userInfo = info
            center.removeDeliveredNotifications(withIdentifiers: [id])
            try await center.add(UNNotificationRequest(identifier: id, content: c, trigger: nil))
            return nil
        } catch { return error.localizedDescription }
    }
    nonisolated func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) { done([.banner, .list, .sound]) }
    nonisolated func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let info = JSON(r.notification.request.content.userInfo as? [String: Any] ?? [:]), action = r.actionIdentifier, text = (r as? UNTextInputNotificationResponse)?.userText ?? ""
        Task { @MainActor in System.shared.answered(info, action, text) }
        done()
    }
}
extension System {
    /// A click opens the page or the link. A reply and an answer go straight to the engine, and if that didn't work, another notification says so.
    func answered(_ info: JSON, _ action: String, _ text: String) {
        let to = Route(info.to.str), id = to?.id ?? ""
        switch action {
        case "reply": Task { await attempt("Your reply wasn’t sent", info) { try await API.call(to?.section == .groups ? "room/say" : "chat/say", ["id": id, "text": text]) } }
        case "yes", "no": Task { await attempt("Your answer didn’t arrive", info) { try await API.call("chat/answer", ["id": id, "ask": info.ask.any, "yes": action == "yes"]) } }
        case UNNotificationDefaultActionIdentifier: if info.url.str.hasPrefix("https://"), let u = URL(string: info.url.str) { NSWorkspace.shared.open(u) } else { open(to) }
        default: break
        }
    }
    func attempt(_ title: String, _ info: JSON, _ work: () async throws -> JSON) async {
        do { _ = try await work() } catch { _ = await notices.show(JSON(["id": "trouble", "title": title, "body": error.localizedDescription, "to": info.to.str] as [String: Any])) }
    }
}

// ---- Programs that outlive the app ----
nonisolated enum Detached {
    /// What a program needs to know about you. Nothing else of this app's surroundings goes along.
    static var basics: [String: String] { ProcessInfo.processInfo.environment.filter { ["HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "PATH"].contains($0.key) && !$0.value.isEmpty } }
    /// Starts it in a session of its own and without any open file of this app, so it goes on when the app is gone.
    static func launch(_ path: String, _ args: [String], _ env: [String: String]) -> Bool {
        var attr: posix_spawnattr_t?
        var files: posix_spawn_file_actions_t?
        var pid: pid_t = 0
        posix_spawnattr_init(&attr); posix_spawn_file_actions_init(&files)
        defer { posix_spawnattr_destroy(&attr); posix_spawn_file_actions_destroy(&files) }
        posix_spawnattr_setflags(&attr, Int16(POSIX_SPAWN_SETSID | POSIX_SPAWN_CLOEXEC_DEFAULT))
        posix_spawn_file_actions_addopen(&files, 0, "/dev/null", O_RDONLY, 0); posix_spawn_file_actions_addopen(&files, 1, "/dev/null", O_WRONLY, 0); posix_spawn_file_actions_addopen(&files, 2, "/dev/null", O_WRONLY, 0)
        posix_spawn_file_actions_addchdir_np(&files, "/")
        var words: [UnsafeMutablePointer<CChar>?] = ([path] + args).map { (s: String) -> UnsafeMutablePointer<CChar>? in strdup(s) }
        var vars: [UnsafeMutablePointer<CChar>?] = env.map { (e) -> UnsafeMutablePointer<CChar>? in strdup("\(e.key)=\(e.value)") }
        words.append(nil); vars.append(nil)
        defer { for p in words + vars { free(p) } }
        return posix_spawn(&pid, path, &files, &attr, words, vars) == 0
    }
    /// Runs one of the Mac's own tools to its end: whether it did its job, and what it said.
    static func tool(_ path: String, _ args: [String]) async -> (ok: Bool, said: String) {
        await withCheckedContinuation { (done: CheckedContinuation<(ok: Bool, said: String), Never>) in
            DispatchQueue.global().async {
                let p = Process(), out = Pipe()
                p.executableURL = URL(filePath: path); p.arguments = args; p.standardOutput = out; p.standardError = out; p.standardInput = FileHandle.nullDevice
                guard (try? p.run()) != nil else { return done.resume(returning: (ok: false, said: "")) }
                let said = String(decoding: out.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
                p.waitUntilExit(); done.resume(returning: (ok: p.terminationStatus == 0, said: said))
            }
        }
    }
}

// ---- The right place ----
/// The app's place is an Applications folder: only there can it exchange itself for a new version. A copy that runs from the disk image or from Downloads offers to move there.
enum Mover {
    static let id = "local.ai-command-center"
    private static let folders = [URL(filePath: "/Applications"), FileManager.default.homeDirectoryForCurrentUser.appending(path: "Applications")]
    private static var here: URL { Bundle.main.bundleURL }
    private static var version: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0" }
    /// A copy that Xcode has just built stays where it is, and the sample never replaces anything.
    static var astray: Bool { !Engine.demo && Bundle.main.bundleIdentifier == id && !here.path.contains("/Build/Products/") && !folders.contains { here.path.hasPrefix($0.path + "/") } }

    private struct Copy { let at: URL, version: String }
    private enum Step { case open, ask, stay }
    /// The app that's already in one of these folders, in any version.
    private static func installed() -> Copy? {
        for f in folders {
            let at = f.appending(path: "AI Command Center.app")
            if let p = NSDictionary(contentsOf: at.appending(path: "Contents/Info.plist")), p["CFBundleIdentifier"] as? String == id { return Copy(at: at, version: p["CFBundleShortVersionString"] as? String ?? "0") }
        }
        return nil
    }
    private static func older(_ a: String, _ b: String) -> Bool { a.compare(b, options: .numeric) == .orderedAscending }
    /// stay: the version that was told not to move. handed: the one in Applications was opened a moment ago, and this is what came back, so it isn't tried again.
    private static func plan(_ there: Copy?, asked: Bool) -> Step {
        let d = UserDefaults.standard
        if let there, !older(there.version, version) { return Date.now.timeIntervalSince1970 - d.double(forKey: "handed") < 60 ? .stay : .open }
        return !asked && d.string(forKey: "stay") == version ? .stay : .ask
    }
    /// Offers to move this copy to Applications. Returns true if it goes on where it is.
    static func settle(asked: Bool = false) async -> Bool {
        var there = installed()
        switch plan(there, asked: asked) { case .open: return await handOver(there!.at); case .stay: return true; case .ask: break }
        guard question(there?.version) else { UserDefaults.standard.set(version, forKey: "stay"); return true }
        do {
            if let old = there {
                guard await closeOld(old.at) else { throw Trouble("The older version is still open.") }
                there = installed()
                if case .open = plan(there, asked: asked) { return await handOver(there!.at) }
            }
            let to = try await move(there?.at)
            // The copy in Applications opens as soon as this one has quit.
            _ = Detached.launch("/bin/sh", ["-c", "while kill -0 \"$0\" 2>/dev/null; do sleep 0.2; done; exec /usr/bin/open \"$1\"", String(getpid()), to.path], Detached.basics)
            return false
        } catch {
            let a = NSAlert(); a.alertStyle = .critical; a.messageText = "The app couldn’t be moved"; a.informativeText = "\(error.localizedDescription) Quit AI Command Center everywhere, then drag it to Applications in the Finder."
            NSApp.activate(ignoringOtherApps: true); a.runModal(); return true
        }
    }
    /// The question, in the way macOS asks.
    private static func question(_ there: String?) -> Bool {
        let a = NSAlert()
        a.messageText = there.map { "Replace version \($0) in Applications with \(version)?" } ?? "Move AI Command Center to Applications?"
        a.informativeText = "The app can only update itself from there.\(there == nil ? "" : " The older version is closed first and goes to the Trash.") Your chats and settings stay."
        a.addButton(withTitle: there == nil ? "Move to Applications" : "Replace"); a.addButton(withTitle: "Not Now").keyEquivalent = "\u{1b}"
        NSApp.activate(ignoringOtherApps: true)
        return a.runModal() == .alertFirstButtonReturn
    }
    /// Ends the version in Applications. It may have an update of its own waiting, which goes in when it quits.
    private static func closeOld(_ at: URL) async -> Bool {
        for a in NSRunningApplication.runningApplications(withBundleIdentifier: id) where a.bundleURL?.standardizedFileURL.path == at.standardizedFileURL.path { a.terminate() }
        for _ in 0..<100 {
            if !(await Detached.tool("/usr/bin/pgrep", ["-f", "\(at.path)/Contents/MacOS/|install\\.sh --swap"])).ok { return true }
            try? await Task.sleep(for: .milliseconds(200))
        }
        return false
    }
    /// The version in Applications takes over. macOS would run a downloaded one from a hidden place, so it loses that mark, as it does when it's moved.
    /// But only if it's the very same app as this one, which was allowed to open. About any other version, macOS asks as usual.
    private static func handOver(_ at: URL) async -> Bool {
        UserDefaults.standard.set(Date.now.timeIntervalSince1970, forKey: "handed")
        func seal(_ u: URL) async -> String? { await Detached.tool("/usr/bin/codesign", ["-dvvv", u.path]).said.firstMatch(of: /CDHash=([0-9a-f]{40})/).map { String($0.1) } }
        let mine = await seal(here), other = await seal(at)
        if mine != nil, mine == other, await Detached.tool("/usr/bin/codesign", ["--verify", "--deep", at.path]).ok { await free(at) }
        _ = Detached.launch("/usr/bin/open", [at.path], Detached.basics)
        return false
    }
    private static func free(_ at: URL) async { _ = await Detached.tool("/usr/bin/xattr", ["-d", "-r", "com.apple.quarantine", at.path]) }
    /// Into the folder for everyone, or into your own if this account may not change that one. What was there goes to the Trash.
    private static func move(_ old: URL?) async throws -> URL {
        let from = here, places = folders
        let to = try await Task.detached { () throws -> URL in do { return try put(from, places[0]) } catch { return try put(from, places[1]) } }.value
        await free(to)
        if let old, old.path != to.path { try? FileManager.default.trashItem(at: old, resultingItemURL: nil) }
        // On a disk image or in a hidden place this isn't possible, and it doesn't matter there.
        try? FileManager.default.trashItem(at: from, resultingItemURL: nil)
        return to
    }
    /// It's copied under a hidden name first, so the old one only goes once the new one is whole.
    nonisolated private static func put(_ app: URL, _ folder: URL) throws -> URL {
        let f = FileManager.default, to = folder.appending(path: "AI Command Center.app"), fresh = folder.appending(path: ".AI Command Center.new")
        try f.createDirectory(at: folder, withIntermediateDirectories: true); try? f.removeItem(at: fresh)
        do {
            try f.copyItem(at: app, to: fresh)
            if f.fileExists(atPath: to.path) { try f.trashItem(at: to, resultingItemURL: nil) }
            try f.moveItem(at: fresh, to: to)
        } catch { try? f.removeItem(at: fresh); throw error }
        return to
    }
}
