// For checking the app: it reads its own window the way a screen reader does, and presses what it finds. Nothing on the screen or the mouse is touched.
import AppKit

/// One thing in the window that a screen reader would name.
nonisolated struct Seen: @unchecked Sendable {
    let role: String, label: String, value: String, frame: CGRect, depth: Int, on: Bool, element: AXUIElement
    var line: String { String(repeating: " ", count: depth) + "\(role.replacingOccurrences(of: "AX", with: "")) “\(label.prefix(90))”" + (value.isEmpty ? "" : " = “\(value.prefix(60))”") + (on ? "" : " off") }
}
nonisolated enum Eyes {
    private static func read(_ e: AXUIElement, _ key: String) -> CFTypeRef? { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(e, key as CFString, &v) == .success ? v : nil }
    private static func text(_ e: AXUIElement, _ key: String) -> String { (read(e, key) as? String) ?? "" }
    private static func frame(_ e: AXUIElement) -> CGRect {
        var p = CGPoint.zero, s = CGSize.zero
        if let v = read(e, "AXPosition"), CFGetTypeID(v) == AXValueGetTypeID() { AXValueGetValue(v as! AXValue, .cgPoint, &p) }
        if let v = read(e, "AXSize"), CFGetTypeID(v) == AXValueGetTypeID() { AXValueGetValue(v as! AXValue, .cgSize, &s) }
        return CGRect(origin: p, size: s)
    }
    /// Everything in every window of this app. It has to run away from the main thread, because that one answers.
    static func look() async -> [Seen] {
        await Task.detached(priority: .userInitiated) {
            let app = AXUIElementCreateApplication(getpid()); AXUIElementSetMessagingTimeout(app, 5)
            var out: [Seen] = []
            func walk(_ e: AXUIElement, _ depth: Int) {
                guard depth < 70, out.count < 6000 else { return }
                let role = text(e, "AXRole")
                guard role != "AXApplication" else { return }
                let title = text(e, "AXTitle"), about = text(e, "AXDescription"), value = read(e, "AXValue")
                out.append(Seen(role: role, label: about.isEmpty ? title : about, value: (value as? String) ?? (value as? NSNumber).map { "\($0)" } ?? "", frame: frame(e), depth: depth, on: (read(e, "AXEnabled") as? Bool) ?? true, element: e))
                for c in (read(e, "AXChildren") as? [AXUIElement]) ?? [] { walk(c, depth + 1) }
            }
            for w in (read(app, "AXWindows") as? [AXUIElement]) ?? [] { walk(w, 0) }
            return out
        }.value
    }
    @discardableResult static func press(_ s: Seen, _ action: String = "AXPress") async -> Bool { await Task.detached { AXUIElementPerformAction(s.element, action as CFString) == .success }.value }
}
