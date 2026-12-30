// The list of all chats with every AI: what's being worked on right now, then everything else by repository, by time or by app.
import Accessibility
import SwiftUI

/// What you chose in the list, and which sections show more than their newest chats, until the app quits.
private enum Chosen { static var show = "", kind = "", opened: [String: Int] = [:] }

/// What was asked for. filter: only what you chose. path: also how many chats, so more of the same isn't a new list.
private struct Ask: Equatable { var filter = "", path = "" }
/// The answer that's on the page. It stays until the next one is there. places: the sections, if the chats are arranged by repository.
private struct Answer { let ask: Ask, data: JSON, places: [JSON]? }
/// How to get the next chats: a longer page, or more of one section.
private enum Next: Equatable { case page(Int), place(String, Int) }
/// Everything in the list is one flat row of these, so only what you see is drawn, even with thousands of chats.
private enum Entry: Identifiable {
    case app(String), place(JSON, Int), chat(JSON, Next?), more(Next, Int, Int), all(JSON, Bool, Int)
    var id: String {
        switch self {
        case .app(let name): return "n\(name)"
        case .place(let g, _): return "t\(g.key.str)"
        case .chat(let c, _): return "c\(c["id"].str)"
        case .more(.page, let have, _): return "m \(have)"
        case .more(.place(let key, _), let have, _): return "m\(key) \(have)"
        case .all(let g, _, _): return "a\(g.key.str)"
        }
    }
}

struct ChatsPage: View {
    private static let first = 60 // chats, or sections if they're arranged by repository
    private static let step = 200 // so many more come as you scroll on, until all of them are there
    private struct Heard: Equatable { let ask: Ask, data: JSON? }
    @Environment(Store.self) private var store
    @Kept("chatsBy") private var chosenBy = "repo"
    @State private var show = Chosen.show
    @State private var kind = Chosen.kind
    @State private var ai = ""
    @State private var label = ""
    @State private var wanted: Wanted?
    @State private var search = ""
    @State private var find = ""
    @State private var limit = ChatsPage.first
    @State private var opened = Chosen.opened
    @State private var focus = 0
    @State private var feed = Feed("chats")
    @State private var asked = Ask()
    @State private var last: Answer?

    private var by: String { ["time", "ai"].contains(chosenBy) ? chosenBy : "repo" }
    private var filtered: Bool { !show.isEmpty || !ai.isEmpty || !kind.isEmpty || !label.isEmpty || !find.isEmpty }
    private var ask: Ask {
        func given(_ s: String) -> String? { s.isEmpty ? nil : s }
        var q: [String: String?] = ["by": by == "repo" ? "repo" : nil, "status": given(show), "provider": given(ai), "kind": given(kind), "label": given(label), "search": given(find)]
        let filter = API.path("chats", q)
        q["limit"] = String(limit)
        if by == "repo", !opened.isEmpty { q["open"] = opened.sorted { $0.key < $1.key }.map { "\($0.key)\t\($0.value)" }.joined(separator: "\n") }
        return Ask(filter: filter, path: API.path("chats", q))
    }
    /// An answer in the other arrangement can't be shown in this one.
    private var answer: Answer? { last.flatMap { ($0.places != nil) == (by == "repo") ? $0 : nil } }

