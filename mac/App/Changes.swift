// What an AI changed in a chat: its files, and in each of them the lines that came and went. The engine reads it from the chat's own record.
import AppKit
import SwiftUI

enum Changes {
    /// count: only how much there is, for the button.
    static func path(_ id: String, count: Bool = false) -> String { API.path("changes", ["id": id, "count": count ? "1" : nil]) }
    /// "12 lines added, 3 removed"
    static func words(plus: Int, minus: Int) -> String {
        let added = plus > 0 ? "\(Words.plural(plus, "line")) added" : "", removed = minus > 0 ? (plus > 0 ? "\(minus) removed" : "\(Words.plural(minus, "line")) removed") : ""
        return [added, removed].filter { !$0.isEmpty }.joined(separator: ", ")
    }
    static func kind(_ f: JSON) -> String { f.kind.str == "added" ? "New" : f.kind.str == "deleted" ? "Deleted" : "" }
}

/// Stands in the head of a chat as soon as a file was changed in it.
struct ChangesButton: View {
    let id: String, ai: String, files: Int
    @State private var open = false
    var body: some View {
        let says = "See what changed, \(Words.plural(files, "file"))"
        Button { open = true } label: { Image(systemName: "plus.forwardslash.minus") }.buttonStyle(.round).help(says).accessibilityLabel(says).sheet(isPresented: $open) { ChangesSheet(id: id, ai: ai) }
    }
}

/// The files on the left, or above in a narrow window, and the lines of the one you picked. While the AI works, what's new shows up by itself.
private struct ChangesSheet: View {
    let id: String, ai: String
    @Environment(\.dismiss) private var dismiss
    @Environment(\.room) private var room
    @State private var feed = Feed("chats")
    @State private var picked: String?
    @FocusState private var on: Bool
    private var files: [JSON] { feed.data?.files.list ?? [] }
    private var width: CGFloat { min(860, max(540, room - 48)) }
    private var height: CGFloat { min(660, max(420, (Main.shared?.window?.frame.height ?? 760) - 110)) }

