// For checking the app: "--demo --drive" runs it out of sight, and a test tells it line by line what to press and type. It only works with the sample data.
import AppKit
import SwiftUI
import UniformTypeIdentifiers

enum Drive {
    static let on = Engine.demo && CommandLine.arguments.contains("--drive")
    private static var stage: NSWindow?
    /// Whether the app counts as the one you're using.
    static var front = on

    static func start() {
        guard on else { return }
        // On a Mac where nothing like VoiceOver has run yet, SwiftUI describes its pages only once it's told that somebody reads them.
        let says = NSAccessibility.Attribute(rawValue: "AXEnhancedUserInterface"); NSApp.accessibilitySetValue(NSNumber(value: true), forAttribute: says)
        stage = Main.shared?.window; stage?.setFrameAutosaveName(""); stage?.setFrame(NSRect(x: -20000, y: -20000, width: 1280, height: 820), display: true)
        say(["ready": true, "port": API.base])
        Thread.detachNewThread {
            while let line = readLine() {
                guard let j = JSON(data: Data(line.utf8)) else { continue }
                let done = DispatchSemaphore(value: 0)
                Task { @MainActor in say(await act(j)); done.signal() }
                done.wait()
            }
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }
    private static func say(_ d: [String: Any]) { if let t = try? JSONSerialization.data(withJSONObject: d) { FileHandle.standardOutput.write(Data("@".utf8) + t + Data("\n".utf8)) } }

    /// Every window of the app, also a small panel, is all but see-through and lets the mouse through before it's shown. The app you're using stays in front.
    static func hide() {
        let none: @convention(block) (NSApplication, Bool) -> Void = { _, _ in }
        if let m = class_getInstanceMethod(NSApplication.self, #selector(NSApplication.activate(ignoringOtherApps:))) { method_setImplementation(m, imp_implementationWithBlock(none)) }
        _ = NotificationCenter.default.addObserver(forName: NSMenu.didBeginTrackingNotification, object: nil, queue: nil) { n in
            MainActor.assumeIsolated {
                guard let m = n.object as? NSMenu, m != NSApp.mainMenu else { return }
                caught = m; tracking += 1; for w in NSApp.windows { w.vanish() }
                // Closed only once it waits for events: a menu that's closed before that never lets go.
                let t = Timer(timeInterval: 0.06, repeats: true) { t in MainActor.assumeIsolated { if tracking > 0 { m.cancelTrackingWithoutAnimation(); nudge() } else { t.invalidate() } } }
                RunLoop.main.add(t, forMode: .eventTracking); RunLoop.main.add(t, forMode: .common)
            }
        }
        _ = NotificationCenter.default.addObserver(forName: NSMenu.didEndTrackingNotification, object: nil, queue: nil) { _ in MainActor.assumeIsolated { tracking -= 1 } }
        for s in [#selector(NSWindow.order(_:relativeTo:)), #selector(NSWindow.orderFront(_:)), #selector(NSWindow.orderFrontRegardless), #selector(NSWindow.makeKeyAndOrderFront(_:))] { swap(NSWindow.self, s) }
        for (a, b) in [(#selector(getter: NSWindow.isKeyWindow), #selector(getter: NSWindow.drivenKey)), (#selector(getter: NSWindow.isMainWindow), #selector(getter: NSWindow.drivenKey))] {
            if let m = class_getInstanceMethod(NSWindow.self, a), let n = class_getInstanceMethod(NSWindow.self, b) { method_setImplementation(m, method_getImplementation(n)) }
        }
    }
    private static func swap(_ c: AnyClass, _ s: Selector) {
        guard let m = class_getInstanceMethod(c, s) else { return }
        let old = method_getImplementation(m)
        if s == #selector(NSWindow.order(_:relativeTo:)) {
            typealias F = @convention(c) (NSWindow, Selector, NSWindow.OrderingMode, Int) -> Void
            let f = unsafeBitCast(old, to: F.self), new: @convention(block) (NSWindow, NSWindow.OrderingMode, Int) -> Void = { w, m, n in w.vanish(); f(w, s, m, n) }
            method_setImplementation(m, imp_implementationWithBlock(new))
        } else if s == #selector(NSWindow.orderFrontRegardless) {
            typealias F = @convention(c) (NSWindow, Selector) -> Void
            let f = unsafeBitCast(old, to: F.self), new: @convention(block) (NSWindow) -> Void = { w in w.vanish(); f(w, s) }
            method_setImplementation(m, imp_implementationWithBlock(new))
        } else {
            typealias F = @convention(c) (NSWindow, Selector, Any?) -> Void
            let f = unsafeBitCast(old, to: F.self), new: @convention(block) (NSWindow, Any?) -> Void = { w, a in w.vanish(); f(w, s, a) }
            method_setImplementation(m, imp_implementationWithBlock(new))
        }
    }

    // ---- What a test can ask for ----
    private static func act(_ j: JSON) async -> [String: Any] {
        switch j["do"].str {
        case "look": let from = Date.now, all = Eyes.look(); return ["ms": Int(Date.now.timeIntervalSince(from) * 1000), "seen": all.map(row), "route": Store.shared.route.hash, "query": Store.shared.route.query, "toasts": Store.shared.toasts.map(\.text)]
        case "go": if let r = Route(j.to.str) { Store.shared.route = r }; return ["ok": true]
        case "size": stage?.setContentSize(NSSize(width: j.w.double ?? 1280, height: j.h.double ?? 820)); return ["ok": true]
        case "dark": stage?.appearance = NSAppearance(named: j.on.isTrue ? .darkAqua : .aqua); return ["ok": true]
        case "shot": return shot(j.path.str, j.window.string)
        case "menu": return menu(j.path.list.map(\.str))
        case "press": guard let s = await find(j) else { return ["ok": false, "why": "not there"] }; return ["ok": j.action.str == "menu" ? Eyes.menu(s) : Eyes.press(s), "on": s.on]
        case "type": guard let s = await find(j) else { return ["ok": false, "why": "not there"] }; return type(j.text.str, at: s.frame, more: j.more.isTrue)
        case "key": return key(j.key.str, j.mods.list.map(\.str), j.window.string)
        case "pick": guard let s = await find(j) else { return ["ok": false, "why": "not there"] }; return await pick(j.item.list.map(\.str), s)
        case "items": guard let s = await find(j) else { return ["ok": false, "why": "not there"] }; return await items(s)
        case "use": for _ in 0..<20 where RunLoop.main.currentMode == .eventTracking { nudge(); try? await Task.sleep(for: .milliseconds(50)) }; return use()
        case "scroll": return scroll(NSPoint(x: j.x.double ?? 0, y: j.y.double ?? 0), to: j.to.str)
        case "attach": NotificationCenter.default.post(name: .attach, object: j.box.str, userInfo: ["files": j.files.list.map { URL(filePath: $0.str) }]); return ["ok": true]
        case "drag": if j.label.string != nil { guard let s = await find(j) else { return ["ok": false, "why": "not there"] }; return drag(j, over: s.frame) }; return drag(j)
        case "drop": return drop(j.away.isTrue)
        case "paste": guard let s = await find(j), let v = nearest(NSTextView.self, s.frame) else { return ["ok": false, "why": "no text box there"] }; v.window?.makeFirstResponder(v); v.paste(nil); return ["ok": true]
        case "land": NotificationCenter.default.post(name: .land, object: j.to.str, userInfo: ["right": j.right.isTrue]); return ["ok": true]
        case "close": NSApp.windows.first { $0.isVisible && $0 != stage && $0.title.contains(j.title.str) }?.performClose(nil); return ["ok": true]
        case "adjust": guard let s = await find(j) else { return ["ok": false, "why": "not there"] }; return ["ok": Eyes.move(s, up: j.up.isTrue)]
        // What a button in a notification does, without one on the screen.
        case "answer": System.shared.answered(j.info, j.action.str, j.text.str); return ["ok": true]
        case "front": front = j.on.isTrue; System.shared.arrange(); return ["ok": true]
        case "windows": return ["windows": NSApp.windows.filter(\.isVisible).map { ["title": $0.title, "kind": "\(Swift.type(of: $0))", "x": $0.frame.minX, "y": $0.frame.minY, "w": $0.frame.width, "h": $0.frame.height, "alpha": $0.alphaValue] as [String: Any] }]
        case "about": return ["about": Eyes.look().filter { $0.role == j.role.str && $0.label.isEmpty }.prefix(6).map { s in
            let names = ["Label", "Title", "Value", "Help", "ValueDescription", "RoleDescription", "Identifier", "TitleUIElement", "AttributedLabel", "Children", "ChildrenInNavigationOrder", "CustomContent", "Subrole", "Parent", "LinkedUIElements"]
            return names.map { n in let q = Selector(("accessibility" + n)); return "\(n)=" + (s.element.responds(to: q) ? s.element.perform(q)?.takeUnretainedValue().description ?? "nil" : "-").prefix(150) }.joined(separator: " | ")
        }]
        default: return ["ok": false, "why": "unknown"]
        }
    }
    private static func row(_ s: Seen) -> [String: Any] { ["role": s.role, "label": s.label, "value": s.value, "on": s.on, "chosen": s.chosen, "x": s.frame.minX, "y": s.frame.minY, "w": s.frame.width, "h": s.frame.height, "depth": s.depth] }
    /// Scrolls what lies at a point of the window (from its top left corner) to its start or end, and says how far down it is and how tall.
    private static func scroll(_ at: NSPoint, to: String) -> [String: Any] {
        guard let root = stage?.contentView else { return ["ok": false] }
        func all(_ v: NSView) -> [NSScrollView] { ((v as? NSScrollView).map { [$0] } ?? []) + v.subviews.flatMap(all) }
        let p = NSPoint(x: at.x, y: root.bounds.height - at.y)
        guard let v = all(root).filter({ $0.convert($0.bounds, to: root).contains(root.isFlipped ? at : p) }).max(by: { $0.bounds.width > $1.bounds.width }), let d = v.documentView else { return ["ok": false] }
        let most = max(0, d.bounds.height - v.contentView.bounds.height), y = to == "end" ? (d.isFlipped ? most : 0) : to == "start" ? (d.isFlipped ? 0 : most) : v.contentView.bounds.origin.y
        if !to.isEmpty { v.contentView.scroll(to: NSPoint(x: 0, y: y)); v.reflectScrolledClipView(v.contentView) }
        return ["ok": true, "y": v.contentView.bounds.origin.y, "tall": d.bounds.height, "shows": v.contentView.bounds.height]
    }
    /// Seconds of processor time so far, and the memory in MB as Activity Monitor counts it.
    private static func use() -> [String: Any] {
        var r = rusage(); getrusage(RUSAGE_SELF, &r)
        let cpu: Double = Double(r.ru_utime.tv_sec + r.ru_stime.tv_sec) + Double(r.ru_utime.tv_usec + r.ru_stime.tv_usec) / 1e6
        var v = task_vm_info_data_t(), n = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let ok = withUnsafeMutablePointer(to: &v) { $0.withMemoryRebound(to: integer_t.self, capacity: Int(n)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &n) } }
        return ["formulas": Formulas.shared.drawn, "odd": Formulas.shared.odd.count, "mode": RunLoop.main.currentMode?.rawValue ?? "", "open": tracking, "cpu": cpu, "mb": ok == KERN_SUCCESS ? Int(v.phys_footprint >> 20) : 0]
    }
    private static func find(_ j: JSON) async -> Seen? {
        let label = j.label.str, role = j.role.str, part = j.part.isTrue
        let all = Eyes.look().filter { s in
            (role.isEmpty || s.role == role) && (label.isEmpty || (part ? s.label.localizedCaseInsensitiveContains(label) || s.value.localizedCaseInsensitiveContains(label) : s.label == label || s.value == label))
        }
        let n = j.last.isTrue ? all.count - 1 : j.nth.int; return all.indices.contains(n) ? all[n] : nil
    }
    private static func views<V: NSView>(_: V.Type) -> [V] {
        func all(_ v: NSView) -> [V] { ((v as? V).map { [$0] } ?? []) + v.subviews.flatMap(all) }
        return NSApp.windows.filter(\.isVisible).compactMap(\.contentView).flatMap(all)
    }
    /// The view that stands where the screen reader said. It counts from the top left, windows count from the bottom left.
    private static func nearest<V: NSView>(_ k: V.Type, _ f: CGRect) -> V? {
        let top = NSScreen.screens.first?.frame.height ?? 0
        func off(_ v: V) -> CGFloat { guard let w = v.window else { return .infinity }; let r = w.convertToScreen(v.convert(v.bounds, to: nil)); return abs(r.midX - f.midX) + abs(top - r.midY - f.midY) }
        return views(k).min { off($0) < off($1) }.flatMap { off($0) < 60 ? $0 : nil }
    }
    private static func type(_ text: String, at f: CGRect, more: Bool) -> [String: Any] {
        // Somebody who writes also lets go of the last key.
        func letGo(_ w: NSWindow?) { if let w, let e = NSEvent.keyEvent(with: .keyUp, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: w.windowNumber, context: nil, characters: " ", charactersIgnoringModifiers: " ", isARepeat: false, keyCode: 49) { NSApp.postEvent(e, atStart: false) } }
        if let v = nearest(NSTextView.self, f) { v.window?.makeFirstResponder(v); v.insertText(text, replacementRange: more ? v.selectedRange() : NSRange(location: 0, length: (v.string as NSString).length)); letGo(v.window); return ["ok": true] }
        if let v = nearest(NSTextField.self, f) { v.window?.makeFirstResponder(v); if let e = v.currentEditor() as? NSTextView { e.insertText(text, replacementRange: more ? e.selectedRange() : NSRange(location: 0, length: (e.string as NSString).length)); letGo(v.window); return ["ok": true] } }
        return ["ok": false, "why": "no text box there"]
    }
    // Dragging something over a point of a window (from its top left corner), then letting go of it there or taking it away again. What's dragged is copied the way Finder and the lists of the app do it.
    private static var dragged: (what: Drag, to: NSView)?
    private static func drag(_ j: JSON, over f: CGRect? = nil) -> [String: Any] {
        guard let w = j.window.string.map({ t in NSApp.windows.first { $0.isVisible && $0 != stage && $0.title.contains(t) } }) ?? stage, let root = w.contentView else { return ["ok": false, "why": "no window"] }
        let b = dragged?.what.board ?? NSPasteboard(name: NSPasteboard.Name("acc-check-\(UUID().uuidString)")), files = j.files.list.map { NSURL(fileURLWithPath: $0.str) }
        if dragged == nil { b.clearContents(); if files.isEmpty { b.setString(j.text.str, forType: .string) } else { b.writeObjects(files) } }
        let at = f.map { w.convertPoint(fromScreen: NSPoint(x: $0.midX, y: (NSScreen.screens.first?.frame.height ?? 0) - $0.midY)) } ?? NSPoint(x: j.x.double ?? 0, y: root.bounds.height - (j.y.double ?? 0)), types = Set(b.types ?? [])
        // The view furthest in that takes this kind of thing, as macOS looks for it.
        let kinds = types.compactMap { UTType($0.rawValue) }; var asked: [String] = []
        func takes(_ v: NSView) -> Bool { let l = v.registeredDraggedTypes; if !l.isEmpty { asked.append("\(Swift.type(of: v)): \(l.map(\.rawValue).joined(separator: " "))") }; return l.contains { t in types.contains(t) || UTType(t.rawValue).map { u in kinds.contains { $0.conforms(to: u) } } == true } }
        func under(_ v: NSView) -> NSView? { guard !v.isHidden, v.convert(v.bounds, to: nil).contains(at) else { return nil }; for s in v.subviews.reversed() { if let t = under(s) { return t } }; return takes(v) ? v : nil }
        guard let v = under(root.superview ?? root) else { dragged?.to.draggingExited(dragged?.what); dragged = nil; return ["ok": true, "takes": 0, "why": "nothing there takes it", "dragged": types.map(\.rawValue), "asked": asked] }
        let d = Drag(w, at, b); if let was = dragged, was.to != v { was.to.draggingExited(was.what) }
        if dragged?.to != v { _ = v.draggingEntered(d) }; dragged = (d, v); return ["ok": true, "takes": Int(v.draggingUpdated(d).rawValue), "view": "\(Swift.type(of: v))"]
    }
    private static func drop(_ away: Bool) -> [String: Any] {
        guard let (d, v) = dragged else { return ["ok": false, "why": "nothing is dragged"] }; dragged = nil
        guard !away, v.draggingUpdated(d) != [] else { v.draggingExited(d); return ["ok": true, "took": false] }
        let took = v.prepareForDragOperation(d) && v.performDragOperation(d); if took { v.concludeDragOperation(d) }; return ["ok": true, "took": took]
    }
    private static func key(_ k: String, _ mods: [String], _ title: String?) -> [String: Any] {
        let codes: [String: (UInt16, String)] = ["return": (36, "\r"), "tab": (48, "\t"), "space": (49, " "), "escape": (53, "\u{1b}"), "left": (123, "\u{f702}"), "right": (124, "\u{f703}"), "down": (125, "\u{f701}"), "up": (126, "\u{f700}")]
        let (code, chars) = codes[k] ?? (0, k), w = title.flatMap { t in NSApp.windows.first { $0.isVisible && $0 != stage && ("\(Swift.type(of: $0))".contains(t) || $0.title.contains(t)) } } ?? stage
        var m: NSEvent.ModifierFlags = []; for x in mods { switch x { case "command": m.insert(.command); case "shift": m.insert(.shift); case "option": m.insert(.option); default: m.insert(.control) } }
        guard let w, let e = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: m, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: w.windowNumber, context: nil, characters: chars, charactersIgnoringModifiers: chars, isARepeat: false, keyCode: code) else { return ["ok": false] }
        if m.contains(.command), NSApp.mainMenu?.performKeyEquivalent(with: e) == true { return ["ok": true] }
        w.sendEvent(e); return ["ok": true]
    }
    private static func menu(_ path: [String]) -> [String: Any] {
        guard path.count == 2, let m = NSApp.mainMenu?.items.first(where: { $0.title == path[0] || $0.submenu?.title == path[0] })?.submenu else { return ["ok": false, "why": "no menu", "menus": NSApp.mainMenu?.items.map(\.title) ?? []] }
        m.update()
        guard let i = m.items.firstIndex(where: { $0.title == path[1] }) else { return ["ok": false, "why": "no item", "items": m.items.map(\.title)] }
        let was = m.items[i]; if was.isEnabled { m.performActionForItem(at: i) }
        return ["ok": was.isEnabled, "state": was.state.rawValue]
    }
    /// A menu that would open on the screen is only noted here.
    private static var caught: NSMenu?
    private static var tracking = 0
    private static var caughtAt = ""
    /// A menu that was closed waits for one more event before it lets go.
    private static func nudge() {
        // Never Escape: it would close the dialog that the menu belongs to.
        if let e = NSEvent.keyEvent(with: .flagsChanged, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: 0, context: nil, characters: "", charactersIgnoringModifiers: "", isARepeat: false, keyCode: 56) { NSApp.postEvent(e, atStart: false) }
        // A button that was pressed waits for the mouse to be let go.
        for w in [0, stage?.windowNumber ?? 0] { if let e = NSEvent.mouseEvent(with: .leftMouseUp, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: w, context: nil, eventNumber: 0, clickCount: 1, pressure: 0) { NSApp.postEvent(e, atStart: false) } }
    }
    private static func opened(_ s: Seen) async -> NSMenu? {
        var m = nearest(NSPopUpButton.self, s.frame)?.menu
        if m == nil, RunLoop.main.currentMode == .eventTracking, caughtAt == s.label { m = caught }
        caughtAt = s.label
        if m == nil { caught = nil; let button = ["MenuButton", "PopUpButton"].contains(s.role); if button { Eyes.press(s) } else { _ = Eyes.menu(s) }; for _ in 0..<(button ? 14 : 60) where caught == nil { try? await Task.sleep(for: .milliseconds(50)) }
            // Not every macOS opens it that way. Then a click on the button, which only this window gets.
            if button, caught == nil { click(s); for _ in 0..<50 where caught == nil { try? await Task.sleep(for: .milliseconds(50)) } }
            for _ in 0..<40 where tracking > 0 || RunLoop.main.currentMode == .eventTracking { nudge(); try? await Task.sleep(for: .milliseconds(50)) }; m = caught }
        if let m { m.delegate?.menuNeedsUpdate?(m); m.delegate?.menuWillOpen?(m); m.update() }
        return m
    }
    private static func click(_ s: Seen) {
        let top = NSScreen.screens.first?.frame.height ?? 0, at = NSPoint(x: s.frame.midX, y: top - s.frame.midY)
        guard let w = NSApp.windows.filter({ $0.isVisible && $0.frame.contains(at) }).max(by: { $0.level.rawValue < $1.level.rawValue }) else { return }
        for k in [NSEvent.EventType.leftMouseUp, .leftMouseDown] { if let e = NSEvent.mouseEvent(with: k, location: w.convertPoint(fromScreen: at), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: w.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: k == .leftMouseDown ? 1 : 0) { NSApp.postEvent(e, atStart: true) } }
    }
    private static func list(_ m: NSMenu) -> [[String: Any]] { m.items.filter { !$0.isSeparatorItem && !$0.isHidden }.map { ["title": $0.title, "on": $0.isEnabled, "chosen": $0.state == .on, "more": $0.submenu.map { s in s.delegate?.menuNeedsUpdate?(s); return list(s) } ?? []] } }
    private static func items(_ s: Seen) async -> [String: Any] { let m = await opened(s); return m.map { ["ok": true, "items": list($0)] } ?? ["ok": false, "why": "no menu there", "near": views(NSView.self).filter { v in v.window.map { w in v.convert(v.bounds, to: nil).offsetBy(dx: w.frame.minX, dy: w.frame.minY).intersects(s.frame) } ?? false }.suffix(12).map { "\(Swift.type(of: $0))" }.joined(separator: " ")] }
    private static func pick(_ path: [String], _ s: Seen) async -> [String: Any] {
        guard var m = await opened(s) else { return ["ok": false, "why": "no menu there, \(tracking) open, in \(RunLoop.main.currentMode?.rawValue ?? "none"), \(s.role) on \(s.on)"] }
        for (n, t) in path.enumerated() {
            guard let i = m.items.firstIndex(where: { $0.title == t }) ?? m.items.firstIndex(where: { $0.title.hasPrefix(t) }) else { return ["ok": false, "why": "no item “\(t)”", "items": m.items.map(\.title)] }
            if n == path.count - 1 { if let b = nearest(NSPopUpButton.self, s.frame), !b.pullsDown, path.count == 1 { b.selectItem(at: i) }; m.performActionForItem(at: i); m.delegate?.menuDidClose?(m); return ["ok": true] }
            guard let s = m.items[i].submenu else { return ["ok": false, "why": "no more under “\(t)”"] }
            s.delegate?.menuNeedsUpdate?(s); m = s
        }
        return ["ok": false]
    }
    private static func shot(_ path: String, _ title: String?) -> [String: Any] {
        guard let w = title.flatMap({ t in NSApp.windows.first { $0.isVisible && $0 != stage && ($0.title.contains(t) || "\(Swift.type(of: $0))".contains(t)) } }) ?? stage, let v = w.contentView, let rep = v.bitmapImageRepForCachingDisplay(in: v.bounds) else { return ["ok": false] }
        v.cacheDisplay(in: v.bounds, to: rep)
        return ["ok": (try? rep.representation(using: .png, properties: [:])?.write(to: URL(filePath: path))) != nil]
    }
}
private extension NSWindow {
    // A window that can't be seen at all isn't there for a screen reader either.
    func vanish() { alphaValue = 0.01; ignoresMouseEvents = true }
    @objc var drivenKey: Bool { isVisible }
}

