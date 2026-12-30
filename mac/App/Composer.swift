// The message box: it grows with what you write, takes files, finishes names after “@” and skills after “/”, and keeps your draft.
import AppKit
import SwiftUI

struct Skill: Identifiable { let name: String, about: String; var ais: [String]; var id: String { name } }
enum Skills {
    /// What these AIs can do on “/name”, each skill once with everyone who has it.
    static func of(_ x: JSON?, _ ais: [String]) -> [Skill] {
        var all: [String: Skill] = [:]
        for ai in ais { for s in x?[ai].skills.list ?? [] { all[s.name.str.lowercased(), default: Skill(name: s.name.str, about: s.about.str, ais: [])].ais.append(ai) } }
        return all.values.sorted { $0.name.localizedCompare($1.name) == .orderedAscending }
    }
    /// Names that begin with what you typed come first, then those that contain it, then those that only say so.
    static func find(_ skills: [Skill], _ word: String) -> [Skill] {
        let w = word.lowercased()
        return skills.compactMap { s -> (Skill, Int)? in let n = s.name.lowercased(); let r = n.hasPrefix(w) ? 0 : n.split { ":._-".contains($0) }.contains { $0.hasPrefix(w) } ? 1 : n.contains(w) ? 2 : w.count > 2 && s.about.lowercased().contains(w) ? 3 : 9; return r < 9 ? (s, r) : nil }.sorted { $0.1 < $1.1 }.prefix(40).map(\.0)
    }
}

/// What you started to write and haven't sent, for each message box. The lists show it.
@Observable final class Drafts {
    static let shared = Drafts()
    /// Only which boxes have something: the lists needn't follow every letter.
    private var some: Set<String> = []
    @ObservationIgnored private var words: [String: String] = [:]
    private init() { for (k, v) in UserDefaults.standard.dictionaryRepresentation() { if k.hasPrefix("draft-"), let t = v as? String, !Drafts.bare(t).isEmpty { words[String(k.dropFirst(6))] = t } }; some = Set(words.keys) }
    private static func bare(_ t: String) -> String { t.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
    func text(_ box: String) -> String { UserDefaults.standard.string(forKey: "draft-\(box)") ?? "" }
    /// by: the message box you wrote it in. Another one for the same chat, in a window of its own, then shows the same.
    func keep(_ text: String, _ box: String, by: Box? = nil) {
        defer { NotificationCenter.default.post(name: .drafted, object: box, userInfo: by.map { ["by": ObjectIdentifier($0)] }) }
        UserDefaults.standard.set(text.isEmpty ? nil : text, forKey: "draft-\(box)")
        let has = text.contains { !$0.isWhitespace }; words[box] = has ? text : nil
        if some.contains(box) != has { if has { some.insert(box) } else { some.remove(box) } }
    }
    /// In one line, for a row of a list.
    func line(_ box: String) -> String? { some.contains(box) ? words[box].map { String(Drafts.bare($0).prefix(200)) } : nil }
}
extension Notification.Name { static let drafted = Notification.Name("drafted") }
struct DraftLine: View { let text: String; var body: some View { Text("Draft: ").fontWeight(.semibold).foregroundStyle(Look.blueText) + Text(verbatim: text) } }

struct Composer<Tools: View>: View {
    let placeholder: String, draft: String
    /// What VoiceOver calls the box, if that's more than what stands in it.
    var label = ""
    var ais: [String] = [], skills: [Skill] = [], files = true, running = false, stopLabel = "Stop the group", hold: String?, autofocus = false
    var onStop: () -> Void = {}
    let onSend: (String, [String]) async throws -> Void
    @ViewBuilder var tools: Tools
    @State private var text = ""
    @State private var height: CGFloat = 22
    @State private var tray: Tray?
    @State private var busy = false
    @State private var error: String?
    @Environment(\.area) private var area
    @State private var at: At?
    @State private var focus = 0
    @State private var loaded: String?
    @State private var taken: String?
    /// A snippet with blanks was put in, and Tab goes through them.
    @State private var filling = false
    private struct At { let sign: Character, word: String, range: NSRange; var pick = 0 }
    /// words: the text of a snippet. It takes the place of its name.
    private struct Match: Identifiable { let name: String, about: String, ais: [String]; var words: String?, key: JSON = .null; var id: String { (words == nil ? "" : "snippet ") + name } }
    @State private var box = Box()

