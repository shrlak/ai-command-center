// Everything in one file, and bringing it back. Sign-ins and tokens never go into it.
import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct BackupPane: View {
    @Environment(Store.self) private var store
    @Kept("backupFiles") private var files = true
    @State private var busy = false
    @State private var reading = false
    @State private var found: Found?
    @State private var state = Feed("backup", "settings")
    private struct Found: Identifiable { let id = UUID(), d: JSON }
    private static let every: [(id: String, name: String)] = [(id: "0", name: "Never"), (id: "1", name: "Every day"), (id: "7", name: "Every week")]
    var body: some View {
        let b = store.settings.backup, folder = b.folder.str, now = state.data ?? .null
        VStack(alignment: .leading, spacing: 24) {
            Inset("Save everything", foot: "Your chats, groups, projects, classes, labels, stars, cards, saved tasks and settings. Sign-ins and tokens aren’t in it, so you sign in again on another Mac.") {
                Setting("With the files you attached", "Up to 500 MB") { Switch("With the files you attached", files) { files = $0 } }
                Setting("One file, to keep wherever you like") { Button(busy ? "Saving" : "Back up now…") { Task { await make() } }.buttonStyle(.pill).disabled(busy) }
            }
            Inset("By itself") {
                Setting("Folder", folder.isEmpty ? "Choose a folder, for example one that syncs with a cloud" : folder) { Button(folder.isEmpty ? "Choose…" : "Change…") { choose(b) }.buttonStyle(.pill) }
                Setting("How often", now.error.has ? now.error.str : now.last["at"].date.map { "Last saved \(Words.ago($0)). The newest five are kept" } ?? "The newest five are kept") { Pop("How often", "\(b.every.int)", BackupPane.every) { v in if folder.isEmpty, v != "0" { choose(b, Int(v) ?? 7) } else { store.set(["backup": ["folder": folder, "every": Int(v) ?? 0]]) } } }
            }
            Inset("Bring it back", foot: "What’s here stays. Only what’s missing comes in, and tasks that start by themselves come in paused.") { Setting("From a backup file") { Button(reading ? "Reading" : "Choose a backup…") { Task { await read() } }.buttonStyle(.pill).disabled(reading) } }
        }.task { await state.follow("backup") }.sheet(item: $found) { RestoreView(d: $0.d) }
    }
    private func make() async {
        busy = true; defer { busy = false }
        await store.attempt {
            let r = try await API.call("backup/make", ["files": files]), from = URL(filePath: r.path.str), p = NSSavePanel()
            defer { try? FileManager.default.removeItem(at: from) }
            p.nameFieldStringValue = r.name.str; p.canCreateDirectories = true; p.isExtensionHidden = false
            guard p.runModal() == .OK, let to = p.url else { return }
            if FileManager.default.fileExists(atPath: to.path(percentEncoded: false)) { _ = try FileManager.default.replaceItemAt(to, withItemAt: from) } else { try FileManager.default.moveItem(at: from, to: to) }
            let left = r.counts.left.files.int; store.toast("Backup saved, \(FileKind.size(r.size.double ?? 0))." + (left > 0 ? " \(Words.plural(left, "large file")) didn’t fit." : ""), action: "Show") { NSWorkspace.shared.activateFileViewerSelecting([to]) }
        }
    }
    private func choose(_ b: JSON, _ every: Int? = nil) {
        let p = NSOpenPanel(); p.canChooseDirectories = true; p.canChooseFiles = false; p.canCreateDirectories = true; p.prompt = "Choose"
        if p.runModal() == .OK, let u = p.url { store.set(["backup": ["folder": u.path(percentEncoded: false), "every": every ?? (b.every.int > 0 ? b.every.int : 7)]]) }
    }
    private func read() async {
        let p = NSOpenPanel(); p.allowedContentTypes = [UTType(filenameExtension: "accbackup") ?? .data]; p.prompt = "Read"
        guard p.runModal() == .OK, let u = p.url else { return }
        reading = true; defer { reading = false }
        await store.attempt { found = Found(d: try await API.upload("backup/read", file: u, name: u.lastPathComponent)) }
    }
}
/// What's in a backup, before anything comes in.
private struct RestoreView: View {
    let d: JSON
    @Environment(\.dismiss) private var dismiss
    @State private var busy = false
    @State private var error: String?
    private static let names: [(String, String, String)] = [("chats", "chat", "chats"), ("groups", "group", "groups"), ("projects", "project", "projects"), ("courses", "class or lab", "classes and labs"), ("saved", "saved task", "saved tasks"), ("scheduled", "scheduled task", "scheduled tasks"), ("reminders", "reminder", "reminders"), ("stars", "starred answer", "starred answers"), ("cards", "flashcard", "flashcards"), ("snippets", "snippet", "snippets"), ("labels", "label", "labels"), ("files", "file", "files")]
    static func said(_ c: JSON) -> String { Words.list(names.compactMap { n in let v = c[n.0].int; return v > 0 ? Words.plural(v, n.1, n.2) : nil }) }
    var body: some View {
        let words = RestoreView.said(d.counts)
        Paper(title: "Bring back this backup?") {
            Text("Saved \(d["date"].date.map { Words.stamp($0) } ?? "earlier"). \(words.isEmpty ? "There’s nothing in it." : "It has \(words).")").fixedSize(horizontal: false, vertical: true)
            Text("What’s here stays as it is. Only what’s missing comes in.").quiet().fixedSize(horizontal: false, vertical: true)
            if d.newer.isTrue { ErrorText("This backup is from a newer version, \(d.version.str). Update AI Command Center first.") }
            if let error { ErrorText(error) }
        } foot: { Buttons(action: busy ? "Bringing it back" : "Bring it back", busy: busy || words.isEmpty || d.newer.isTrue) { await go() } }
    }
    private func go() async {
        busy = true; error = nil
        do { let r = try await API.call("backup/restore", ["token": d.token.str]), w = RestoreView.said(r), lost = r.missing.list.count; Bus.shared.refresh(); dismiss(); Store.shared.toast(w.isEmpty ? "Everything in it was here already." : "Back again: \(w)." + (lost > 0 ? " \(Words.plural(lost, "folder")) \(lost == 1 ? "isn’t" : "aren’t") on this Mac." : "")) } catch { self.error = error.localizedDescription; busy = false }
    }
}