/// Something on its way with the mouse.
private final class Drag: NSObject, @preconcurrency NSDraggingInfo {
    let window: NSWindow, at: NSPoint, board: NSPasteboard
    init(_ w: NSWindow, _ p: NSPoint, _ b: NSPasteboard) { window = w; at = p; board = b }
    var draggingDestinationWindow: NSWindow? { window }
    var draggingSourceOperationMask: NSDragOperation { [.copy, .generic, .move] }
    var draggingLocation: NSPoint { at }
    var draggedImageLocation: NSPoint { at }
    var draggedImage: NSImage? { nil }
    var draggingPasteboard: NSPasteboard { board }
    var draggingSource: Any? { nil }
    var draggingSequenceNumber: Int { board.changeCount }
    var draggingFormation = NSDraggingFormation.default, animatesToDestination = false, numberOfValidItemsForDrop = 1
    var springLoadingHighlight: NSSpringLoadingHighlight { .none }
    func slideDraggedImage(to p: NSPoint) {}
    func resetSpringLoading() {}
    override func namesOfPromisedFilesDropped(atDestination d: URL) -> [String]? { nil }
    func enumerateDraggingItems(options: NSDraggingItemEnumerationOptions, for view: NSView?, classes: [AnyClass], searchOptions: [NSPasteboard.ReadingOptionKey: Any], using block: @escaping (NSDraggingItem, Int, UnsafeMutablePointer<ObjCBool>) -> Void) {}
}
