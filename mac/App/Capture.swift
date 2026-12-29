// Asking about what you see: a part of the screen as a picture, and words you selected in any other app. Both go to the window for a quick question.
import AppKit
import SwiftUI

/// The pages of System Settings where macOS keeps what an app may do.
enum MacSettings: String {
    case calendars = "com.apple.preference.security?Privacy_Calendars", screen = "com.apple.preference.security?Privacy_ScreenCapture", intelligence = "com.apple.Siri-Settings.extension"
    func open() { guard !Drive.on, Snapshot.folder == nil, let u = URL(string: "x-apple.systempreferences:\(rawValue)") else { return }; NSWorkspace.shared.open(u) }
}
/// Files for the message box with the draft that's named as the object.
extension Notification.Name { static let attach = Notification.Name("attach") }

@Observable final class Capture {
    static let shared = Capture()
    static let most = 20_000
    /// The passage you selected in another app. It goes above your question.
    private(set) var quote: String?
    /// It was longer than what goes along.
    private(set) var cut = false
    /// macOS doesn't let the app see the screen.
    private(set) var refused = false
    /// macOS has asked you about it in this version. From then on only System Settings can change it. After an update it asks once more, because the app has no paid certificate.
    private(set) var asked = UserDefaults.standard.string(forKey: "askedScreen") == Capture.version
    private static let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
    @ObservationIgnored private var busy = false
    @ObservationIgnored private let service = Service()
    @ObservationIgnored private let test = Drive.on || Snapshot.folder != nil

    /// Puts “Ask AI Command Center” into the Services menu of every app. macOS looks for new ones only now and then, so it's told once after an update.
    func start() {
        guard !test, !Engine.demo else { return }
        NSApp.servicesProvider = service
        let about = Bundle.main.infoDictionary ?? [:], now = "\(about["CFBundleShortVersionString"] ?? "") \(about["CFBundleVersion"] ?? "")"
        if UserDefaults.standard.string(forKey: "services") != now { NSUpdateDynamicServices(); UserDefaults.standard.set(now, forKey: "services") }
    }

    // ---- A part of the screen ----
    /// The small window steps aside, and macOS lets you pick an area or a window. The picture is attached like a file you chose. Escape there changes nothing.
    func picture() {
        guard !busy else { return }
        if test || !CGPreflightScreenCaptureAccess() { refused = true; return }
        refused = false; busy = true; Quick.shared.close()
        Task {
            let f = FileManager.default, folder = f.temporaryDirectory.appending(path: "screen-\(UUID().uuidString)"), file = folder.appending(path: "Part of the screen.png")
            try? f.createDirectory(at: folder, withIntermediateDirectories: true)
            // The window has to be gone from the screen first.
            try? await Task.sleep(for: .milliseconds(150))
            let r = await Detached.tool("/usr/sbin/screencapture", ["-i", "-x", file.path])
            busy = false; refused = r.said.contains("could not create image"); Quick.shared.show()
            guard f.fileExists(atPath: file.path) else { try? f.removeItem(at: folder); return }
            try? await Task.sleep(for: .milliseconds(80))
            NotificationCenter.default.post(name: .attach, object: "quick", userInfo: ["files": [file]])
            // By then the engine has its own copy.
            try? await Task.sleep(for: .seconds(120)); try? f.removeItem(at: folder)
        }
    }
    /// The first time macOS asks in a window of its own, which also puts the app on its list.
    func allow() {
        guard !test else { return }
        if asked { MacSettings.screen.open() } else { asked = true; UserDefaults.standard.set(Capture.version, forKey: "askedScreen"); _ = CGRequestScreenCaptureAccess() }
    }
    func never() { refused = false }

    // ---- Words from another app ----
    fileprivate func take(_ text: String) {
        cut = text.count > Capture.most; quote = String(text.prefix(Capture.most)).replacingOccurrences(of: "\r\n", with: "\n")
        Task {
            // The other app has to have its menu closed, or it takes the keys back. If this app was only just started, the engine needs a moment.
            try? await Task.sleep(for: .milliseconds(150))
            for _ in 0..<150 where !Store.shared.ready { try? await Task.sleep(for: .milliseconds(200)) }
            Quick.shared.show()
        }
    }
    func drop() { quote = nil; cut = false }
    /// Your question with the passage above it, marked the way quotes usually are.
    func with(_ text: String) -> String {
        guard let quote else { return text }
        let lines: [String] = quote.components(separatedBy: .newlines).map { $0.isEmpty ? ">" : "> \($0)" }
        return "\(lines.joined(separator: "\n"))\n\n\(text)"
    }
    /// Only the question.
    static func bare(_ text: String) -> String { text.replacing(/^(?:>.*\n+)+(?=[^>\s])/, with: "") }
}

/// macOS calls this when you pick “Ask AI Command Center” in another app. The name of the function stands in Info.plist.
private final class Service: NSObject {
    @objc func ask(_ board: NSPasteboard, userData: String?, error: AutoreleasingUnsafeMutablePointer<NSString>) {
        let text = (board.string(forType: .string) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { error.pointee = "There’s no text in what you selected." } else { Capture.shared.take(text) }
    }
}

struct CaptureButton: View { var body: some View { Button { Capture.shared.picture() } label: { Image(systemName: "camera.viewfinder") }.buttonStyle(.round).help("Add part of the screen").accessibilityLabel("Add part of the screen") } }

/// Above the box of the quick question: the passage it's about, and what stands in the way of a picture.
struct CaptureNotes: View {
    private var c: Capture { .shared }
    var body: some View {
        if let q = c.quote {
            HStack(alignment: .top, spacing: 10) {
                RoundedRectangle(cornerRadius: 1.5).fill(Look.fill2).frame(width: 3)
                VStack(alignment: .leading, spacing: 2) {
                    Text(String(q.prefix(600))).font(.system(size: 13)).quiet().lineLimit(3)
                    if c.cut { Text("Only its first 20,000 characters go along.").font(.system(size: 12)).foregroundStyle(Look.amber) }
                }.frame(maxWidth: .infinity, alignment: .leading)
                Button { c.drop() } label: { Image(systemName: "xmark") }.buttonStyle(Round(size: 22)).help("Remove the quote").accessibilityLabel("Remove the quote")
            }.fixedSize(horizontal: false, vertical: true).padding(.horizontal, 8).padding(.top, 6).accessibilityElement(children: .contain).accessibilityLabel("Quote")
        }
        if c.refused {
            HStack(spacing: 10) {
                Text("macOS doesn’t let this app see your screen yet. Allow it, then open the app again.").fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
                Button(c.asked ? "Open System Settings" : "Allow") { c.allow() }.buttonStyle(.smallPill)
                Button { c.never() } label: { Image(systemName: "xmark") }.buttonStyle(Round(size: 22)).help("Not now").accessibilityLabel("Not now")
            }.font(.system(size: 12.5)).padding(.horizontal, 8).padding(.top, 6)
        }
    }
}
