// Every file your AIs made or changed and every one you gave them, with the chat it came from.
import AppKit
import QuickLookUI
import SwiftUI

enum FileKind {
    static let types: [(id: String, name: String)] = [("", "All files"), ("code", "Code"), ("doc", "Documents"), ("image", "Pictures"), ("data", "Data"), ("other", "Others")]
    static func size(_ n: Double) -> String { ByteCountFormatter.string(fromByteCount: Int64(n), countStyle: .file) }
    static func words(_ f: JSON) -> String { ["made": "Made", "changed": "Changed", "added": "Added by you"][f.kind.str] ?? "" }
}
/// One file. A click opens it, and dragging it takes the file along.
struct FileRow: View {
    let f: JSON; var gone = false
    @Environment(Store.self) private var store
    @State private var over = false
    private var url: URL { URL(filePath: f.path.str) }
    var body: some View {
        let to = f.room.has ? Route.group(f.room["id"].str) : f.chat.has ? Route.chat(f.chat["id"].str) : nil, from = f.room.has ? f.room.title.str : f.chat.title.str, who = f.kind.str == "added" ? "Added by you" : "\(FileKind.words(f)) by \(Words.name(f.provider.str))", there = !gone && f.there != .bool(false)
        HStack(spacing: 12) {
            Image(nsImage: NSWorkspace.shared.icon(for: .init(filenameExtension: url.pathExtension) ?? .data)).resizable().frame(width: 30, height: 30).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) { Text(f.name.str).fontWeight(.medium).lineLimit(1).truncationMode(.middle); Text([who, Words.folder(f.folder.str), there ? "" : "not there any more"].filter { !$0.isEmpty }.joined(separator: ", ")).font(.system(size: 12.5)).quiet().lineLimit(1) }
            Spacer(minLength: 6)
            if over { HStack(spacing: 4) {
                if let to { Button { store.go(to) } label: { Image(systemName: "bubble.left") }.buttonStyle(Round(size: 28)).help(from.isEmpty ? "Open the chat" : "Open “\(from)”").accessibilityLabel("Open the chat") }
                if there { Button { NSWorkspace.shared.activateFileViewerSelecting([url]) } label: { Image(systemName: "folder") }.buttonStyle(Round(size: 28)).help("Show in Finder").accessibilityLabel("Show in Finder") }
            } } else { Clock(at: f.at.date) }
        }
        .padding(.horizontal, 16).frame(minHeight: 48).opacity(there ? 1 : 0.55).contentShape(Rectangle()).onHover { over = $0 }
        .onTapGesture(count: 2) { if there { NSWorkspace.shared.open(url) } }.modifier(DragFile(url: there ? url : nil))
        .contextMenu {
            if there { Button("Open") { NSWorkspace.shared.open(url) }; Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([url]) }; Button("Copy path") { store.copy(f.path.str, "Path copied.") } }
            if let to { Button("Open the chat") { store.go(to) }; OpenApart(hash: to.hash) }
        }
        .accessibilityElement(children: .combine).accessibilityAddTraits(.isButton).accessibilityAction { if there { NSWorkspace.shared.open(url) } }
    }
}
private struct DragFile: ViewModifier { let url: URL?; func body(content: Content) -> some View { if let url { content.onDrag { NSItemProvider(contentsOf: url) ?? NSItemProvider() } } else { content } } }

