// What a chat and a group have in common: the bubbles, the steps between them, what you can do with an answer, and going on after a limit.
import AppKit
import SwiftUI

// ---- Bubbles ----
/// A bubble as in Messages. The last one of a run has a tail that reaches a little past its corner.
struct BubbleShape: Shape {
    var you = false, tail = true
    func path(in r: CGRect) -> Path {
        var p = Path(roundedRect: r, cornerRadius: min(19, r.height / 2), style: .continuous); guard tail else { return p }
        var t = Path(); let b = r.maxY
        let far = min(30, r.width / 2); t.move(to: CGPoint(x: 13, y: b - 20)); t.addLine(to: CGPoint(x: far, y: b - 4)); t.addLine(to: CGPoint(x: far, y: b)); t.addLine(to: CGPoint(x: -6, y: b)); t.addCurve(to: CGPoint(x: 0, y: b - 12), control1: CGPoint(x: -2, y: b - 1), control2: CGPoint(x: 0, y: b - 6)); t.addLine(to: CGPoint(x: 0, y: b - min(20, r.height / 2))); t.closeSubpath()
        if you { t = t.applying(CGAffineTransform(a: -1, b: 0, c: 0, d: 1, tx: r.maxX, ty: 0)) } else { t = t.applying(CGAffineTransform(translationX: r.minX, y: 0)) }
        p = p.union(t); return p
    }
}
struct Bubble<Content: View>: View {
    var you = false, tail = true; @ViewBuilder let content: Content
    var body: some View {
        content.font(.system(size: 14.5 * TextSize.shared.scale)).foregroundStyle(you ? .white : Look.ink).tint(you ? .white : Look.blue).padding(.horizontal, 14).padding(.vertical, 8.5).frame(minWidth: 36, minHeight: 36)
            .background { BubbleShape(you: you, tail: tail).fill(LinearGradient(colors: you ? [Look.blue, Look.blue2] : [Look.bubble, Look.bubbleLow], startPoint: .top, endPoint: .bottom)) }
    }
}
/// One line of the talk: on your side the bubble, on the others' side the face of whoever speaks next to the last bubble of a run, and all else below it.
/// wide: takes all the room there is, as final answers do.
struct Speech<Content: View>: View {
    var you = false, ai: String?, first = true, face = true, wide = false; @ViewBuilder let content: Content
    var body: some View {
        HStack(alignment: .bottom, spacing: 8) {
            if you { Spacer(minLength: 60) } else { ZStack { if let ai, face { Avatar(ai: ai, size: 30).transition(.scale(scale: 0.4).combined(with: .opacity)) } }.frame(width: 30, height: 30).accessibilityHidden(true) }
            VStack(alignment: you ? .trailing : .leading, spacing: 4) { content }.frame(maxWidth: wide ? .infinity : you ? 520 : 560, alignment: you ? .trailing : .leading)
                .accessibilityElement(children: .contain).accessibilityLabel(you ? "You" : ai.map(Words.name) ?? "")
            if !you, !wide { Spacer(minLength: 40) }
        }.padding(.top, first ? 14 : 2).frame(maxWidth: .infinity, alignment: you ? .trailing : .leading)
    }
}
extension AnyTransition { static func said(_ you: Bool) -> AnyTransition { .asymmetric(insertion: .scale(scale: you ? 0.75 : 0.55, anchor: you ? .bottomTrailing : .bottomLeading).combined(with: .opacity).combined(with: .offset(y: you ? 26 : 0)), removal: .opacity) } }
/// What you wrote, with its files above.
struct Yours: View {
    let text: String; var tail = true
    var body: some View { let a = Attached.apart(text); if !a.files.isEmpty { AttachedView(files: a.files) }; if !a.text.isEmpty { Bubble(you: true, tail: tail) { Text(Mark.neat(a.text)).textSelection(.enabled) } } }
}
/// The dots while somebody writes, and what they are doing.
struct Typing: View {
    let ai: String; var activity: String?
    var body: some View {
        HStack(spacing: 10) { Bubble { Dots(ai: ai).padding(.vertical, 3) }.fixedSize(); if let activity, !activity.isEmpty { Text(activity).font(.system(size: 13)).quiet().lineLimit(3).contentTransition(.opacity) } }
            .accessibilityElement(children: .ignore).accessibilityLabel("\(Words.name(ai)) is working").accessibilityValue(activity ?? "")
    }
}
/// A quiet line in the middle: a time, or what begins here.
struct Stamp: View { var bold = "", text = ""; var body: some View { HStack(spacing: 5) { if !bold.isEmpty { Text(bold).fontWeight(.semibold) }; if !text.isEmpty { Text(text) } }.font(.system(size: 12.5)).quiet().padding(.top, 18).padding(.bottom, 2).frame(maxWidth: .infinity) } }
struct Receipt: View { let read: Bool; var body: some View { Text(read ? "Read" : "Delivered").font(.system(size: 11.5, weight: .medium)).quiet().contentTransition(.opacity).padding(.top, 4).padding(.trailing, 6).frame(maxWidth: .infinity, alignment: .trailing) } }
/// Small words under a bubble.
struct Aside<Content: View>: View { @ViewBuilder let content: Content; var body: some View { HStack(spacing: 6) { content }.font(.system(size: 12.5)).quiet().padding(.leading, 14).padding(.vertical, 2) } }
/// Something didn't work, said in the talk itself, with ways to go on.
struct TalkError<Ways: View>: View {
    let title: String, text: String; @ViewBuilder let ways: Ways
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) { Image(systemName: "exclamationmark.triangle").foregroundStyle(Look.red); VStack(alignment: .leading, spacing: 5) { (Text(title).fontWeight(.semibold) + Text(text.isEmpty ? "" : " " + text)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true); HStack(spacing: 14) { ways }.buttonStyle(.wordy) } }
            .font(.system(size: 13.5)).padding(.horizontal, 14).padding(.vertical, 9).background(Look.red.opacity(0.1), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

// ---- The talk scrolls ----
/// Shows the newest message and stays there while more comes in, until you scroll up. held: older messages are being put in above, so what you see stays where it is.
struct TalkScroll<Content: View>: View {
    var held = false, width: CGFloat = 780; @ViewBuilder let content: Content
    @State private var stick = true
    @State private var position = ScrollPosition(edge: .bottom)
    var body: some View {
        ScrollView { VStack(alignment: .leading, spacing: 0) { Spacer(minLength: 0); content }.padding(.horizontal, 18).padding(.top, 18).padding(.bottom, 14).frame(maxWidth: width).frame(maxWidth: .infinity) }
            .scrollPosition($position).defaultScrollAnchor(.bottom).defaultScrollAnchor(stick || held ? .bottom : .top, for: .sizeChanges)
            .onScrollGeometryChange(for: Bool.self) { g in g.contentSize.height - g.visibleRect.maxY < 80 } action: { _, near in withAnimation(.spring(duration: 0.35)) { stick = near } }
            .overlay(alignment: .bottomTrailing) {
                if !stick { Button { withAnimation(.smooth(duration: 0.45)) { position.scrollTo(edge: .bottom) } } label: { Image(systemName: "chevron.down").font(.system(size: 15, weight: .semibold)).frame(width: 38, height: 38).background(Look.face1, in: Circle()).overlay { Circle().strokeBorder(Look.line, lineWidth: 0.5) }.shadow(color: .black.opacity(0.16), radius: 8, y: 4) }.buttonStyle(.plain).padding(.trailing, 22).padding(.bottom, 14).transition(.scale(scale: 0.6).combined(with: .opacity)).accessibilityLabel("Go to the newest message") }
            }.accessibilityLabel("Messages")
    }
}

/// A part of a long talk. Far away from what you see only its height is kept, so a talk with thousands of messages stays quick and needs little memory.
struct Stretch<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @State private var near = true
    @State private var fresh = true
    @State private var size = CGSize.zero
    private static var margin: CGFloat { 2400 }
    var body: some View {
        Group { if near || fresh { VStack(alignment: .leading, spacing: 0) { content() } } else { Color.clear.frame(height: size.height) } }
            .frame(maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGSize.self) { $0.size } action: { s in
                // Another width needs another height, so it's laid out once more.
                if near || fresh { let first = size == .zero; size = s; if first { settle() } } else if abs(s.width - size.width) > 0.5 { fresh = true; settle() }
            }
            .onGeometryChange(for: Bool.self) { p in p.bounds(of: .scrollView).map { $0.maxY > -Self.margin && $0.minY < p.size.height + Self.margin } ?? true } action: { n in if near != n { near = n } }
            .onChange(of: TextSize.shared.scale) { fresh = true; settle() }
    }
    private func settle() { Task { try? await Task.sleep(for: .milliseconds(600)); fresh = false } }
}