    private var matches: [Match] {
        guard let at else { return [] }
        return at.sign == "/" ? snippets(at.word) + Skills.find(skills, at.word).map { Match(name: $0.name, about: $0.about, ais: $0.ais) } : ais.filter { Words.name($0).lowercased().hasPrefix(at.word.lowercased()) }.map { Match(name: Words.name($0), about: "answers alone", ais: [$0]) }
    }
    /// Your own words come before the skills.
    private func snippets(_ word: String) -> [Match] {
        let all = Shelf.shared.snippets.data?.list ?? []; guard !all.isEmpty else { return [] }
        let about = Dictionary(all.map { ($0.name.str, $0) }, uniquingKeysWith: { a, _ in a })
        return Skills.find(all.map { Skill(name: $0.name.str, about: String($0.text.str.prefix(200)).split(whereSeparator: \.isWhitespace).joined(separator: " "), ais: []) }, word).map { s in Match(name: s.name, about: s.about, ais: [], words: about[s.name]?.text.str, key: about[s.name]?["id"] ?? .null) }
    }
    var body: some View {
        let empty = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && (tray?.files.isEmpty ?? true), drop = files && area?.over == true
        VStack(alignment: .leading, spacing: 8) {
            if let error { Text(error).foregroundStyle(Look.red).padding(.horizontal, 12) }
            if !matches.isEmpty { menu }
            if let tray { TrayView(tray: tray) }
            HStack(alignment: .bottom, spacing: 6) {
                if files { Button { tray?.add(Tray.choose()); focus += 1 } label: { Image(systemName: "paperclip") }.buttonStyle(.round).help("Add files").accessibilityLabel("Add files") }
                TypeBox(text: $text, height: $height, placeholder: placeholder, label: label.isEmpty ? placeholder : label, focus: focus, box: box, onType: typed, onKey: key) { u in if files { tray?.add(u) } }
                    .frame(height: min(200, height)).padding(.vertical, 5).padding(.leading, files ? 0 : 8)
                tools
                if running && (hold != nil || empty) { Button(action: onStop) { Image(systemName: "stop.fill").font(.system(size: 12)) }.buttonStyle(SendStyle(on: true, stop: true)).help(stopLabel).accessibilityLabel(stopLabel) }
                else { Button { Task { await send() } } label: { Image(systemName: "arrow.up").font(.system(size: 14, weight: .bold)) }.buttonStyle(SendStyle(on: !empty)).accessibilityLabel("Send") }
            }
            .padding(6).frame(minHeight: 44).background { RoundedRectangle(cornerRadius: 22, style: .circular).fill(Look.face1).shadow(color: .black.opacity(0.1), radius: 10, y: 4) }.overlay { RoundedRectangle(cornerRadius: 22, style: .circular).strokeBorder(drop ? Look.blue : Look.line, lineWidth: drop ? 2 : 0.75) }
            .overlay { if drop { Text("Drop to attach").fontWeight(.semibold).foregroundStyle(Look.blueText).frame(maxWidth: .infinity, maxHeight: .infinity).background(Look.face1.opacity(0.94), in: RoundedRectangle(cornerRadius: 22, style: .circular)) } }
        }
        .modifier(InArea(draft: files ? draft : nil))
        .onAppear { load(); if autofocus { focus += 1 } }.onChange(of: draft) { load() }
        .onReceive(NotificationCenter.default.publisher(for: .attach)) { n in if files, n.object as? String == draft, let u = n.userInfo?["files"] as? [URL] { tray?.add(u); focus += 1 } }
        .onReceive(NotificationCenter.default.publisher(for: .write)) { n in if n.object as? String == draft { focus += 1 } }
        .onReceive(NotificationCenter.default.publisher(for: .drafted)) { n in
            guard n.object as? String == draft, n.userInfo?["by"] as? ObjectIdentifier != ObjectIdentifier(box), !busy else { return }
            let t = Drafts.shared.text(draft); if t != text { taken = t; text = t }
        }
        .onChange(of: text) { if text == taken { taken = nil } else { taken = nil; Drafts.shared.keep(text, draft, by: box) } }.onChange(of: hold == nil) { error = nil }
    }
    private func load() { guard loaded != draft else { return }; loaded = draft; text = Drafts.shared.text(draft); tray = Tray.of(draft); error = nil; at = nil }