struct LibraryPage: View {
    let narrow: Bool
    @Environment(Store.self) private var store
    @State private var feed = Feed("library")
    @State private var courses = Feed("courses")
    @State private var search = ""
    @State private var find = ""
    @State private var ai = ""
    @State private var type = ""
    @State private var course = ""
    @State private var limit = 100
    /// What stood here last. It stays until the next answer is there, so the list doesn’t jump to its top.
    @State private var kept: JSON?
    @State private var asked: Set<String> = []
    /// Files that were there once and aren't any more.
    @State private var gone: Set<String> = []
    private var path: String { func given(_ s: String) -> String? { s.isEmpty ? nil : s }; return API.path("library", ["search": given(find), "provider": given(ai), "type": given(type), "course": given(course), "limit": String(limit)]) }
    var body: some View {
        let d = feed.data ?? (feed.error == nil ? kept : nil), files = d?.files.list ?? [], total = d?.total.int ?? 0, filling = d?.filling ?? .null
        VStack(spacing: 0) {
            ThreadHead(back: narrow ? { store.go(Route(.projects)) } : nil, backName: "All projects") { HStack(spacing: 9) { Text("Files").font(.system(size: 15.5, weight: .semibold)).accessibilityAddTraits(.isHeader); if total > 0 { Text("\(total)").monospacedDigit().quiet() } } } tools: { SearchField(placeholder: "Search by name", text: $search).frame(maxWidth: 230) }
            Wrap(gap: 8) {
                Pop("Kind of file", type, FileKind.types, small: true) { type = $0; limit = 100 }
                Pop("Which AI", ai, [(id: "", name: "Every AI")] + store.ais.map { (id: $0, name: Words.name($0)) }, small: true) { ai = $0; limit = 100 }
                let c = courses.data?.list ?? []; if !c.isEmpty { Pop("Class or lab", course, [(id: "", name: "Every class and lab")] + c.map { (id: "\($0["id"].any)", name: $0.name.str) }, small: true) { course = $0; limit = 100 } }
            }.padding(.horizontal, 20).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
            if filling.has { HStack(spacing: 9) { ProgressView().controlSize(.mini); Text("Going through your chats: \(filling.done.int) of \(filling.of.int)").monospacedDigit() }.font(.system(size: 12.5)).quiet().padding(.bottom, 8) }
            if d == nil { Group { if let e = feed.error { Failed(error: e, retry: feed.load) } else { Waiting(rows: 6) } }.padding(20).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading) }
            else if files.isEmpty { Empty(icon: "doc.on.doc", title: find.isEmpty && ai.isEmpty && type.isEmpty && course.isEmpty ? "No files yet" : "Nothing found", text: find.isEmpty && ai.isEmpty && type.isEmpty && course.isEmpty ? "Files your AIs make or change show up here, and so do those you attach to a message." : "No file fits what you chose.") { EmptyView() } }
            else {
                ScrollView { LazyVStack(spacing: 0) {
                    ForEach(files, id: \.path.str) { f in FileRow(f: f, gone: gone.contains(f.path.str)); Divider().padding(.leading, 58) }
                    if total > files.count { if files.count < LibraryPage.most { Button("Show more (\(files.count) of \(total))", action: more).buttonStyle(.wordy).padding(.vertical, 14).onAppear(perform: more) } else { Text("These are the newest \(files.count). Search for the others.").quiet().padding(.vertical, 14) } }
                }.plate(20).padding(20).padding(.top, -10) }
            }
        }
        .task(id: path) { await feed.follow(path) }.onChange(of: feed.data) { if let n = feed.data { kept = n } }.task { await courses.follow("courses") }
        .task(id: search) { let w = search.trimmingCharacters(in: .whitespacesAndNewlines); if !w.isEmpty { try? await Task.sleep(for: .milliseconds(180)) }; if !Task.isCancelled { find = w; limit = 100 } }
        .task(id: files.map(\.path.str)) { await check(files) }
        .onChange(of: store.route.query["course"], initial: true) { if store.route.section == .projects, let c = store.route.query["course"] { course = c; store.route.query["course"] = nil } }
    }
    private static let most = 5000
    /// Only once the last answer is there. Otherwise it would count on while it still loads.
    private func more() { if let n = feed.data?.files.list.count, n >= limit { limit = min(LibraryPage.most, limit + 200) } }
    /// Asked only for the files on this page, because you're looking at them.
    private func check(_ files: [JSON]) async {
        let new = files.map(\.path.str).filter { !asked.contains($0) }
        for n in stride(from: 0, to: new.count, by: 500) {
            let some = Array(new[n..<min(n + 500, new.count)])
            guard let r = try? await API.call("library/check", ["paths": some]) else { return }
            asked.formUnion(some); gone.formUnion(r.files.list.filter { $0.there == .bool(false) }.map(\.path.str))
        }
    }
}