    var body: some View {
        let now = ask
        Sides(.chats) { s in list(s) }
            .task(id: now.path) { asked = now; await feed.follow(now.path) }
            // Asks once you pause, not after every letter.
            .task(id: search) { let w = search.trimmingCharacters(in: .whitespacesAndNewlines); if !w.isEmpty { try? await Task.sleep(for: .milliseconds(180)) }; if !Task.isCancelled { find = w } }
            .onChange(of: Heard(ask: asked, data: feed.data), initial: true) { take() }
            .onChange(of: show) { Chosen.show = show }.onChange(of: kind) { Chosen.kind = kind }.onChange(of: opened) { Chosen.opened = opened }
            // “Your turn” on Home and the capsule lead here with a choice. It counts once, and then the choice is yours again.
            .onChange(of: store.route.query["show"], initial: true) { if store.route.section == .chats, let q = store.route.query["show"] { show = q; store.route.query["show"] = nil } }
            .onChange(of: store.route.query["kind"], initial: true) { if store.route.section == .chats, let k = store.route.query["kind"] { kind = k; store.route.query["kind"] = nil } }
            .onChange(of: store.route.query["label"], initial: true) { if store.route.section == .chats, let l = store.route.query["label"] { label = l; store.route.query["label"] = nil } }
            .onReceive(NotificationCenter.default.publisher(for: .find)) { _ in focus += 1 }.sheet(item: $wanted) { WantedSheet(w: $0) }
    }
    private func take() {
        guard let d = feed.data else { return }
        // Another choice starts with the plain order. With the same one, nothing jumps.
        let same = last?.ask.filter == asked.filter, old = same ? last?.places?.map(\.key.str) ?? [] : []
        let places: [JSON]? = d.groups.isNull ? nil : steady(d.groups.list, old)
        // A long list doesn't glide. Neither does one that only gets longer.
        let glide = last?.ask == asked && (places?.count ?? d.chats.list.count) <= 200
        if last != nil, !same { AccessibilityNotification.Announcement(Words.plural(total(d), "chat")).post() }
        withAnimation(glide ? Animation.spring(duration: 0.45) : nil) { last = Answer(ask: asked, data: d, places: places) }
    }
    private func total(_ d: JSON) -> Int { show.isEmpty ? d.counts.all.int : d.counts[show].int }
    /// Sections follow their newest chat. Two that are busy at the same time would keep changing places, so one moves up only once it's five minutes ahead.
    private func steady(_ groups: [JSON], _ before: [String]) -> [JSON] {
        var was: [String: Int] = [:], all = groups, moved = !before.isEmpty
        for (i, k) in before.enumerated() { was[k] = i }
        while moved {
            moved = false
            for i in stride(from: 1, to: all.count, by: 1) {
                let a = all[i - 1], b = all[i]
                guard a.kind == b.kind, let x = was[a.key.str], let y = was[b.key.str], y < x, (a.at.double ?? 0) - (b.at.double ?? 0) < 300_000 else { continue }
                all.swapAt(i - 1, i); moved = true
            }
        }
        return all
    }