// ---- What it did in between ----
/// What an AI did between two messages: closed it's one quiet line, open it's the whole list, with the answers its helpers gave.
struct Did: View {
    let steps: [JSON]; var indent: CGFloat = 52
    @State private var open: Bool
    /// The lists you've opened. They're still open when you scroll back to them.
    private static var opened: Set<Int> = []
    init(steps: [JSON], indent: CGFloat = 52) { self.steps = steps; self.indent = indent; _open = State(initialValue: Did.opened.contains(steps.first?.hashValue ?? 0)) }
    private func text(_ s: JSON) -> String { s.string ?? s.text.str }
    var body: some View {
        let helpers = steps.filter { $0.detail.has }.count
        Group {
            if steps.count == 1, helpers == 0 { Text(text(steps[0])).textSelection(.enabled) }
            else if !steps.isEmpty { VStack(alignment: .leading, spacing: 4) {
                Button { withAnimation(.snappy(duration: 0.25)) { open.toggle() }; if let k = steps.first?.hashValue { if open { Did.opened.insert(k) } else { Did.opened.remove(k) } } } label: { HStack(spacing: 8) { Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).rotationEffect(.degrees(open ? 90 : 0)); Text(Words.plural(steps.count, "step") + (helpers > 0 ? ", \(helpers == 1 ? "one answer" : "\(helpers) answers") from helpers" : "")).fontWeight(.medium).fixedSize(); if !open { Text(text(steps.last!)).lineLimit(1) } }.padding(.horizontal, 6).padding(.vertical, 3) }.buttonStyle(RowStyle(radius: 7)).padding(.leading, -6).accessibilityValue(open ? "Open" : "Closed")
                if open { ScrollView { VStack(alignment: .leading, spacing: 5) { ForEach(Array(steps.enumerated()), id: \.offset) { _, s in Step(text: text(s), detail: s.detail.str) } }.padding(.leading, 12).frame(maxWidth: .infinity, alignment: .leading).overlay(alignment: .leading) { Rectangle().fill(Look.line).frame(width: 1.5) } }.frame(maxHeight: 340).fixedSize(horizontal: false, vertical: true) }
            } }
        }.font(.system(size: 12.5)).quiet().padding(.leading, indent).padding(.top, 3).padding(.bottom, 5)
    }
    private struct Step: View {
        let text: String, detail: String
        @State private var open = false
        var body: some View { VStack(alignment: .leading, spacing: 4) { Text(text).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            if !detail.isEmpty { Button { withAnimation(.snappy) { open.toggle() } } label: { HStack(spacing: 6) { Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).rotationEffect(.degrees(open ? 90 : 0)); Text("Its answer").fontWeight(.medium) }.foregroundStyle(Look.ink) }.buttonStyle(.plain); if open { Markdown(text: detail, size: 13.5).foregroundStyle(Look.ink).padding(.horizontal, 14).padding(.vertical, 10).background(Look.face1, in: RoundedRectangle(cornerRadius: 14, style: .continuous)) } } } }
    }
}