    private var menu: some View {
        ScrollViewReader { s in ScrollView { VStack(spacing: 0) { ForEach(Array(matches.enumerated()), id: \.element.id) { i, m in
            Button { take(m) } label: { HStack(spacing: 10) { if m.words != nil { Image(systemName: "text.quote").font(.system(size: 13, weight: .medium)).foregroundStyle(Look.ink2).frame(width: 24, height: 24) } else { HStack(spacing: -7) { ForEach(m.ais, id: \.self) { Avatar(ai: $0, size: 24) } } }; VStack(alignment: .leading, spacing: 1) { Text(m.name).fontWeight(.semibold); if !m.about.isEmpty { Text(m.about).font(.system(size: 12)).quiet().lineLimit(1) } }; Spacer(minLength: 0) }.padding(.horizontal, 12).padding(.vertical, 7) }
                .buttonStyle(RowStyle(chosen: i == at?.pick, radius: 12)).id(i)
        } }.padding(6) }.onChange(of: at?.pick) { _, n in s.scrollTo(n) } }
            .frame(height: min(300, CGFloat(matches.count) * 46 + 12)).background { RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Look.face1).shadow(color: .black.opacity(0.2), radius: 18, y: 8) }.accessibilityLabel(at?.sign == "/" ? "Use a snippet or a skill" : "Ask only one AI")
    }
    /// After every letter: is there a word after “@” or “/” right before the cursor?
    private func typed(_ caret: Int) {
        error = nil
        let before = (text as NSString).substring(to: min(caret, (text as NSString).length))
        guard let m = before.firstMatch(of: /(?:^|\s)([@\/])([\w:.\-]*)$/), m.1 == "/" ? !skills.isEmpty || !(Shelf.shared.snippets.data?.list ?? []).isEmpty : ais.count > 1 else { at = nil; return }
        let n = (String(m.2) as NSString).length; at = At(sign: Character(String(m.1)), word: String(m.2), range: NSRange(location: caret - n - 1, length: n + 1))
    }
    private func take(_ m: Match) {
        guard let a = at else { return }; at = nil
        guard let words = m.words else { box.replace(a.range, with: "\(a.sign)\(m.name) "); focus += 1; return }
        // The first blank is marked right away, so you just write.
        box.replace(a.range, with: words); at = nil; focus += 1; Store.shared.call("snippets/used", ["id": m.key.any])
        if let r = Blanks.next(words, after: 0) { box.mark(NSRange(location: a.range.location + r.location, length: r.length)); filling = true }
    }
    private func key(_ k: TypeBox.Key) -> Bool {
        if !matches.isEmpty, var a = at {
            switch k {
            case .up, .down: a.pick = (a.pick + (k == .down ? 1 : -1) + matches.count) % matches.count; at = a; return true
            case .send, .tab: take(matches[min(a.pick, matches.count - 1)]); return true
            case .escape: at = nil; return true
            }
        }
        if k == .send { Task { await send() }; return true }
        // Tab goes to the next blank of a snippet.
        if k == .tab, filling, let v = box.view, let r = Blanks.next(v.string, after: NSMaxRange(v.selectedRange())), r != v.selectedRange() { box.mark(r); return true }
        return false
    }
    private func send() async {
        // The last syllable of a Korean word is still open when you click the button.
        if let v = box.view, v.hasMarkedText() { v.unmarkText(); v.inputContext?.discardMarkedText(); text = v.string }
        let t = (box.view?.string ?? text).trimmingCharacters(in: .whitespacesAndNewlines)
        guard let tray, !busy else { return }
        if t.isEmpty && tray.files.isEmpty { focus += 1; return }
        if let hold { error = hold; return }
        if tray.busy { error = "The files are still being added. Send again in a moment."; return }
        if tray.files.contains(where: { $0.error != nil }) { error = "Remove the file that couldn’t be added first."; return }
        if tray.files.count > 20 { error = "A message takes up to 20 files. Remove some first."; return }
        let with = tray.take(); busy = true; text = ""; box.empty(); at = nil; filling = false
        do { try await onSend(t, with.compactMap(\.path)) }
        catch {
            tray.back(with)
            // You may be in another chat by now. Then your words wait here as a draft.
            let here = box.view?.window != nil && loaded == draft, now = here ? text : Drafts.shared.text(draft), all = now.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? t : "\(t)\n\(now)"
            if here { text = all; self.error = error.localizedDescription } else { Drafts.shared.keep(all, draft); Store.shared.toast("Your message wasn’t sent. It waits in its chat as a draft. \(error.localizedDescription)") }
        }
        busy = false
    }
}
extension Composer where Tools == EmptyView {
    init(placeholder: String, draft: String, ais: [String] = [], files: Bool = true, running: Bool = false, stopLabel: String = "Stop", hold: String? = nil, autofocus: Bool = false, onStop: @escaping () -> Void = {}, onSend: @escaping (String, [String]) async throws -> Void) {
        self.init(placeholder: placeholder, draft: draft, ais: ais, files: files, running: running, stopLabel: stopLabel, hold: hold, autofocus: autofocus, onStop: onStop, onSend: onSend) { EmptyView() }
    }
}
struct SendStyle: ButtonStyle {
    var on: Bool, stop = false
    func makeBody(configuration c: Configuration) -> some View {
        c.label.foregroundStyle(on ? .white : Look.ink3).frame(width: 32, height: 32).background(on ? AnyShapeStyle(LinearGradient(colors: stop ? [Color(0x55555b), Color(0x3a3a3f)] : [Look.blue, Look.blue2], startPoint: .top, endPoint: .bottom)) : AnyShapeStyle(Look.fill2), in: Circle()).scaleEffect(c.isPressed ? 0.88 : 1).animation(.spring(duration: 0.25), value: on)
    }
}