    var body: some View {
        VStack(spacing: 0) {
            head; Divider()
            if let d = feed.data { if files.isEmpty { nothing(d) } else { full(d) } }
            else if let e = feed.error { Empty(icon: "exclamationmark.triangle", title: "The changes can’t be shown", text: e) { Button("Try again") { Task { await feed.load() } }.buttonStyle(.pill) } }
            else { Waiting(rows: 6).padding(22).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading) }
        }
        .frame(width: width, height: height).font(.system(size: 13.5)).foregroundStyle(Look.ink).tint(Look.blue).background(Look.pane)
        .focusable().focused($on).focusEffectDisabled().onKeyPress(keys: [.upArrow, .downArrow, .home, .end]) { k in step(k.key) }
        .background { if files.count > 1 { arrows } }
        .onAppear { on = true }.task { await feed.follow(Changes.path(id)) }
    }
    private var head: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) { Text("What changed").font(.system(size: 20, weight: .semibold)).accessibilityAddTraits(.isHeader); if !files.isEmpty { Text(total).font(.system(size: 12.5)).monospacedDigit().quiet() } }
            Spacer()
            Button { dismiss() } label: { Image(systemName: "xmark") }.buttonStyle(Round(size: 28)).keyboardShortcut(.cancelAction).accessibilityLabel("Close")
        }.padding(.leading, 22).padding(.trailing, 14).padding(.top, 16).padding(.bottom, 12)
    }
    private var total: String {
        let more = feed.data?.more.int ?? 0, plus: Int = files.reduce(0) { $0 + $1.plus.int }, minus: Int = files.reduce(0) { $0 + $1.minus.int }, count = Words.plural(files.count + more, "file"), lines = Changes.words(plus: plus, minus: minus)
        return more > 0 || lines.isEmpty ? count : "\(count), \(lines)"
    }
    private func nothing(_ d: JSON) -> some View { Empty(icon: "plus.forwardslash.minus", title: "No changes to show", text: d.note.string ?? "\(Words.name(ai)) hasn’t changed any files in this chat.") }

    @ViewBuilder private func full(_ d: JSON) -> some View {
        let file: JSON = files.first { $0.id == picked } ?? files[0]
        if files.count == 1 { FileLines(f: file) }
        else if width >= 700 { HStack(spacing: 0) { list(file.id).frame(width: 256); Divider(); FileLines(f: file) } }
        else { VStack(spacing: 0) { list(file.id).frame(height: min(150, CGFloat(files.count) * 44 + 12)); Divider(); FileLines(f: file) } }
        let left = foot(d)
        if !left.isEmpty { Divider(); Text(left).font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 22).padding(.vertical, 10) }
    }
    private func foot(_ d: JSON) -> String {
        let more = d.more.int, older = more > 0 ? "\(Words.plural(more, "more file")), changed longer ago, \(more == 1 ? "isn’t" : "aren’t") listed." : ""
        return [older, d.note.str].filter { !$0.isEmpty }.joined(separator: " ")
    }

    // ---- The files ----
    private func list(_ now: String) -> some View {
        ScrollViewReader { reader in
            ScrollView { LazyVStack(spacing: 2) { ForEach(files) { f in row(f, f.id == now).id(f.id) } }.padding(6) }
                .onChange(of: picked) { if let picked { reader.scrollTo(picked) } }.accessibilityElement(children: .contain).accessibilityLabel("Changed files")
        }
    }
    private func row(_ f: JSON, _ chosen: Bool) -> some View {
        let kind = Changes.kind(f), under = [kind, f.folder.str].filter { !$0.isEmpty }.joined(separator: ", "), lines = Changes.words(plus: f.plus.int, minus: f.minus.int)
        return Button { picked = f.id; on = true } label: {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 1) { Text(f.name.str).fontWeight(.medium).lineLimit(1).truncationMode(.middle); if !under.isEmpty { Text(under).font(.system(size: 12)).quiet().lineLimit(1).truncationMode(.middle) } }
                Spacer(minLength: 4)
                HStack(spacing: 5) { if f.plus.int > 0 { Text("+\(f.plus.int)").foregroundStyle(Look.green) }; if f.minus.int > 0 { Text("−\(f.minus.int)").foregroundStyle(Look.red) } }.font(.system(size: 12, weight: .medium)).monospacedDigit().fixedSize()
            }.padding(.horizontal, 10).padding(.vertical, 6).frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
        }
        .buttonStyle(RowStyle(chosen: chosen, radius: 12)).help(f.path.str).accessibilityLabel([f.name.str, under, lines].filter { !$0.isEmpty }.joined(separator: ", ")).accessibilityAddTraits(chosen ? .isSelected : [])
    }
    /// The arrow keys go through the files, also after a click into the lines.
    private var arrows: some View {
        ZStack { Button("") { step(.upArrow) }.keyboardShortcut(.upArrow, modifiers: []); Button("") { step(.downArrow) }.keyboardShortcut(.downArrow, modifiers: []) }.opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
    }
    @discardableResult private func step(_ k: KeyEquivalent) -> KeyPress.Result {
        guard files.count > 1 else { return .ignored }
        let i = files.firstIndex { $0.id == picked } ?? 0, n = k == .home ? 0 : k == .end ? files.count - 1 : min(files.count - 1, max(0, i + (k == .downArrow ? 1 : -1)))
        picked = files[n].id; return .handled
    }
}

/// One file: what happened to it, and its lines.
private struct FileLines: View {
    let f: JSON
    var body: some View {
        let rows = CodeLine.all(f), most = rows.compactMap(\.number).max(), gutter: CGFloat = most.map { CGFloat(String($0).count) * 7.5 + 16 } ?? 0
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) { Text(f.name.str).font(.system(size: 14.5, weight: .semibold)).lineLimit(1).truncationMode(.middle).accessibilityAddTraits(.isHeader); Text(about).font(.system(size: 12.5)).monospacedDigit().quiet().fixedSize(horizontal: false, vertical: true) }
                Spacer(minLength: 8); FileWays(f: f).id(f.id)
            }.padding(.horizontal, 16).padding(.vertical, 10)
            Divider()
            ScrollView { LazyVStack(alignment: .leading, spacing: 0) { ForEach(rows) { CodeRow(line: $0, gutter: gutter) } }.padding(.vertical, 8) }.id(f.id)
        }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }
    private var about: String {
        let times = f.times.int, when = f.last.date.map { Words.since($0) }, kind = Changes.kind(f), was = f.was.has ? "was \(f.was.str)" : ""
        let often = times > 1 ? "changed \(times) times" + (when.map { ", last \($0)" } ?? "") : when ?? ""
        return [kind == "New" ? "New file" : kind, was, Changes.words(plus: f.plus.int, minus: f.minus.int), often].filter { !$0.isEmpty }.joined(separator: ", ")
    }
}
private struct FileWays: View {
    let f: JSON
    @State private var copied = false
    @State private var gone = false
    var body: some View {
        if gone { Text("It isn’t there any more.").font(.system(size: 12.5)).quiet().fixedSize() }
        else if f.inside.isTrue, f.there != JSON.bool(false) { Button("Show in Finder", action: show).buttonStyle(.smallPill).fixedSize() }
        Button(copied ? "Copied" : "Copy path") { Store.shared.copy(f.path.str); copied = true; Task { try? await Task.sleep(for: .seconds(1.6)); copied = false } }.buttonStyle(.smallPill).fixedSize().help(f.path.str)
    }
    private func show() {
        guard !Drive.on, Snapshot.folder == nil else { return }
        let file = URL(filePath: f.path.str)
        if FileManager.default.fileExists(atPath: file.path) { NSWorkspace.shared.activateFileViewerSelecting([file]) } else { gone = true }
    }
}