    // ---- The list ----
    private func list(_ s: SidesState) -> some View {
        ScrollViewReader { scroll in
            VStack(spacing: 0) {
                head
                SearchField(placeholder: "Search every message", text: $search, focus: focus).padding(.leading, 12).padding(.trailing, 8).padding(.bottom, 10)
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        VStack(alignment: .leading, spacing: 10) { states; who; shelf }.padding(.leading, 12).padding(.trailing, 8).padding(.bottom, 10).id("top")
                        content(s, scroll)
                    }.padding(.bottom, 20)
                }.scrollContentBackground(.hidden)
            }.onChange(of: asked.filter) { scroll.scrollTo("top", anchor: .top) }
        }
    }
    private var head: some View {
        HStack(spacing: 8) {
            Text("Chats").font(.system(size: 28, weight: .semibold)).kerning(-0.6).fixedSize().accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            Pop("Which chats", kind, [("", "All kinds"), ("coding", "Coding"), ("regular", "Regular")], small: true) { kind = $0 }
            Pop("Arrange chats", by, [("repo", "By repo"), ("time", "Newest"), ("ai", "By app")], small: true) { chosenBy = $0; limit = ChatsPage.first }
        }.padding(.leading, 12).padding(.trailing, 8).padding(.vertical, 9)
    }
    /// In a narrow list there isn't room for every number. The one of “Done” matters least, so it's left out first.
    private var states: some View {
        ViewThatFits(in: .horizontal) { segments(["waiting", "working", "done"]).fixedSize(); segments(["waiting", "working"]).fixedSize(); segments(["waiting"]).fixedSize(); segments([]).fixedSize() }.frame(maxWidth: .infinity, alignment: .leading)
    }
    private func segments(_ counted: [String]) -> some View {
        let counts = answer?.data.counts ?? .null
        let names: [(String, String)] = [("", "All"), ("waiting", "Your turn"), ("working", "Working"), ("done", "Done")]
        let options: [Choice<String>] = names.map { Choice($0.0, $0.1, count: counted.contains($0.0) ? counts[$0.0].int : 0) }
        return Segments("Show", show, options, snug: true) { show = $0 }
    }
    private var who: some View {
        HStack(spacing: 2) { ForEach(store.ais + ["duet"], id: \.self) { a in
            let on = ai == a
            Button { ai = on ? "" : a } label: {
                VStack(spacing: 4) { Avatar(ai: a, size: 24).accessibilityHidden(true); Text(Words.name(a)).font(.system(size: 11, weight: .medium)).lineLimit(1) }
                    .foregroundStyle(on ? Look.blueText : Look.ink).frame(maxWidth: .infinity).padding(.top, 7).padding(.bottom, 6).background(on ? Look.blue.opacity(0.15) : Color.clear, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }.buttonStyle(RowStyle(radius: 14)).accessibilityLabel(Words.name(a)).accessibilityAddTraits(on ? .isSelected : [])
        } }.accessibilityElement(children: .contain).accessibilityLabel("Only one AI")
    }
    /// What you've kept and your labels. Nothing stands here until there's something.
    @ViewBuilder private var shelf: some View {
        let n = Shelf.shared.stars, due = Shelf.shared.due, decks = Shelf.shared.decks, page = store.route.section == .chats ? store.route.id : nil
        if n > 0 || decks > 0 || !Shelf.shared.all.isEmpty {
            // One row, however many labels there are, so the chats stay near the top. It moves sideways.
            ScrollView(.horizontal, showsIndicators: false) { HStack(spacing: 6) {
                if n > 0 { Chip(name: "Starred", icon: "star.fill", tint: Color(0xf0a30a), on: page == "starred") { store.go(.chats, page == "starred" ? nil : "starred") } }
                if decks > 0 { Chip(name: due > 0 ? "\(due) to learn" : "Flashcards", icon: "rectangle.on.rectangle.angled", tint: Look.ink2, on: page == "cards") { store.go(.chats, page == "cards" ? nil : "cards") } }
                ForEach(Shelf.shared.all) { l in let id = "\(l["id"].any)"; Chip(name: l.name.str, tint: Tint.of(l.color.str), on: label == id) { label = label == id ? "" : id } }
            } }.scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        }
    }
    @ViewBuilder private func content(_ s: SidesState, _ scroll: ScrollViewProxy) -> some View {
        if let e = feed.error { Failed(error: e, retry: feed.load).padding(.horizontal, 18) }
        else if let a = answer {
            if !(a.places ?? a.data.chats.list).isEmpty { rows(a, s, scroll) } else if filtered { nothing } else { unconnected }
        } else { Waiting(rows: 7).padding(.horizontal, 18).padding(.vertical, 8) }
    }
    private func rows(_ a: Answer, _ s: SidesState, _ scroll: ScrollViewProxy) -> some View {
        let sections = a.data.sections.int, have = a.places?.count ?? 0
        return LazyVStack(alignment: .leading, spacing: 2) {
            if !filtered { AtWork(s: s) }
            ForEach(entries(a)) { e in entry(e, s, scroll) }
            if a.places != nil, sections > have { wide("Show more projects (\(have) of \(sections))") { limit += ChatsPage.first } }
        }
    }
    private func entries(_ a: Answer) -> [Entry] {
        // What's at work stands at the top, so it isn't listed a second time below.
        let above: Set<String> = filtered ? [] : Set(store.l.sessions.list.filter { $0.kind.str == "chat" }.map { $0["id"].str })
        func below(_ list: [JSON]) -> [JSON] { above.isEmpty ? list : list.filter { !above.contains($0["id"].str) } }
        var out: [Entry] = []
        // The next chats come by themselves shortly before you reach the end of those that are here.
        func add(_ list: [JSON], _ next: Next?) { for (i, c) in list.enumerated() { out.append(.chat(c, i >= list.count - 12 ? next : nil)) } }
        if let places = a.places {
            for g in places {
                let key = g.key.str, all = g.chats.list, chats = below(all), count = g.count.int - all.count + chats.count, open = opened[key] != nil
                if count <= 0 { continue }
                out.append(.place(g, count))
                let next: Next? = open && count > chats.count ? .place(key, chats.count + ChatsPage.step) : nil
                add(chats, next)
                if let next { out.append(.more(next, chats.count, count)) }
                if count > (open ? g.few.int : chats.count) { out.append(.all(g, open, count)) }
            }
            return out
        }
        let here = a.data.chats.list, all = total(a.data), next: Next? = all > here.count ? .page(here.count + ChatsPage.step) : nil
        if by == "time" { add(below(here), next) } else {
            var names: [String] = [], groups: [String: [JSON]] = [:]
            for c in below(here) { let n = Words.sources[c.source.str] ?? Words.name(c.provider.str); if groups[n] == nil { names.append(n) }; groups[n, default: []].append(c) }
            for n in names { out.append(.app(n)); add(groups[n] ?? [], n == names.last ? next : nil) }
        }
        if let next { out.append(.more(next, here.count, all)) }
        return out
    }
    @ViewBuilder private func entry(_ e: Entry, _ s: SidesState, _ scroll: ScrollViewProxy) -> some View {
        switch e {
        case .app(let name): Text(name).font(.system(size: 12.5, weight: .semibold)).quiet().padding(.horizontal, 12).padding(.top, 14).padding(.bottom, 6).accessibilityAddTraits(.isHeader)
        case .place(let g, let count): PlaceName(g: g, count: count)
        case .chat(let c, let next): ChatRow(c: c, s: s) { wanted = Wanted(page: $0, chat: c) }.onAppear { if let next { more(next) } }
        case .more(let next, let have, let total): wide("Show more (\(have) of \(total))") { more(next, asked: true) }.onAppear { more(next) }
        case .all(let g, let open, let count):
            let title: String = open ? "Show fewer" : "Show all \(count)"
            Button(title) { if open { fewer(g.key.str, scroll) } else { opened[g.key.str] = ChatsPage.step } }.buttonStyle(.wordy).font(.system(size: 13, weight: .medium))
                .accessibilityLabel("\(title) chats in \(g.name.has ? g.name.str : "this section")").frame(height: 28).padding(.leading, 67).padding(.bottom, 4)
        }
    }
    private func wide(_ title: String, _ run: @escaping () -> Void) -> some View { Button(title, action: run).buttonStyle(.wordy).fontWeight(.medium).monospacedDigit().frame(maxWidth: .infinity).padding(.vertical, 14) }
    /// While an answer is on its way, scrolling doesn't ask again.
    private func more(_ next: Next, asked byHand: Bool = false) {
        guard byHand || last?.ask == ask else { return }
        switch next { case .page(let n): limit = n; case .place(let key, let n): opened[key] = n }
    }
    /// With fewer chats the page gets shorter, and the section you were in stays in sight.
    private func fewer(_ key: String, _ scroll: ScrollViewProxy) { opened[key] = nil; Task { try? await Task.sleep(for: .milliseconds(30)); withAnimation(.smooth(duration: 0.35)) { scroll.scrollTo("t\(key)") } } }

    // ---- Nothing there ----
    private var why: String {
        if !find.isEmpty { return "No chat contains “\(find)”." }
        if !label.isEmpty, show.isEmpty, ai.isEmpty, kind.isEmpty { return "No chat has this label yet. Right-click one to give it the label." }
        switch show {
        case "waiting": return "No chat is waiting for you."
        case "working": return "Nothing is running right now."
        case "done": return "Chats you mark as done show up here."
        default: return ai == "duet" ? "No chats from Duet yet. It can send them here by itself." : kind == "regular" ? "No regular chats yet. They come in with an export." : "No chats here yet."
        }
    }
    private var nothing: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(why).quiet().fixedSize(horizontal: false, vertical: true)
            if ai == "duet" || kind == "regular", show.isEmpty, find.isEmpty { Button(ai == "duet" ? "Set it up" : "Bring them in") { store.go(.settings, "sync", ai.isEmpty ? [:] : ["ai": ai]) }.buttonStyle(.wordy) }
            Button("Show all chats") { search = ""; find = ""; ai = ""; kind = ""; label = ""; show = "" }.buttonStyle(.wordy)
        }.padding(.horizontal, 18).padding(.vertical, 8)
    }
    private var unconnected: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Chats from Claude Code, Claude Cowork, Codex, Antigravity and Grok Build appear by themselves. You can connect the websites and your phone too.").quiet().fixedSize(horizontal: false, vertical: true)
            Button("Connect the websites") { store.go(.settings, "sync") }.buttonStyle(.wordy)
        }.padding(.horizontal, 18).padding(.vertical, 8)
    }
}

