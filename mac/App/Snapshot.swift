// For checking the app: "--snapshot <folder> --pages home,chats --size 1280x820 --dark" draws its own window into pictures, without showing it.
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
                if var r = Route("#/" + p) { if let t = r.id, t.hasPrefix("~") { r.id = await named(r.section, String(t.dropFirst())) }; Store.shared.route = r }
                try? await Task.sleep(for: .seconds(wait))
                guard let v = w.contentView, let rep = v.bitmapImageRepForCachingDisplay(in: v.bounds) else { continue }
                v.cacheDisplay(in: v.bounds, to: rep)
                let name = p.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-").prefix(60)
                try? rep.representation(using: .png, properties: [:])?.write(to: URL(filePath: folder).appending(path: "\(name).png"))
                print("ok \(name) \(Int(v.bounds.width))x\(Int(v.bounds.height))")
                if CommandLine.arguments.contains("--tree") { for s in await Eyes.look() { print(s.line) } }
            }
            NSApp.terminate(nil)
        }
    }
}