/// A line of code, or a word about what comes next or isn't shown.
private struct CodeLine: Identifiable {
    enum Kind { case same, added, removed, place, note }
    let id: Int, kind: Kind, text: String
    var number: Int?
    var cut = false

    static func all(_ f: JSON) -> [CodeLine] {
        var out: [CodeLine] = []
        func add(_ kind: Kind, _ text: String, _ number: Int? = nil, cut: Bool = false) { out.append(CodeLine(id: out.count, kind: kind, text: text, number: number, cut: cut)) }
        let parts = f.parts.list, before = f.before.int
        if before > 0 { add(.note, "\(Words.plural(before, "earlier change")) \(before == 1 ? "isn’t" : "aren’t") shown.") }
        for (n, p) in parts.enumerated() {
            var at: Int? = p.from.double.map { Int($0) }
            let place: String = [at.map { "Line \($0)" } ?? "", p.near.str].filter { !$0.isEmpty }.joined(separator: ", ")
            if n > 0 || !(place.isEmpty || f.kind.str == "added") { add(.place, place.isEmpty ? "Another place" : place) }
            for l in p.lines.list {
                let gone = l.t.str == "-"
                add(gone ? .removed : l.t.str == "+" ? .added : .same, l.text.str.replacingOccurrences(of: "\t", with: "    "), gone ? nil : at, cut: l.cut.isTrue)
                if !gone, let here = at { at = here + 1 }
            }
            let cut = p.cut.int
            if cut > 0 { add(.note, "\(cut.formatted()) more \(cut == 1 ? "line isn’t" : "lines aren’t") shown.") }
        }
        if parts.isEmpty, before == 0 { add(.note, f.kind.str == "deleted" ? "This file was deleted." : "The record of this chat doesn’t say which lines.") }
        return out
    }
    var spoken: String { let place = number.map { "line \($0)" } ?? ""; switch kind { case .added: return "Added, \(place.isEmpty ? "" : place + ": ")\(text)"; case .removed: return "Removed, \(text)"; case .same: return place.isEmpty ? text : "\(place.capitalized): \(text)"; default: return text } }
}
private struct CodeRow: View {
    let line: CodeLine, gutter: CGFloat
    var body: some View {
        switch line.kind {
        case .place: Text(line.text).font(.system(size: 12, weight: .medium)).monospacedDigit().quiet().lineLimit(1).truncationMode(.tail).padding(.horizontal, 16).padding(.top, line.id == 0 ? 4 : 16).padding(.bottom, 6)
        case .note: Text(line.text).font(.system(size: 12.5)).monospacedDigit().quiet().padding(.horizontal, 16).padding(.vertical, 8)
        default: code
        }
    }
    private var code: some View {
        let sign = line.kind == .added ? "+" : line.kind == .removed ? "−" : " ", color: Color = line.kind == .added ? Look.green : line.kind == .removed ? Look.red : .clear
        return HStack(alignment: .firstTextBaseline, spacing: 0) {
            if gutter > 0 { Text(line.number.map { String($0) } ?? "").foregroundStyle(Look.ink2).frame(width: gutter, alignment: .trailing) }
            Text(sign).fontWeight(.semibold).foregroundStyle(color).frame(width: 26)
            VStack(alignment: .leading, spacing: 1) {
                Text(line.text.isEmpty ? " " : line.text).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                if line.cut { Text("The rest of this line isn’t shown.").font(.system(size: 11.5)).quiet() }
            }.frame(maxWidth: .infinity, alignment: .leading)
        }
        .font(.system(size: 12, design: .monospaced)).padding(.trailing, 14).padding(.vertical, 1.5).background(color.opacity(0.13))
        .accessibilityElement(children: .ignore).accessibilityLabel(line.cut ? "\(line.spoken) The rest of this line isn’t shown." : line.spoken)
    }
}