// ---- Headings ----
/// A heading in the list, with a number at the end.
private struct Heading<Name: View>: View {
    let count: Int; @ViewBuilder let name: Name
    var body: some View { HStack(spacing: 10) { name; Spacer(minLength: 0); Text(String(count)).font(.system(size: 12.5)).monospacedDigit().quiet().accessibilityHidden(true) }.font(.system(size: 14, weight: .semibold)).padding(.leading, 18).padding(.trailing, 12).padding(.top, 16).padding(.bottom, 5) }
}
/// A repository, a folder, or a project on a website. If it's one of your projects, its name leads there.
private struct PlaceName: View {
    let g: JSON, count: Int
    private func soft(_ s: String) -> Text { Text(s).fontWeight(.regular).foregroundStyle(Look.ink2) }
    private var name: Text {
        let web = Words.names[g.kind.str] != nil, owner = g.owner.str, text = Text(g.name.has ? g.name.str : "No project")
        return owner.isEmpty ? text : web ? text + soft(", \(owner)") : soft("\(owner)/") + text
    }
    var body: some View {
        let spoken = "\(g.name.has ? g.name.str : "No project"), \(Words.plural(count, "chat"))"
        Heading(count: count) {
            if g.project.has { Button { Store.shared.go(.projects, g.project.str) } label: { HStack(spacing: 4) { name.lineLimit(1); Image(systemName: "chevron.right").font(.system(size: 10.5, weight: .bold)).foregroundStyle(Look.ink3) }.contentShape(Rectangle()) }.buttonStyle(.plain).accessibilityLabel(spoken).accessibilityAddTraits(.isHeader) }
            else { name.lineLimit(1).accessibilityLabel(spoken).accessibilityAddTraits(.isHeader) }
        }
    }
}
/// Everything that's being worked on right now, chats and groups, with what each is doing.
private struct AtWork: View {
    let s: SidesState
    @Environment(Store.self) private var store
    var body: some View {
        let list = store.l.sessions.list
        if !list.isEmpty {
            VStack(spacing: 2) {
                Heading(count: store.l.working.int) { Text("Working now").lineLimit(1).accessibilityLabel("Working now, \(store.l.working.int)").accessibilityAddTraits(.isHeader) }
                ForEach(list) { w in row(w) }
            }.animation(.spring(duration: 0.45), value: list.map(\.id)).accessibilityElement(children: .contain).accessibilityLabel("Working now")
        }
    }
    private func row(_ w: JSON) -> some View {
        let ai = w.providers[0].string ?? "claude", who = w.kind.str == "group" ? "Group" : Words.sources[w.source.str] ?? Words.name(ai), doing = w.doing.has ? w.doing.str : "Working"
        return Row(s: s, route: w.route, title: w.title.str, who: who, rest: w.detail.has ? ", \(w.detail.str)" : "", said: doing, note: w.tasks.has ? "\(w.tasks.done.int) of \(w.tasks.total.int) steps" : "") { SessionFace(s: w, size: 38) } below: { on in
            HStack(alignment: .top, spacing: 6) { Dots(ai: on ? "mac" : ai).padding(.top, 2); Text(doing).lineLimit(2) }
        }
    }
}

