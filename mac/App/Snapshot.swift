// For checking the app: "--snapshot <folder> --pages home,chats --size 1280x820 --dark" draws its own window into pictures, without showing it.
// The pages "widget" and "quick" are the floating strip, closed and open, and the window for a quick question.
import AppKit
import SwiftUI

enum Snapshot {
    private static func value(_ name: String) -> String? { let a = CommandLine.arguments; return a.firstIndex(of: name).flatMap { a.indices.contains($0 + 1) ? a[$0 + 1] : nil } }
    static let folder = value("--snapshot")
    /// "chats/~Compare beam" is the first chat with these words in its title. The samples get new ids at every start.
    private static func named(_ s: Section, _ words: String) async -> String? {
        let all = switch s { case .chats: (try? await API.call(API.path("chats", ["search": words])))?.chats.list; case .groups: (try? await API.call("rooms"))?.list; default: Store.shared.s.projects.list }
        return (all ?? []).first { ($0.title.string ?? $0.name.str).localizedCaseInsensitiveContains(words) }?["id"].string
    }
    static func start() {
        guard let folder else { return }
        let size = (value("--size") ?? "1280x820").split(separator: "x").compactMap { Double($0) }, pages = (value("--pages") ?? "home").split(separator: ",").map(String.init), wait = Double(value("--wait") ?? "2.5") ?? 2.5
        Task {
            let w = Main.window(); w.setFrameAutosaveName(""); w.setContentSize(NSSize(width: size[0], height: size[1])); w.setFrameOrigin(NSPoint(x: -20000, y: -20000)); w.appearance = NSAppearance(named: CommandLine.arguments.contains("--dark") ? .darkAqua : .aqua)
            w.orderBack(nil); Lights.place(w)
            for p in pages {
                if p == "widget" { await widget(folder, wait); continue }
                if p == "quick" { await quick(folder, wait, w.appearance); continue }
                if var r = Route("#/" + p) { if let t = r.id, t.hasPrefix("~") { r.id = await named(r.section, String(t.dropFirst())) }; Store.shared.route = r }
                try? await Task.sleep(for: .seconds(wait))
                await draw(w, String(p.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-").prefix(60)), folder)
            }
            NSApp.terminate(nil)
        }
    }
    private static func draw(_ w: NSWindow, _ name: String, _ folder: String) async {
        guard let v = w.contentView, let rep = v.bitmapImageRepForCachingDisplay(in: v.bounds) else { return }
        v.cacheDisplay(in: v.bounds, to: rep)
        try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        do { try rep.representation(using: .png, properties: [:])?.write(to: URL(filePath: folder).appending(path: "\(name).png")); print("ok \(name) \(Int(v.bounds.width))x\(Int(v.bounds.height))") } catch { print("FAIL \(name): \(error.localizedDescription)") }
        if CommandLine.arguments.contains("--tree") { for s in Eyes.look() { print(s.line) } }
    }
    private static func widget(_ folder: String, _ wait: Double) async {
        let s = Strip("picture"); s.pinned = true; s.place(CGRect(x: 0, y: 0, width: 1440, height: 900))
        let w = Floating(StripView(strip: s).environment(Store.shared), title: "Widget", level: .normal); w.appearance = NSAppearance(named: .darkAqua)
        func fit() { w.setFrame(NSRect(x: -20000, y: -20000, width: s.stage.width, height: s.stage.height), display: true) }
        fit(); w.orderBack(nil)
        try? await Task.sleep(for: .seconds(wait)); s.fit(); fit(); await draw(w, "widget", folder)
        s.unfold(); fit(); try? await Task.sleep(for: .seconds(max(2, wait))); fit(); try? await Task.sleep(for: .milliseconds(300)); await draw(w, "widget-open", folder)
        w.close()
    }
    private static func quick(_ folder: String, _ wait: Double, _ look: NSAppearance?) async {
        let w = Floating(QuickView(ask: QuickAsk()).environment(Store.shared), title: "Quick question", level: .normal); w.appearance = look
        w.setFrame(NSRect(x: -20000, y: -20000, width: Quick.width, height: 132), display: true); w.orderBack(nil)
        try? await Task.sleep(for: .seconds(wait)); await draw(w, "quick", folder); w.close()
    }
}
