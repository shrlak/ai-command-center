// Files and pictures on a message: how you add them, and how they look in a chat.
import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct Added: Identifiable, Equatable { let id = UUID(); let name: String; var path: String?, image = false, error: String? }

/// What stands in the message box before you send it. key: under which name a draft survives.
@Observable final class Tray {
    private(set) var files: [Added] = []
    private let key: String
    @ObservationIgnored private static var open: [String: Tray] = [:]
    /// One box for each chat, also while you're on another page: what's still being added goes on there.
    static func of(_ draft: String) -> Tray { if let t = open[draft] { return t }; let t = Tray(draft); open[draft] = t; return t }
    private init(_ draft: String) { key = "files-\(draft)"; files = (UserDefaults.standard.string(forKey: key).flatMap { JSON(data: Data($0.utf8)) }?.list ?? []).compactMap { f in f.path.string.map { Added(name: f.name.str, path: $0, image: f.image.isTrue) } } }
    var busy: Bool { files.contains { $0.path == nil && $0.error == nil } }
    func add(_ urls: [URL]) {
        let room = max(0, 20 - files.count); if urls.count > room { Store.shared.toast("A message takes up to 20 files.") }
        for u in urls.prefix(room) {
            var f = Added(name: u.lastPathComponent), folder: ObjCBool = false
            FileManager.default.fileExists(atPath: u.path, isDirectory: &folder)
            if folder.boolValue { f.error = "Folders can’t be attached" } else if ((try? u.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0) > 100 << 20 { f.error = "Larger than 100 MB" }
            files.append(f); if f.error != nil { continue }
            Task {
                do { let r = try await API.upload("attach", file: u, name: f.name); patch(f.id) { $0.path = r.path.string; $0.image = r.image.isTrue } }
                catch { patch(f.id) { $0.error = error.localizedDescription } }
                keep()
            }
        }
    }
    private func patch(_ id: UUID, _ f: (inout Added) -> Void) { if let i = files.firstIndex(where: { $0.id == id }) { f(&files[i]) } }
    func remove(_ f: Added) { files.removeAll { $0.id == f.id }; keep(); if let p = f.path { Store.shared.call("attach/drop", ["path": p]) } }
    /// Takes them out of the box, for a message on its way. back: it wasn't sent.
    func take() -> [Added] { let l = files.filter { $0.path != nil }; files = []; keep(); return l }
    func back(_ l: [Added]) { files = l + files; keep() }
    private func keep() {
        let l = files.compactMap { f in f.path.map { ["name": f.name, "path": $0, "image": f.image] as [String: Any] } }
        if l.isEmpty { UserDefaults.standard.removeObject(forKey: key) } else if let d = try? JSONSerialization.data(withJSONObject: l) { UserDefaults.standard.set(String(decoding: d, as: UTF8.self), forKey: key) }
    }
    /// What was copied, if it's files or a picture.
    static func pasted() -> [URL]? {
        let b = NSPasteboard.general
        if let u = b.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !u.isEmpty { return u }
        // Cells of a table stay text. A picture from a browser often has its address next to it.
        let said = (b.string(forType: .string) ?? "").trimmingCharacters(in: .whitespacesAndNewlines), address = said.wholeMatch(of: /(?:https?|file|data|blob):\S+/) != nil && b.availableType(from: [.png, .tiff]) != nil
        guard said.isEmpty || address, let i = NSImage(pasteboard: b), let t = i.tiffRepresentation, let p = NSBitmapImageRep(data: t)?.representation(using: .png, properties: [:]) else { return nil }
        let to = FileManager.default.temporaryDirectory.appending(path: "Picture.png"); return (try? p.write(to: to)) != nil ? [to] : nil
    }
    static func choose() -> [URL] { let p = NSOpenPanel(); p.allowsMultipleSelection = true; p.canChooseDirectories = false; p.prompt = "Add"; return p.runModal() == .OK ? p.urls : [] }
}
struct TrayView: View {
    let tray: Tray
    var body: some View {
        if !tray.files.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) { HStack(spacing: 8) { ForEach(tray.files) { f in
                HStack(spacing: 8) {
                    if f.image, let p = f.path, let i = NSImage(contentsOfFile: p) { Image(nsImage: i).resizable().scaledToFill().frame(width: 34, height: 34).clipShape(RoundedRectangle(cornerRadius: 8)) } else { Image(systemName: f.error == nil ? "doc" : "exclamationmark.triangle").foregroundStyle(f.error == nil ? Look.ink2 : Look.red).frame(width: 26) }
                    VStack(alignment: .leading, spacing: 1) { Text(f.name).fontWeight(.medium).lineLimit(1).truncationMode(.middle); if let e = f.error { Text(e).font(.system(size: 11)).foregroundStyle(Look.red) } else if f.path == nil { Text("Adding").font(.system(size: 11)).quiet() } }.frame(maxWidth: 170, alignment: .leading)
                    Button { tray.remove(f) } label: { Image(systemName: "xmark") }.buttonStyle(Round(size: 20)).accessibilityLabel("Remove \(f.name)")
                }.padding(6).padding(.leading, 2).background(Look.fill, in: RoundedRectangle(cornerRadius: 13, style: .continuous))
            } } }.frame(height: 48)
        }
    }
}

