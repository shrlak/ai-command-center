// What you can do with one message: a quiet button next to its bubble has all of it, and so has the screen reader.
import AppKit
import SwiftUI
import Translation

/// Where a message stands: in which chat or group, and which message box is below.
struct Spot { var id = "", room = false, title = "", repo: String?, side = Side()
    /// What the engine calls it.
    var key: String { room ? "room:\(id)" : id }
    var draft: String { room ? "group-\(id)" : "chat-\(id)" }
}
/// The rest of it only opens things, so two of these are the same if they stand in the same place.
extension Spot: Equatable { static func == (a: Spot, b: Spot) -> Bool { a.id == b.id && a.room == b.room && a.title == b.title && a.repo == b.repo } }
extension EnvironmentValues { @Entry var spot: Spot? = nil }

/// Puts words into the message box of a chat, above what you've already written there.
enum Write {
    static func into(_ box: String, _ text: String, before: Bool = true) {
        let now = Drafts.shared.text(box).trimmingCharacters(in: .whitespacesAndNewlines)
        Drafts.shared.keep(now.isEmpty ? text : before ? "\(text)\n\(now)" : "\(now)\n\(text)", box); NotificationCenter.default.post(name: .write, object: box)
    }
    static func quoted(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n", omittingEmptySubsequences: false).map { $0.isEmpty ? ">" : "> \($0)" }.joined(separator: "\n") + "\n\n" }
    /// The words you've marked somewhere in this window, asked for the way the Services menu does it. The clipboard stays as it is.
    static func marked() -> String? {
        guard let w = NSApp.keyWindow, let from = w.firstResponder?.validRequestor(forSendType: .string, returnType: nil) as? NSServicesMenuRequestor else { return nil }
        let b = NSPasteboard(name: NSPasteboard.Name("acc-marked-\(UUID().uuidString)")); defer { b.releaseGlobally() }
        b.clearContents(); b.declareTypes([.string], owner: nil)
        guard from.writeSelection?(to: b, types: [.string]) == true, let s = b.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty else { return nil }
        return s
    }
}
extension Notification.Name { static let write = Notification.Name("write") }

private enum Extra: String, Identifiable { case quote, cards, issue, snippet; var id: String { rawValue } }
/// message: the row of the engine, with its number, its star and the second opinions about it. nil while it's still being written.
struct Handled<Content: View>: View {
    let text: String; var ai: String?, message: JSON = .null, shift: CGFloat = 0; @ViewBuilder let content: Content
    @Environment(\.spot) private var spot
    @State private var over = false
    @State private var used = Drive.on || NSWorkspace.shared.isVoiceOverEnabled
    @State private var sheet: Extra?
    @State private var translating = false
    private var you: Bool { ai == nil }
    var body: some View {
        let key = message.rowKey.map { "\($0)" }, lit = key != nil && Pointed.shared.key == key
        content
            .background { RoundedRectangle(cornerRadius: 24, style: .continuous).fill(Look.blue.opacity(lit ? 0.28 : 0)).padding(-6).animation(.easeInOut(duration: 0.5), value: lit) }
            .background(alignment: .top) { if let key { Color.clear.frame(height: 1).id(Pointed.id(key)) } }
            .overlay(alignment: .topTrailing) { if message.star.has { Star().alignmentGuide(.trailing) { $0[.leading] + 17 - shift }.alignmentGuide(.top) { $0[.top] + 14 }.transition(.scale(scale: 0.1).combined(with: .opacity)) } }
            .animation(.spring(duration: 0.5, bounce: 0.4), value: message.star.has)
            .translationPresentation(isPresented: $translating, text: String(text.prefix(12_000)))
            .padding(you ? .leading : .trailing, 34)
            .overlay(alignment: you ? .bottomLeading : .bottomTrailing) { if spot != nil, !text.isEmpty, over || used { button } }
            .contentShape(Rectangle()).onHover { h in if h { used = true }; withAnimation(.easeOut(duration: 0.14)) { over = h } }
            .padding(you ? .leading : .trailing, -34)
            .sheet(item: $sheet) { s in
                if let spot { switch s {
                case .quote: QuoteView(text: text, box: spot.draft)
                case .cards: CardsMaker(spot: spot, message: message.rowKey)
                case .snippet: SnippetEditor(snippet: .null, text: Attached.apart(text).text)
                case .issue: NewIssue(title: Keep<EmptyView>.title(of: text, spot.title), text: text, repo: spot.repo)
                } }
            }
    }
    private var button: some View {
        Menu { if let spot { Acts(text: text, ai: ai, message: message, spot: spot, sheet: $sheet, translating: $translating) } } label: { Image(systemName: "ellipsis").font(.system(size: 13, weight: .semibold)).foregroundStyle(Look.ink2).frame(width: 28, height: 28).contentShape(Circle()) }
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize().padding(.bottom, 4).opacity(over ? 1 : 0.02).help("Copy, quote, translate and more").accessibilityLabel(you ? "More for your message" : "More for this answer")
    }
}
extension JSON {
    /// What the engine calls a message: in a chat by its mark, in a group by its number.
    var rowKey: Any? { self["mid"].has ? self["mid"].any : self["id"].has ? self["id"].any : nil }
}
/// The message a link points to. It's lit for a moment once it's in view.
@Observable final class Pointed {
    static let shared = Pointed()
    private(set) var key: String?
    /// Which message a view shows, for the page to scroll to.
    static func id(_ key: String) -> String { "message-\(key)" }
    /// part: the piece of the talk it's in. Far away pieces aren't drawn, so that one comes into view first.
    func show(_ key: String, _ part: Int?, _ page: ScrollViewProxy) async {
        if let part { page.scrollTo(part, anchor: .top) }
        for _ in 0..<5 { try? await Task.sleep(for: .milliseconds(110)); page.scrollTo(Pointed.id(key), anchor: .center) }
        self.key = key; try? await Task.sleep(for: .seconds(2.2)); if self.key == key { self.key = nil }
    }
}
/// On the corner of a bubble, like a tapback in Messages.
struct Star: View { var body: some View { Image(systemName: "star.fill").font(.system(size: 12, weight: .bold)).foregroundStyle(.white).frame(width: 27, height: 27).background(Color(0xf0a30a), in: Circle()).background { Circle().fill(Look.pane).padding(-2.5) }.accessibilityLabel("Starred") } }

private struct Acts: View {
    let text: String, ai: String?, message: JSON, spot: Spot
    @Binding var sheet: Extra?
    @Binding var translating: Bool
    @Environment(Store.self) private var store
    var body: some View {
        if ai == nil { yours } else { theirs }
    }
    @ViewBuilder private var yours: some View {
        let words = Attached.apart(text).text
        Button("Copy", systemImage: "doc.on.doc") { store.copy(words, "Copied.") }
        Button("Write again", systemImage: "pencil") { Write.into(spot.draft, words) }
        Button("Keep as snippet…", systemImage: "text.badge.plus") { sheet = .snippet }
        if message.rowKey != nil { star }
        Divider()
        Button("Translate", systemImage: "translate") { translating = true }
    }
    @ViewBuilder private var theirs: some View {
        let name = Words.name(ai ?? "")
        Button("Copy", systemImage: "doc.on.doc") { store.copy(text, "Answer copied.") }
        Button("Quote…", systemImage: "text.quote") { if let m = Write.marked(), Cells.bare(text).filter({ !$0.isWhitespace }).contains(m.filter { !$0.isWhitespace }) { Write.into(spot.draft, Write.quoted(m), before: false) } else { sheet = .quote } }
        if message.rowKey != nil { star }
        Divider()
        Button("Read aloud", systemImage: "speaker.wave.2") { Aloud.shared.read(text, who: name) }
        Button("Translate", systemImage: "translate") { translating = true }
        if message.rowKey != nil {
            Divider()
            let others = Store.order.filter { $0 != ai && store.isReady($0) }
            if !others.isEmpty { Menu("Second opinion", systemImage: "person.2") { ForEach(others, id: \.self) { o in Button("From \(Words.name(o))") { second(o) } } } }
            Button("Make flashcards…", systemImage: "rectangle.on.rectangle.angled") { sheet = .cards }
        }
        Divider()
        let title = Keep<EmptyView>.title(of: text, spot.title)
        Menu("Save", systemImage: "square.and.arrow.down") {
            Button("As a PDF…") { Printed.save(text, title) }
            Button("As a text file…") { Save.text(Save.name(title, "md"), text) }
            Button("As a GitHub issue…") { sheet = .issue }
        }
    }
    @ViewBuilder private var star: some View {
        if message.star.has { Button("Remove star", systemImage: "star.slash") { store.call("star/off", ["sid": message.star.any as Any]) } }
        else { Button("Star", systemImage: "star") { store.call("star", ["id": spot.key, "message": message.rowKey as Any]) } }
    }
    private func second(_ to: String) {
        let from = Words.name(ai ?? "")
        Task { await store.attempt { let r = try await API.call("second", ["id": spot.key, "message": message.rowKey as Any, "provider": to]); store.toast("\(Words.name(to)) is checking \(from)’s answer.", action: "Open") { spot.side.open(.group(r["id"].str)) } } }
    }
}

/// Under an answer: who has looked at it, or still does.
struct Opinions: View {
    let list: [JSON], open: (Route) -> Void
    var body: some View {
        if !list.isEmpty { Wrap(gap: 6) { ForEach(list, id: \.room.str) { o in
            let who = Words.name(o.provider.str), says = ["working": "\(who) is checking this", "waiting": "\(who) checks this once its limit has reset", "failed": "\(who) couldn’t check this"][o.state.str] ?? "\(who)’s opinion"
            Button { open(.group(o.room.str)) } label: { HStack(spacing: 6) { Avatar(ai: o.provider.str, size: 18).accessibilityHidden(true); Text(says); Image(systemName: "chevron.right").font(.system(size: 8, weight: .bold)) }.font(.system(size: 12, weight: .medium)).padding(.leading, 5).padding(.trailing, 10).frame(height: 26).background(Look.fill, in: Capsule()) }.buttonStyle(.plain)
        } }.padding(.top, 2) }
    }
}

/// Which paragraphs of an answer you want to talk about.
struct QuoteView: View {
    let text: String, box: String
    @Environment(\.dismiss) private var dismiss
    @State private var picked: Set<Int> = []
    /// The answer in pieces, each as it was written.
    static func parts(_ s: String) -> [String] {
        var out: [String] = [], now: [String] = [], fence = false
        for l in s.replacingOccurrences(of: "\r\n", with: "\n").split(separator: "\n", omittingEmptySubsequences: false).map(String.init) {
            if l.trimmingCharacters(in: .whitespaces).hasPrefix("```") { fence.toggle() }
            if l.trimmingCharacters(in: .whitespaces).isEmpty, !fence { if !now.isEmpty { out.append(now.joined(separator: "\n")); now = [] } } else { now.append(l) }
        }
        if !now.isEmpty { out.append(now.joined(separator: "\n")) }; return out
    }
    var body: some View {
        let parts = QuoteView.parts(text)
        Paper(title: "Quote", wide: true) {
            Text("Choose the parts you want to write about. They go into your message.").quiet()
            VStack(alignment: .leading, spacing: 4) { ForEach(Array(parts.enumerated()), id: \.offset) { n, p in
                let on = picked.contains(n)
                Button { if on { picked.remove(n) } else { picked.insert(n) } } label: {
                    HStack(alignment: .top, spacing: 11) { Image(systemName: on ? "checkmark.circle.fill" : "circle").font(.system(size: 16)).foregroundStyle(on ? Look.blue : Look.ink3).padding(.top, 1); Text(Mark.plain(p)).lineLimit(6).multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading) }.padding(.horizontal, 10).padding(.vertical, 8)
                }.buttonStyle(RowStyle(chosen: on, radius: 12)).accessibilityAddTraits(on ? .isSelected : [])
            } }.padding(.horizontal, -10)
        } foot: { Buttons(action: "Quote", busy: picked.isEmpty) { done(parts) } }
        .onAppear { if parts.count == 1 { picked = [0] } }
    }
    private func done(_ parts: [String]) { guard !picked.isEmpty else { return }; Write.into(box, picked.sorted().map { Write.quoted(parts[$0]) }.joined(), before: false); dismiss() }
}
