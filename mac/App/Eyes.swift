// For checking the app: it reads its own window the way a screen reader does, and presses what it finds. Nothing on the screen or the mouse is touched,
// and it also works while the Mac is locked.
import AppKit

/// One thing in the window that a screen reader would name.
struct Seen {
    let role: String, label: String, value: String, frame: CGRect, depth: Int, on: Bool, chosen: Bool, element: NSObject
    var line: String { String(repeating: " ", count: depth) + "\(role) “\(label.prefix(90))”" + (value.isEmpty ? "" : " = “\(value.prefix(60))”") + (chosen ? " *" : "") + (on ? "" : " off") }
}
enum Eyes {
    private static func ask(_ o: NSObject, _ name: String) -> Any? { let s = Selector((name)); return o.responds(to: s) ? o.perform(s)?.takeUnretainedValue() : nil }
    private static func yes(_ o: NSObject, _ name: String) -> Bool? {
        let s = Selector((name)); guard o.responds(to: s) else { return nil }
        typealias F = @convention(c) (NSObject, Selector) -> Bool; return unsafeBitCast(o.method(for: s), to: F.self)(o, s)
    }
    private static func frame(_ o: NSObject) -> CGRect {
        let s = Selector(("accessibilityFrame")); guard o.responds(to: s) else { return .zero }
        typealias F = @convention(c) (NSObject, Selector) -> NSRect; let r = unsafeBitCast(o.method(for: s), to: F.self)(o, s)
        // Screens count from the bottom left, everyone else from the top left.
        guard r.minX.isFinite, r.minY.isFinite, r.width.isFinite, r.height.isFinite else { return .zero }
        return CGRect(x: r.minX, y: (NSScreen.screens.first?.frame.height ?? 0) - r.maxY, width: r.width, height: r.height)
    }
    /// Everything in every window of this app.
    static func look() -> [Seen] {
        var out: [Seen] = [], met: [ObjectIdentifier: NSObject] = [:]
        func walk(_ o: NSObject, _ depth: Int, _ steps: Int = 0) {
            guard steps < 60, met.count < 6000, met.updateValue(o, forKey: ObjectIdentifier(o)) == nil, yes(o, "isAccessibilityHidden") != true else { return }
            let kids = (ask(o, "accessibilityChildren") as? [Any])?.compactMap { $0 as? NSObject } ?? []
            var deeper = depth
            // A screen reader doesn't stop at things that are only there to hold others.
            if yes(o, "isAccessibilityElement") != false || o is NSWindow {
                let about = ask(o, "accessibilityLabel") as? String ?? "", name = ask(o, "accessibilityTitle"), title = name as? String ?? (name as? NSAttributedString)?.string ?? "", v = ask(o, "accessibilityValue")
                let role = (ask(o, "accessibilityRole") as? String ?? "").replacingOccurrences(of: "AX", with: "")
                let value = (v as? String) ?? (v as? NSAttributedString)?.string ?? (v as? NSNumber).map { "\($0)" } ?? ""
                out.append(Seen(role: role, label: about.isEmpty ? title : about, value: value, frame: frame(o), depth: depth, on: yes(o, "isAccessibilityEnabled") ?? true, chosen: yes(o, "isAccessibilitySelected") ?? false, element: o)); deeper += 1
            }
            for k in kids { walk(k, deeper, steps + 1) }
        }
        for w in NSApp.windows where w.isVisible { walk(w, 0) }
        return out
    }
    @discardableResult static func press(_ s: Seen) -> Bool { yes(s.element, "accessibilityPerformPress") ?? false }
    static func menu(_ s: Seen) -> Bool { yes(s.element, "accessibilityPerformShowMenu") ?? false }
    static func move(_ s: Seen, up: Bool) -> Bool { yes(s.element, up ? "accessibilityPerformIncrement" : "accessibilityPerformDecrement") ?? false }
}