// ---- Keeping an answer ----
struct Keep<More: View>: View {
    let text: String, title: String; var repo: String?, small = false; @ViewBuilder let more: More
    @State private var issue = false
    /// The first heading of the answer says best what it's about.
    static func title(of text: String, _ other: String) -> String { let h = text.firstMatch(of: /(?m)^#{1,3}\s+(.+)$/).map { String($0.1) }; return String((h ?? (other.isEmpty ? "Answer" : other)).replacing(/[*_`#]/, with: "").trimmingCharacters(in: .whitespaces).prefix(100)) }
    static func fileName(_ title: String) -> String { let t = String(title.replacing(/[\/\\:*?"<>|]+/, with: " ").replacing(/\s+/, with: " ").trimmingCharacters(in: .whitespaces).prefix(80)); return (t.isEmpty ? "Answer" : t) + ".md" }
    var body: some View {
        let name = Keep.title(of: text, title)
        Wrap(gap: small ? 0 : 8) {
            button("Copy", "doc.on.doc") { Store.shared.copy(text, "Answer copied.") }
            button("Save as file", "square.and.arrow.down") { save(name) }
            Button { issue = true } label: { if small { Logo(name: "github", size: 15) } else { HStack(spacing: 6) { Logo(name: "github", size: 15); Text("Create issue") } } }.modifier(Look2(small: small)).help("Create issue").accessibilityLabel("Create issue")
            more
        }.padding(.top, small ? 0 : 6).sheet(isPresented: $issue) { NewIssue(title: name, text: text, repo: repo) }
    }
    private struct Look2: ViewModifier { let small: Bool; func body(content: Content) -> some View { if small { content.buttonStyle(Round(size: 28)) } else { content.buttonStyle(.pill) } } }
    private func button(_ label: String, _ icon: String, _ run: @escaping () -> Void) -> some View { Button(action: run) { if small { Image(systemName: icon) } else { Label(label, systemImage: icon).labelStyle(Tight()) } }.modifier(Look2(small: small)).help(label).accessibilityLabel(label) }
    private func save(_ name: String) {
        let p = NSSavePanel(); p.nameFieldStringValue = Keep.fileName(name); p.allowedContentTypes = [.init(filenameExtension: "md") ?? .plainText, .plainText]; p.isExtensionHidden = false
        p.begin { r in guard r == .OK, let u = p.url else { return }; do { try text.write(to: u, atomically: true, encoding: .utf8); Store.shared.toast("Saved as “\(u.lastPathComponent)”.") } catch { Store.shared.toast(error.localizedDescription) } }
    }
}
extension Keep where More == EmptyView { init(text: String, title: String, repo: String? = nil, small: Bool = false) { self.init(text: text, title: title, repo: repo, small: small) { EmptyView() } } }
private struct NewIssue: View {
    @State var title: String
    @State var text: String
    let repo: String?
    @Environment(\.dismiss) private var dismiss
    @State private var repos = Feed("settings")
    @State private var picked = ""
    @State private var busy = false
    @State private var error: String?
    @Kept("issueRepo") private var last = ""
    var body: some View {
        let list = repos.data?.list.map(\.name.str) ?? []
        Paper(title: "Create a GitHub issue", wide: true) {
            Named("Repository") { Pop("", list.contains(picked) ? picked : "", [("", repos.data == nil && repos.error == nil ? "Loading" : "Choose a repository")] + list.map { ($0, $0) }) { picked = $0; error = nil } }
            Named("Title") { TextField("", text: $title).field().onChange(of: title) { if title.count > 250 { title = String(title.prefix(250)) } } }
            Named("Text") { TextEditor(text: $text).font(.system(size: 13.5)).scrollContentBackground(.hidden).frame(height: 190).field() }
            if let e = error ?? repos.error { ErrorText(e) }
            Text("Everyone who can see the repository can read the issue.").quiet()
        } foot: { Buttons(action: busy ? "Creating" : "Create issue", busy: busy) { await send(list) } }
        .task { picked = repo ?? last; await repos.follow("github/repos") }
    }
    private func send(_ list: [String]) async {
        guard list.contains(picked) else { error = "Pick a repository."; return }
        guard !title.trimmingCharacters(in: .whitespaces).isEmpty else { error = "Give the issue a title."; return }
        busy = true; error = nil
        do { let i = try await API.call("github/issue", ["repo": picked, "title": title, "body": text]); last = picked; dismiss(); Store.shared.toast("Issue \(i.number.int) is in \(picked).", action: "Open") { Out.open(i.url.str) } } catch { self.error = error.localizedDescription; busy = false }
    }
}

// ---- Going on after a limit ----
enum Pause {
    private static func past(_ n: JSON) -> Bool { n.at.date.map { $0 <= .now } ?? false }
    /// For lists: one short line.
    static func line(_ n: JSON) -> String { n.held.isTrue || !n.auto.isTrue ? "Stopped at the limit" : n.at.date.map { $0 <= .now ? "Continues in a moment" : "Continues \(Words.atTime($0))" } ?? "Continues by itself" }
    static func why(_ n: JSON) -> String {
        let names = n.providers.list.map { Words.name($0.str) }
        if n.busy.isTrue { return "\(Words.list(names)) can’t be reached right now." }
        return names.count == 1 ? "\(names[0])’s limit \(n.offer.isTrue && past(n) ? "was" : "is") used up." : "The limits of \(Words.list(names)) are used up."
    }
    static func next(_ n: JSON) -> String {
        let at = n.at.date.map(Words.atTime)
        if n.offer.isTrue { return at == nil ? "This chat stopped there." : past(n) ? "This chat stopped there, and it has reset since." : "This chat stopped there. The limit resets \(at!)." }
        if n.held.isTrue { return "Trying again didn’t help, so it waits for you." }
        if !n.auto.isTrue { return at == nil ? "" : past(n) ? "It has probably reset by now." : "It resets \(at!)." }
        guard let at else { return "It continues by itself as soon as there’s something left." }
        return "It \(n.step.str == "apply" ? "goes on changing the files" : "continues by itself") \(past(n) ? "in a moment" : at)."
    }
}
/// A chat or a group that stopped because a plan's limit is used up: who, until when, and what you can do. kind: "chat" or "room".
/// note: what the engine says about it. For a chat that stopped elsewhere, a note with "offer": true, and it goes on through chat/go-on.
struct Again: View {
    let kind: String, id: String, note: JSON; var onHand: (() -> Void)?
    var body: some View {
        let mine = note.auto.isTrue && !note.held.isTrue, offer = note.offer.isTrue, past = note.at.date.map { $0 <= .now } ?? false
        HStack(spacing: 12) {
            HStack(spacing: -10) { ForEach(note.providers.list.map(\.str), id: \.self) { Avatar(ai: $0, size: 30) } }
            (Text(Pause.why(note)).fontWeight(.semibold) + Text(" " + Pause.next(note)).foregroundStyle(Look.ink2)).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
            Wrap(gap: 12, end: true) {
                Button(mine ? "Continue now" : offer && !past ? (note.at.has ? "Continue at the reset" : "Continue by itself") : "Continue") { offer ? Store.shared.call("chat/go-on", ["id": id]) : Store.shared.call("again/now", ["kind": kind, "id": id]) }.buttonStyle(.pill)
                if mine { Button("Don’t continue") { Store.shared.call("again/stop", ["kind": kind, "id": id]) }.buttonStyle(.wordy).frame(height: 32) }
                if let onHand { Button("Hand to another AI", action: onHand).buttonStyle(.wordy).frame(height: 32) }
            }.frame(maxWidth: 330)
        }.font(.system(size: 13.5)).padding(.horizontal, 14).padding(.vertical, 12).background(Look.fill, in: RoundedRectangle(cornerRadius: 20, style: .continuous)).padding(.top, 18).padding(.bottom, 4)
    }
}
/// Hands a chat to another AI: it reads everything, and goes on in a chat of its own.
struct HandOver: View {
    let chat: JSON; let done: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(Store.self) private var store
    @State private var to: String?
    @State private var text = ""
    @State private var busy = false
    @State private var error: String?
    private static let why = ["missing": "Not installed yet", "signed-out": "Not signed in yet", "outdated": "Needs an update", "error": "Didn’t start", "checking": "Checking"]
    private func left(_ a: String) -> Int? { let w = Words.windows(store.ai(a).limits); return [w.short, w.long].compactMap { $0?.left.int }.min() }
    var body: some View {
        let others = Store.order.filter { $0 != chat.provider.str }
        Paper(title: "Hand this chat over") {
            VStack(spacing: 2) { ForEach(others, id: \.self) { a in
                let ready = store.isReady(a), n = left(a)
                Button { to = a; error = nil } label: { HStack(spacing: 11) { Image(systemName: to == a ? "largecircle.fill.circle" : "circle").font(.system(size: 16)).foregroundStyle(to == a ? Look.blue : Look.ink3); Avatar(ai: a, size: 34).accessibilityHidden(true); Text(Words.name(a)).fontWeight(.semibold); Spacer(); Text(!ready ? HandOver.why[store.ai(a).status.state.str] ?? "Not ready" : n == nil ? "Ready" : n! <= 0 ? "Limit used up" : "\(n!)% left").monospacedDigit().quiet() }.padding(.horizontal, 10).padding(.vertical, 8) }.buttonStyle(RowStyle()).disabled(!ready).opacity(ready ? 1 : 0.6).accessibilityAddTraits(to == a ? .isSelected : [])
            } }.padding(.horizontal, -10).accessibilityElement(children: .contain).accessibilityLabel("Who goes on")
            Named("What should happen next?") { TextField("Please go on from here.", text: $text, axis: .vertical).lineLimit(3...8).field() }
            Text("\(to.map(Words.name) ?? "It") reads the whole chat and goes on in a new one\(chat.cwd.has && store.settings.may.str == "all" ? ", in the same folder, \(Words.folder(chat.cwd.str))" : ""). This chat stays as it is.").quiet().fixedSize(horizontal: false, vertical: true)
            if let error { ErrorText(error) }
            Button("Ask a group instead") { dismiss(); store.go(.groups, "new", ["chat": chat["id"].str]) }.buttonStyle(.wordy)
        } foot: { Buttons(action: busy ? "Handing over" : to.map { "Hand to \(Words.name($0))" } ?? "Hand over", busy: busy) { await hand() } }
        .onAppear { to = others.filter(store.isReady).max { (left($0) ?? 50) < (left($1) ?? 50) } }
    }
    private func hand() async {
        guard let to else { error = "None of the other AIs is ready. Set one up in Settings first."; return }
        busy = true; error = nil
        do { let r = try await API.call("chat/hand", ["id": chat["id"].str, "to": to, "text": text]); dismiss(); done(r["id"].str) } catch { self.error = error.localizedDescription; busy = false }
    }
}

// ---- Two next to each other ----
/// How a chat or a group opens another one, and whether there's one next to it.
struct Side {
    var can = false, two = false, picking = false, fresh = false
    var open: (Route) -> Void = { Store.shared.go($0) }, split: () -> Void = {}, close: () -> Void = {}, closing = "Close this side"
}
struct SideButton: View {
    let side: Side
    var body: some View {
        if side.can { if side.two { Button(action: side.close) { Image(systemName: "xmark") }.buttonStyle(.round).help("Close this side").accessibilityLabel("Close this side") } else { Button(action: side.split) { Image(systemName: "rectangle.split.2x1") }.buttonStyle(Round(on: side.picking)).help("Split screen (⌘\\)").accessibilityLabel("Split screen") } }
    }
}
/// The bar above a chat or a group. back is only there in a narrow window, where the list isn't next to it.
struct ThreadHead<Title: View, Tools: View>: View {
    var back: (() -> Void)?, backName = "Back to the list"; @ViewBuilder let title: Title; @ViewBuilder let tools: Tools
    var body: some View {
        HStack(spacing: 8) { if let back { Button(action: back) { Image(systemName: "chevron.left") }.buttonStyle(.round).accessibilityLabel(backName).help(backName) }; title.frame(maxWidth: .infinity, alignment: .leading); tools }.padding(.leading, back == nil ? 18 : 10).padding(.trailing, 14).frame(height: 62).overlay(alignment: .bottom) { Divider() }
    }
}
/// The face, the name and one quiet line, as the head of a chat.
struct HeadName<Face: View>: View {
    let title: String, text: String; @ViewBuilder let face: Face
    var body: some View { HStack(spacing: 11) { face; VStack(alignment: .leading, spacing: 1) { Text(title).font(.system(size: 15, weight: .semibold)).lineLimit(1); if !text.isEmpty { Text(text).font(.system(size: 12.5)).quiet().lineLimit(1) } } }.accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader) }
}

// ---- Your messages that are still on their way ----
/// A message you send from here shows at once, and arrives a second time through the tool's own session file.
/// This decides which of a turn's texts are in the chat already, so nothing appears twice or gets lost. The engine's turns.js has the same rules.
enum Turns {
    struct Item: Identifiable, Equatable { let id: String; var role = "", text = "", ts: Date?, seq: Int?, turn = JSON.null, sent = false, begun = false; fileprivate var at = 0.0 }
    private static func bare(_ s: String) -> String { s.filter { !$0.isWhitespace } }
    struct Placed { let you: JSON?, replies: [JSON], echo: [JSON], left: [String], at: Double }
    static func place(_ turn: JSON, _ messages: [JSON]) -> Placed {
        let from = turn.afterSeq.double ?? 0, after = messages.filter { ($0.seq.double ?? 0) > from }
        // While a turn runs, nobody else writes to the chat. Once it has ended, a later message may come from another window. exact: that can happen at any time.
        let state = turn.state.str, over = state == "failed" || state == "stopped"
        let i = after.firstIndex { $0.role.str == "user" && (!(over || turn.exact.isTrue) || bare($0.text.str) == bare(turn.text.str)) }
        let rest = i.map { Array(after[($0 + 1)...]) } ?? (over ? [] : after)
        let said = rest.firstIndex { $0.role.str == "user" }.map { Array(rest[..<$0]) } ?? rest
        let told = { (m: JSON) in over && turn.error.has && bare(m.text.str) == bare(turn.error.str) }
        // A question or a plan the AI wrote through a tool is in the chat, but it isn't one of the texts the turn has heard.
        let replies = said.filter { !told($0) && $0.mid.str.firstMatch(of: /^s\d*:/) == nil }
        return Placed(you: i.map { after[$0] }, replies: replies, echo: said.filter(told), left: state == "done" && !replies.isEmpty ? [] : turn.parts.list.dropFirst(replies.count).map(\.str), at: (said.last ?? i.map { after[$0] })?.seq.double ?? from)
    }
    /// Everything the page draws, in order: the chat, plus what your turns add to it for now.
    /// keys: kept by the page. A text keeps its key when it moves from the turn into the chat, so it stays where it is instead of being drawn again.
    static func compose(_ messages: [JSON], _ turns: [JSON], _ keys: inout [Int: String]) -> [Item] {
        var out: [Item] = [], hidden: Set<Int> = []; let first = messages.first?.seq.double ?? 0
        for t in turns {
            let p = place(t, messages), id = t.id, working = t.state.str == "working", end = working ? Double.infinity : p.at, from = t.afterSeq.double ?? 0
            if p.you == nil, from < first - 1 { continue } // further up than what's loaded
            if let y = p.you { keys[y.seq.int] = "y\(id)" }
            for (i, m) in p.replies.enumerated() { keys[m.seq.int] = "t\(id)-\(i)" }
            for m in p.echo { hidden.insert(m.seq.int) }
            if p.you == nil { out.append(Item(id: "y\(id)", role: "user", text: t.text.str, ts: t.at.date, at: working ? end : from)) }
            for (i, text) in p.left.enumerated() { out.append(Item(id: "t\(id)-\(p.replies.count + i)", role: "assistant", text: text, at: end)) }
            if t.state.str != "done" { out.append(Item(id: "n\(id)", turn: t, sent: p.you != nil, begun: !p.replies.isEmpty, at: end)) }
        }
        let chat = messages.filter { !hidden.contains($0.seq.int) }.map { m in Item(id: keys[m.seq.int] ?? "m\(m.seq.int)", role: m.role.str, text: m.text.str, ts: m.ts.date, seq: m.seq.int, at: m.seq.double ?? 0) }
        // Equals keep their order, so a turn's own texts follow the message they belong to.
        return (chat + out).enumerated().sorted { $0.element.at == $1.element.at ? $0.offset < $1.offset : $0.element.at < $1.element.at }.map(\.element)
    }
}