/// Lets the menu put a word where the cursor is.
final class Box { weak var view: NSTextView?; func replace(_ r: NSRange, with s: String) { guard let v = view, NSMaxRange(r) <= (v.string as NSString).length else { return }; v.insertText(s, replacementRange: r) }
    func mark(_ r: NSRange) { guard let v = view, NSMaxRange(r) <= (v.string as NSString).length else { return }; v.setSelectedRange(r); v.scrollRangeToVisible(r) }
    /// At once, so the next key you press already starts a new message.
    func empty() { view?.string = ""; view?.undoManager?.removeAllActions(); view?.needsDisplay = true }
}

/// The system's own text view, so spelling, dictation and input methods work as everywhere.
struct TypeBox: NSViewRepresentable {
    enum Key { case send, up, down, tab, escape }
    @Binding var text: String
    @Binding var height: CGFloat
    let placeholder: String, label: String, focus: Int, box: Box, onType: (Int) -> Void, onKey: (Key) -> Bool, onFiles: ([URL]) -> Void
    func makeCoordinator() -> Boss { Boss(self) }
    func makeNSView(context c: Context) -> NSScrollView {
        let s = NSScrollView(), v = Field(frame: .zero)
        s.drawsBackground = false; s.hasVerticalScroller = true; s.autohidesScrollers = true; s.scrollerStyle = .overlay; s.documentView = v
        v.delegate = c.coordinator; v.drawsBackground = false; v.isRichText = false; v.allowsUndo = true; v.font = .systemFont(ofSize: 14 * TextSize.shared.scale); v.textColor = .labelColor; v.textContainerInset = NSSize(width: 0, height: 3)
        v.isVerticallyResizable = true; v.autoresizingMask = [.width]; v.textContainer?.widthTracksTextView = true; v.textContainer?.lineFragmentPadding = 3; v.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)
        v.isAutomaticQuoteSubstitutionEnabled = false; v.isAutomaticDashSubstitutionEnabled = false; v.string = text; box.view = v
        return s
    }
    func updateNSView(_ s: NSScrollView, context c: Context) {
        guard let v = s.documentView as? Field else { return }
        let f = NSFont.systemFont(ofSize: 14 * TextSize.shared.scale); if v.font != f { v.font = f; v.needsDisplay = true }
        c.coordinator.box = self; v.hint = placeholder; v.setAccessibilityLabel(label); v.onFiles = onFiles; box.view = v
        if v.string != text, !v.hasMarkedText() { v.string = text; v.setSelectedRange(NSRange(location: (text as NSString).length, length: 0)); c.coordinator.undo.removeAllActions(); v.needsDisplay = true }
        c.coordinator.measure(v)
        if focus != c.coordinator.focused { c.coordinator.focused = focus; DispatchQueue.main.async { v.window?.makeFirstResponder(v) } }
    }
    final class Boss: NSObject, NSTextViewDelegate {
        var box: TypeBox, focused = 0
        /// Each box undoes only its own typing. What it was given from outside starts a new list.
        let undo = UndoManager()
        func undoManager(for view: NSTextView) -> UndoManager? { undo }
        init(_ b: TypeBox) { box = b }
        func textDidChange(_ n: Notification) { guard let v = n.object as? NSTextView else { return }; box.text = v.string; box.onType(v.selectedRange().location); measure(v); v.needsDisplay = true }
        func textView(_ v: NSTextView, doCommandBy s: Selector) -> Bool {
            switch s {
            case #selector(NSResponder.insertNewline(_:)): if NSApp.currentEvent?.modifierFlags.contains(.shift) == true { v.insertNewlineIgnoringFieldEditor(nil); return true }; return box.onKey(.send)
            case #selector(NSResponder.moveUp(_:)): return box.onKey(.up)
            case #selector(NSResponder.moveDown(_:)): return box.onKey(.down)
            case #selector(NSResponder.insertTab(_:)): if box.onKey(.tab) { return true }; v.window?.selectNextKeyView(nil); return true
            case #selector(NSResponder.insertBacktab(_:)): v.window?.selectPreviousKeyView(nil); return true
            case #selector(NSResponder.cancelOperation(_:)): return box.onKey(.escape)
            default: return false
            }
        }
        func measure(_ v: NSTextView) {
            guard let l = v.layoutManager, let c = v.textContainer else { return }
            l.ensureLayout(for: c); let h = ceil(l.usedRect(for: c).height) + 6
            if abs(h - box.height) > 0.5 { let b = box; DispatchQueue.main.async { b.height = max(22, h) } }
        }
    }
    final class Field: NSTextView {
        var hint = "", onFiles: ([URL]) -> Void = { _ in }
        override func draw(_ r: NSRect) { super.draw(r); if string.isEmpty { (hint as NSString).draw(at: NSPoint(x: 3, y: 3), withAttributes: [.font: font!, .foregroundColor: NSColor.placeholderTextColor]) } }
        override func paste(_ sender: Any?) { if let f = Tray.pasted() { onFiles(f) } else { pasteAsPlainText(sender) } }
        /// What's dropped here belongs to the page around it: files to the message, a chat from the list to this side of the split.
        override var acceptableDragTypes: [NSPasteboard.PasteboardType] { [] }
        override func setFrameSize(_ s: NSSize) { let w = frame.width; super.setFrameSize(s); if s.width != w { (delegate as? Boss)?.measure(self) } }
        override func layout() { super.layout() }
    }
}

// ---- Files dropped next to the box ----
/// The whole page around a message box takes files, so you don't have to aim for the small box.
@Observable final class DropArea {
    var over = false; @ObservationIgnored var draft: String?
    func take(_ files: [URL]) -> Bool { guard let draft, !files.isEmpty else { return false }; NotificationCenter.default.post(name: .attach, object: draft, userInfo: ["files": files]); return true }
}
extension EnvironmentValues { @Entry var area: DropArea? = nil }
/// Next to each other, chats get their area from the two sides. Those take files and chats alike: a second area on top would turn chats away.
struct TakesFiles: ViewModifier {
    @Environment(\.area) private var given
    @State private var area = DropArea()
    func body(content: Content) -> some View {
        if given != nil { content } else { content.environment(\.area, area).dropDestination(for: URL.self) { u, _ in area.take(u.filter(\.isFileURL)) } isTargeted: { area.over = $0 } }
    }
}
/// Which box the files of a page go to. nil: this chat takes none.
private struct InArea: ViewModifier {
    let draft: String?
    @Environment(\.area) private var area
    func body(content: Content) -> some View { content.onAppear { area?.draft = draft }.onChange(of: draft) { area?.draft = draft } }
}