// ---- Rows ----
/// What was said last, without its signs. It's worked out once for each text, because rows come and go while you scroll.
private enum Short {
    private static let kept: NSCache<NSString, NSString> = { let c = NSCache<NSString, NSString>(); c.countLimit = 4000; return c }()
    static func of(_ s: String) -> String {
        if let k = kept.object(forKey: s as NSString) { return k as String }
        let t = String(Mark.plain(s).prefix(400)); kept.setObject(t as NSString, forKey: s as NSString); return t
    }
}
private struct ChatRow: View {
    let c: JSON, s: SidesState; let want: (More.Page) -> Void
    private var text: String {
        if c.status.str == "working" { return c.tasks.has ? "\(c.tasks.done.int) of \(c.tasks.total.int) steps done" : "Working" }
        if c.again.has { return Pause.line(c.again) }
        let said = Short.of(c.lastText.str); return c.lastRole.str == "user" ? "You: \(said)" : said
    }
    var body: some View {
        let face = Words.face(c), home = Words.home(c), working = c.status.str == "working", done = c.status.str == "done", text = self.text, route = Route.chat(c["id"].str)
        let draft: String? = s.isCurrent(route) || s.isBeside(route) ? nil : Drafts.shared.line("chat-\(c["id"].str)")
        Row(s: s, route: route, title: c.title.str, who: Words.sources[c.source.str] ?? Words.name(c.provider.str), rest: home.isEmpty ? "" : ", \(home)", said: (draft.map { "Draft: \($0). " } ?? "") + (done ? "Done. \(text)" : text), at: c.updatedAt.date, new: c.unread.isTrue, linked: c.linked.isTrue, glow: Look.ai(face), chat: c, want: want) { Avatar(ai: face, size: 38) } below: { on in
            // Every row is two lines high, so the list doesn't jump while you scroll through thousands of them.
            if let draft, !working { DraftLine(text: draft).lineLimit(2, reservesSpace: true) }
            else if working { HStack(alignment: .top, spacing: 6) { Dots(ai: on ? "mac" : face).padding(.top, 2); Text(text) }.lineLimit(2, reservesSpace: true) }
            else { (done ? Text(Image(systemName: "checkmark")).fontWeight(.semibold) + Text(verbatim: " " + text) : Text(verbatim: text)).lineLimit(2, reservesSpace: true) }
        }
    }
}
/// A face, a title with a time at its end, where it's from, and what was said last. It opens on the side you're in, and you can drag it onto one.
private struct Row<Face: View, Below: View>: View {
    let s: SidesState, route: Route, title: String, who: String, rest: String, said: String
    var at: Date?, note = "", new = false, linked = false, glow = Color.clear, chat = JSON.null, want: (More.Page) -> Void = { _ in }
    @ViewBuilder let face: Face
    @ViewBuilder let below: (Bool) -> Below
    var body: some View {
        let on = s.isCurrent(route), beside = s.isBeside(route)
        Button { s.open(route) } label: { inside(on) }.buttonStyle(Sided(current: on, beside: beside))
            .accessibilityLabel(spoken(beside)).accessibilityAddTraits(on ? .isSelected : []).modifier(Dragged(on: s.wide, hash: route.hash, title: title, chat: chat, want: want)).lit(at, on ? Color.clear : glow)
    }
    private func inside(_ on: Bool) -> some View {
        let ink: Color = on ? .white : Look.ink, soft: Color = on ? .white : Look.ink2
        return HStack(spacing: 11) {
            face
            VStack(alignment: .leading, spacing: 1) {
                HStack(alignment: .firstTextBaseline, spacing: 8) { Text(title).fontWeight(.semibold).lineLimit(1).foregroundStyle(ink); LabelDots(ids: chat.labels.list); if linked { Image(systemName: "arrow.left.arrow.right").font(.system(size: 9.5, weight: .bold)).help("Connected both ways. What you write here goes into the real chat at chatgpt.com.") }; Spacer(minLength: 0); Bell(at: chat.remind, on: on); end.font(.system(size: 12)).monospacedDigit().lineLimit(1).fixedSize() }
                (Text(who).fontWeight(.medium).foregroundStyle(ink) + Text(rest)).font(.system(size: 11.5)).lineLimit(1)
                below(on).font(.system(size: 12.5)).multilineTextAlignment(.leading)
            }.foregroundStyle(soft).frame(maxWidth: .infinity, alignment: .leading)
        }.padding(.leading, 18).padding(.trailing, 12).padding(.vertical, 8)
            .overlay(alignment: .leading) { Circle().fill(on ? Color.white : Look.blueText).frame(width: 8, height: 8).scaleEffect(new ? 1 : 0).animation(.spring(duration: 0.4), value: new).padding(.leading, 5) }
    }
    @ViewBuilder private var end: some View { if let at { TimelineView(.everyMinute) { _ in Text(Words.ago(at)) } } else if !note.isEmpty { Text(note) } }
    private func spoken(_ beside: Bool) -> String {
        let parts: [String] = [title, at == nil ? note : Words.ago(at), who + rest, beside ? "Open on the other side" : "", new ? "New" : "", linked ? "Connected both ways" : "", LabelDots.names(chat.labels.list), chat.remind.at.date.map { "Reminder \(Words.atTime($0))" } ?? "", said]
        return parts.filter { !$0.isEmpty }.joined(separator: ", ")
    }
}
/// A row can be dragged onto a side, and a right click opens it in a window of its own.
struct Dragged: ViewModifier {
    let on: Bool, hash: String, title: String; var chat = JSON.null, room = false, want: (More.Page) -> Void = { _ in }
    func body(content: Content) -> some View { row(content).contextMenu { if chat.has { RowItems(c: chat, room: room, show: want) }; OpenApart(hash: hash) } }
    @ViewBuilder private func row(_ content: Content) -> some View {
        if on { content.draggable(hash) { Text(title).fontWeight(.medium).lineLimit(1).foregroundStyle(Look.ink).padding(.horizontal, 14).padding(.vertical, 8).background(Look.face1, in: Capsule()) } } else { content }
    }
}
