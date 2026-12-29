// For checking the app: "--snapshot <folder> --pages home,chats --size 1280x820 --dark" draws its own window into pictures, without showing it.
import AppKit
import SwiftUI

enum Snapshot {
    private static func value(_ name: String) -> String? { let a = CommandLine.arguments; return a.firstIndex(of: name).flatMap { a.indices.contains($0 + 1) ? a[$0 + 1] : nil } }
    static let folder = value("--snapshot")
    static func start() {
        guard let folder else { return }
        let size = (value("--size") ?? "1280x820").split(separator: "x").compactMap { Double($0) }, pages = (value("--pages") ?? "home").split(separator: ",").map(String.init), wait = Double(value("--wait") ?? "2.5") ?? 2.5
        Task {
            let w = Main.window(); w.setFrameAutosaveName(""); w.setContentSize(NSSize(width: size[0], height: size[1])); w.setFrameOrigin(NSPoint(x: -20000, y: -20000)); w.appearance = NSAppearance(named: CommandLine.arguments.contains("--dark") ? .darkAqua : .aqua)
            w.orderBack(nil); Lights.place(w)
            for p in pages {
                if let r = Route("#/" + p) { Store.shared.route = r }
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