enum Attached {
    private static let head = "\n\nAttached files:\n"
    /// A message ends with the paths of its files, because that's what the AIs read. Here they're pictures and names.
    static func apart(_ text: String) -> (text: String, files: [String]) {
        guard let r = text.range(of: head, options: .backwards) else { return (text, []) }
        let rows = text[r.upperBound...].trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n").map { $0.wholeMatch(of: /- (.+?[\\\/]attachments[\\\/][0-9a-f]{8}[\\\/].+?)(?: \(only its text: .+\))?/).map { String($0.1) } }
        return rows.isEmpty || rows.contains(nil) ? (text, []) : (String(text[..<r.lowerBound]), rows.compactMap(\.self))
    }
    static func isPicture(_ p: String) -> Bool { ["png", "jpg", "jpeg", "gif", "webp"].contains((p as NSString).pathExtension.lowercased()) }
}
/// Under your message.
struct AttachedView: View {
    let files: [String]
    var body: some View {
        VStack(alignment: .trailing, spacing: 6) { ForEach(files, id: \.self) { p in
            let name = (p as NSString).lastPathComponent
            if Attached.isPicture(p), let i = NSImage(contentsOfFile: p) {
                Button { Store.shared.picture = Picture(id: p) } label: { Photo(path: p, image: i, most: CGSize(width: 280, height: 220)).frame(minWidth: 120, minHeight: 90).background(Look.fill).clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous)) }.buttonStyle(.plain).accessibilityLabel("Open \(name)")
            } else { Label(name, systemImage: "doc").lineLimit(1).truncationMode(.middle).padding(.horizontal, 13).padding(.vertical, 9).background(Look.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous)).frame(maxWidth: 280, alignment: .trailing).help(name) }
        } }
    }
}
/// A picture from a file, as big as it is or as there's room for. A GIF moves.
private struct Photo: View {
    let path: String, image: NSImage, most: CGSize
    var body: some View {
        let s = CGSize(width: max(1, image.size.width), height: max(1, image.size.height))
        Group {
            if (path as NSString).pathExtension.lowercased() == "gif" { Moving(path: path, image: image).aspectRatio(s, contentMode: .fit) } else { Image(nsImage: image).resizable().scaledToFit() }
        }.frame(maxWidth: min(s.width, most.width), maxHeight: min(s.height, most.height))
    }
}
private struct Moving: NSViewRepresentable {
    let path: String, image: NSImage
    final class Screen: NSImageView { var path = ""; override func hitTest(_ p: NSPoint) -> NSView? { nil } }
    func makeNSView(context: Context) -> Screen { let v = Screen(); v.imageScaling = .scaleProportionallyUpOrDown; v.animates = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion; return v }
    /// Only for another file. Otherwise it would start over with everything that changes around it.
    func updateNSView(_ v: Screen, context: Context) { if v.path != path { v.path = path; v.image = image } }
    func sizeThatFits(_ p: ProposedViewSize, nsView: Screen, context: Context) -> CGSize? { let s = p.replacingUnspecifiedDimensions(by: image.size); return s.width.isFinite && s.height.isFinite ? s : image.size }
}
struct PictureView: View {
    let path: String
    @Environment(\.dismiss) private var close
    var body: some View {
        VStack(spacing: 14) {
            HStack { Text((path as NSString).lastPathComponent).font(.system(size: 15, weight: .semibold)).lineLimit(1).accessibilityAddTraits(.isHeader); Spacer(); Button { close() } label: { Image(systemName: "xmark") }.buttonStyle(.round).keyboardShortcut(.cancelAction).accessibilityLabel("Close") }
            if let i = NSImage(contentsOfFile: path) { Photo(path: path, image: i, most: CGSize(width: 960, height: 680)).clipShape(RoundedRectangle(cornerRadius: 10)) } else { Empty(icon: "photo", title: "This picture isn’t there any more") }
        }.padding(20).frame(minWidth: 420, minHeight: 300)
    }
}
