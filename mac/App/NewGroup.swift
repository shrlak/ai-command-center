// A new group, laid out like a new message: who takes part, how they work, when it starts, and what they may open.
import SwiftUI

/// One AI's place in a group: its part in the talk, and the model it uses there.
struct Seat: Identifiable, Equatable {
    var provider: String, role: String, roleName: String, instructions: String, model: String, level: String
    var id: String { provider }
    init(_ j: JSON) { provider = j.provider.str; role = j.role.str; roleName = j.roleName.str; instructions = j.instructions.str; model = j.model.str; level = j.level.str }
    private static let usual = ["claude": "planner", "chatgpt": "builder", "gemini": "critic", "duet": "editor"]
    static func blank(_ ai: String) -> Seat { Seat(.object(["provider": .string(ai), "role": .string(usual[ai] ?? "researcher")])) }
    var body: [String: Any] { ["provider": provider, "role": role, "roleName": roleName, "instructions": instructions, "model": model, "level": level] }

    /// Its part in one or two words, for a token or a line.
    var part: String { role == "custom" ? (roleName.isEmpty ? "Own role" : roleName) : Store.shared.s.roles[role].name.str }
    /// For the menu with its models.
    var who: Who { Who(ai: provider, picked: .object(["model": .string(model), "level": .string(level)])) }
    /// The same seat after a choice in that menu.
    func with(_ choice: [String: String]) -> Seat { var s = self; s.model = choice["model"] ?? model; s.level = choice["level"] ?? level; return s }
    /// Those that can write the final answer and change files. Duet only talks, and it picks its model itself.
    static func able(_ seats: [Seat]) -> [Seat] { let a = seats.filter { $0.provider != "duet" }; return a.isEmpty ? seats : a }
    /// The parts to choose from, in the order the engine has them.
    static var roles: [(id: String, name: String)] {
        let all = Store.shared.s.roles.fields, order = ["planner", "builder", "critic", "researcher", "designer", "editor"], more = all.keys.filter { !order.contains($0) }.sorted()
        var out: [(id: String, name: String)] = []
        for k in order + more { if let r = all[k] { out.append((id: k, name: r.name.str)) } }
        out.append((id: "custom", name: "Own role")); return out
    }
}

/// An AI in a group and what it's there for. plain: in a new group, where the models have a row of their own.
struct SeatEditor: View {
    private let seat: Seat
    private let plain: Bool
    private let onChange: (Seat) -> Void
    private let onRemove: (() -> Void)?
    @Environment(Store.self) private var store
    @State private var more: Bool
    init(seat: Seat, plain: Bool = false, onChange: @escaping (Seat) -> Void, onRemove: (() -> Void)? = nil) { self.seat = seat; self.plain = plain; self.onChange = onChange; self.onRemove = onRemove; _more = State(initialValue: plain) }
    private func change(_ f: (inout Seat) -> Void) { var s = seat; f(&s); onChange(s) }
    var body: some View {
        let own = seat.role == "custom", name = Words.name(seat.provider)
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 9) {
                Avatar(ai: seat.provider, size: 30).accessibilityHidden(true); Text(name).fontWeight(.semibold); Spacer(minLength: 6)
                Pop("Role of \(name)", seat.role, Seat.roles) { r in change { $0.role = r }; if r == "custom" { withAnimation(.snappy) { more = true } } }
            }
            if !own { Text(store.s.roles[seat.role].text.str).font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true) }
            if !plain, seat.provider != "duet" { HStack { Text("Model").font(.system(size: 13, weight: .medium)); Spacer(minLength: 6); ModelMenu(who: [seat.who], field: true) { _, choice in onChange(seat.with(choice)) } } }
            if more {
                if own { Named("Role name") { SeatField(placeholder: "Statistician", value: seat.roleName, limit: 40, live: plain) { t in change { $0.roleName = t } } } }
                Named("Extra instructions") { SeatField(placeholder: "Always check the units.", value: seat.instructions, lines: 3, live: plain) { t in change { $0.instructions = t } } }
            }
            if !plain || onRemove != nil {
                HStack {
                    if !plain { Button(more ? "Show less" : "Instructions") { withAnimation(.snappy(duration: 0.25)) { more.toggle() } }.buttonStyle(.wordy).accessibilityValue(more ? "Open" : "Closed") }
                    Spacer(minLength: 6)
                    if let onRemove { Button("Remove", action: onRemove).buttonStyle(.danger).accessibilityLabel("Remove \(name)") }
                }
            }
        }.padding(12).background(Look.fill, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}
/// live: every letter counts at once, because nothing is sent yet. Otherwise it's kept when you leave the field.
private struct SeatField: View {
    let placeholder: String, value: String; var lines = 1, limit = Int.max, live = false; let save: (String) -> Void
    @State private var text = ""
    var body: some View {
        if live {
            TextField(placeholder, text: $text, prompt: hint(placeholder), axis: lines > 1 ? .vertical : .horizontal).lineLimit(lines...max(lines, lines * 3)).field()
                .onAppear { text = value }.onChange(of: text) { if text.count > limit { text = String(text.prefix(limit)) } else if text != value { save(text) } }
        } else { Saved(placeholder, value, lines: lines) { t in save(String(t.prefix(limit))) } }
    }
}

/// A button for each AI that isn't in the group yet. One that isn't set up shows how first, and can join from there.
/// token: drawn as an empty token, for the line of a new message.
struct Join: View {
    private let seats: [String]
    private let token: Bool
    private let onJoin: (String) -> Void
    @Environment(Store.self) private var store
    init(seats: [String], token: Bool = false, onJoin: @escaping (String) -> Void) { self.seats = seats; self.token = token; self.onJoin = onJoin }
    fileprivate static let guests = ["duet"]
    fileprivate static func ready(_ ai: String, _ s: JSON) -> Bool { ["ready", "checking"].contains((guests.contains(ai) ? s.guests[ai] : s.providers[ai]).status.state.str) }
    var body: some View {
        let all: [String] = Store.order.filter { store.ai($0).here.isTrue } + Join.guests
        ForEach(all.filter { !seats.contains($0) }, id: \.self) { a in JoinButton(ai: a, token: token) { onJoin(a) } }
    }
}
private struct JoinButton: View {
    let ai: String, token: Bool, onJoin: () -> Void
    @Environment(Store.self) private var store
    @State private var asking = false
    @State private var joins = false
    var body: some View {
        look.sheet(isPresented: $asking, onDismiss: { if joins { joins = false; onJoin() } }) { JoinSheet(ai: ai) { joins = true } }
    }
    private func tap() { if Join.guests.contains(ai), !Join.ready(ai, store.s) { asking = true } else { onJoin() } }
    @ViewBuilder private var look: some View {
        if token {
            Button { tap() } label: { HStack(spacing: 4) { Image(systemName: "plus").font(.system(size: 10.5, weight: .bold)); Text(Words.name(ai)).fontWeight(.medium) }.foregroundStyle(Look.blueText).padding(.leading, 9).padding(.trailing, 13).frame(height: 30).overlay { Capsule(style: .circular).strokeBorder(Look.fill2, lineWidth: 1) }.contentShape(Capsule()) }.buttonStyle(.plain).fixedSize()
        } else { Button { tap() } label: { Label(Words.name(ai), systemImage: "plus").labelStyle(Tight()) }.buttonStyle(.pill) }
    }
}
private struct JoinSheet: View {
    let ai: String, onJoin: () -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(Store.self) private var store
    var body: some View {
        Paper(title: "Set up \(Words.name(ai))") { Inset { SetUp(ai: ai, auto: true) } } foot: {
            Button("Not now") { dismiss() }.buttonStyle(.pill)
            Button("Add \(Words.name(ai))") { onJoin(); dismiss() }.buttonStyle(.primary).disabled(!Join.ready(ai, store.s)).keyboardShortcut(.defaultAction)
        }
    }
}

struct NewGroup: View {
    private let query: [String: String]
    init(query: [String: String]) { self.query = query }
    // A chat with another AI, or one for later, starts over.
    var body: some View { NewDraft(query: query).id(["with", "later", "queue", "save", "course"].map { query[$0] ?? "" }.joined(separator: " ")) }
}

private struct NewDraft: View {
    let query: [String: String]
    @Environment(Store.self) private var store
    @Environment(\.room) private var room
    @State private var changed: [Seat]?
    @State private var leader: String?
    @State private var edit: String?
    @State private var mode: String
    @State private var later: When?
    /// now, queue, later, or save: only kept, to start it whenever you like.
    @State private var start: String
    /// Whoever has the most left works on it alone.
    @State private var most = false
    @State private var context: [JSON] = []
    @State private var chosen: [JSON]?
    @State private var opening = false
    @State private var picking = false
    @State private var width: CGFloat = 800
    @State private var extras = Feed("extras", "settings")
    init(query: [String: String]) { self.query = query; _mode = State(initialValue: query["mode"] == "compare" ? "compare" : "talk"); _later = State(initialValue: query["later"]?.isEmpty == false ? When.soon() : nil); _start = State(initialValue: ["later", "queue", "save"].first { query[$0]?.isEmpty == false } ?? "now") }

    /// The AI of a chat with only one.
    private var alone: String? { let a = query["with"] ?? ""; return a != "you" && Words.names[a] != nil ? a : nil }
    /// Until you change something, it's the group you had last.
    private var seats: [Seat] {
        if let changed { return changed }
        let last = store.s.setup.seats.list.map { Seat($0) }
        if let alone { return [last.first { $0.provider == alone } ?? Seat.blank(alone)] }
        return last
    }
    private var lead: String { let a = Seat.able(seats), wish = leader ?? store.s.setup.lead.str; return (a.first { $0.provider == wish } ?? a.first)?.provider ?? "" }
    private var open: Bool { most && start != "now" }
    private var compare: Bool { mode == "compare" && seats.count > 1 && !open }
    private var single: Bool { alone != nil && seats.count == 1 }
    private var project: JSON { guard let id = query["project"], !id.isEmpty else { return .null }; return store.s.projects.list.first { $0["id"].str == id } ?? .null }
    /// The page of a class or a lab it was started from.
    @State private var course: JSON?
    private var places: [JSON] { chosen ?? (course.map { c in c.places.list + store.s.projects.list.filter { p in c.projects.list.contains { $0["id"] == p["id"] } }.flatMap(Places.of) } ?? Places.of(project)) }
    private var everything: Bool { store.settings.may.str == "all" }
    private var skilled: Bool { store.settings.extras.isTrue && everything }
    private var wide: Bool { width >= 560 }
    private func change(_ s: Seat) { changed = seats.map { $0.provider == s.provider ? s : $0 } }

    var body: some View {
        if !store.s.setup.has || seats.isEmpty { Waiting(rows: 4).padding(24).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading) } else {
            VStack(spacing: 0) {
                head
                ScrollView { VStack(alignment: .leading, spacing: 0) {
                    if !open { members }
                    if !open, let s = seats.first(where: { $0.provider == edit }) { SeatEditor(seat: s, plain: true, onChange: change).id(s.provider).padding(.horizontal, 20).padding(.top, 12).transition(.opacity.combined(with: .offset(y: -8))) }
                    options.padding(.horizontal, 20).padding(.vertical, 4)
                    Text(what).quiet().multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true).frame(maxWidth: 640).frame(maxWidth: .infinity).padding(.horizontal, 24).padding(.vertical, 18)
                } }
                composer
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .task(id: query["chat"]) { if let id = query["chat"], !id.isEmpty, let d = try? await API.call(API.path("chat", ["id": id])), d.chat.has { context = [d.chat] } }
            .task(id: query["course"]) { if let id = query["course"], !id.isEmpty { course = try? await API.call(API.path("course", ["id": id])) } }
            .task(id: skilled) { await extras.follow(skilled ? "extras" : nil) }.modifier(TakesFiles())
        }
    }
    private var head: some View {
        let back: (() -> Void)? = room <= 830 ? { store.go(.groups) } : nil, title: String = start == "later" ? "Schedule a task" : start == "queue" ? "New task for the queue" : start == "save" ? "New saved task" : single ? "New chat with \(Words.name(seats[0].provider))" : "New group"
        return ThreadHead(back: back, backName: "Cancel") { Text(title).font(.system(size: 15.5, weight: .semibold)).lineLimit(1).frame(maxWidth: .infinity).accessibilityAddTraits(.isHeader) } tools: { EmptyView() }
    }
    private var composer: some View {
        let ais = seats.map(\.provider), say = start == "save" ? "What is there to do? Leave blanks like {topic}" : open ? "What is there to do?" : single ? "Message" : "What should they work on?"
        return Composer(placeholder: say, draft: alone.map { "new-\($0)" } ?? "new-group", ais: ais, skills: skilled ? Skills.of(extras.data, ais) : [], files: start != "save", autofocus: true, onSend: send) { EmptyView() }
            .frame(maxWidth: 780).padding(.horizontal, 18).padding(.top, 8).padding(.bottom, 14)
    }

    // ---- Who takes part ----
    private var members: some View {
        HStack(alignment: .top, spacing: 10) {
            Text("To:").quiet().padding(.top, 7)
            Wrap(gap: 6) {
                ForEach(seats) { s in token(s) }
                Join(seats: seats.map(\.provider), token: true) { a in withAnimation(.spring(duration: 0.35)) { changed = seats + [Seat.blank(a)] } }
            }.frame(maxWidth: .infinity, alignment: .leading)
        }.padding(.horizontal, 20).padding(.vertical, 12).overlay(alignment: .bottom) { Divider() }
    }
    private func token(_ s: Seat) -> some View {
        let on = edit == s.provider, name = Words.name(s.provider)
        let remove: (() -> Void)? = seats.count > 1 ? { withAnimation(.spring(duration: 0.35)) { changed = seats.filter { $0.provider != s.provider }; edit = nil } } : nil
        return Token(name: name, note: s.part, on: on, tap: { withAnimation(.spring(duration: 0.35)) { edit = on ? nil : s.provider } }, remove: remove) { Avatar(ai: s.provider, size: 22).accessibilityHidden(true) }
            .accessibilityElement(children: .contain).accessibilityLabel("\(name), \(s.part)").accessibilityValue(on ? "Open" : "Closed").transition(.scale(scale: 0.8).combined(with: .opacity))
    }

    // ---- How it goes ----
    private var options: some View {
        VStack(spacing: 0) {
            if start != "now" { anyone }
            if seats.count > 1, !open { together }
            begins
            if !open, seats.contains(where: { $0.provider != "duet" }) { models }
            openable
            if seats.count > 1, !open, !compare, Seat.able(seats).count > 1 { answer }
            if start == "now" || start == "later" { earlier }
        }
    }
    private var together: some View {
        OptionRow(name: "How they work", text: compare ? "Each one answers alone, next to the others" : "They discuss it and one writes the final answer", wide: wide) {
            Segments("How they work", $mode, [Choice("talk", "Together"), Choice("compare", "Side by side")])
        }
    }
    private var anyone: some View {
        OptionRow(name: "Who works on it", text: most ? "It’s decided when it starts" : "The AIs above", wide: wide) {
            Segments("Who works on it", most ? "most" : "these", [Choice("these", "These AIs"), Choice("most", "Whoever has the most left")]) { v in withAnimation(.spring(duration: 0.35)) { most = v == "most"; edit = nil } }
        }
    }
    private static let starts = ["now": "As soon as you send it", "queue": "When it’s its turn", "later": "This Mac has to be on then", "save": "Whenever you start it, as often as you like"]
    private var begins: some View {
        OptionRow(name: "Start", text: NewDraft.starts[start] ?? "", wide: wide, top: later != nil) {
            VStack(alignment: wide ? .trailing : .leading, spacing: 10) {
                Segments("Start", start, [Choice("now", "Now"), Choice("queue", "Queue"), Choice("later", "Later"), Choice("save", "Only save")]) { v in start = v; later = v == "later" ? later ?? When.soon() : nil }
                if later != nil { WhenPicker(when: Binding { later ?? When.soon() } set: { later = $0 }, end: wide) }
            }
        }
    }
    private var models: some View {
        OptionRow(name: seats.count > 1 ? "Models" : "Model", text: "You can switch any time in the chat", wide: wide) {
            Wrap(gap: 8, end: wide) { ForEach(seats.filter { $0.provider != "duet" }) { s in
                HStack(spacing: 5) { Avatar(ai: s.provider, size: 20).accessibilityHidden(true); ModelMenu(who: [s.who], field: true) { _, choice in change(s.with(choice)) } }
            } }
        }
    }
    private var openable: some View {
        let p = places, text: String = p.isEmpty ? "Folders, GitHub repositories and Cloudflare" : everything ? "They change it without asking" : "They can read it. Nothing changes without your say."
        return OptionRow(name: "What they can open", text: text, wide: wide) {
            Wrap(gap: 6, end: wide) {
                PlaceTokens(places: p, onChange: { n in withAnimation(.spring(duration: 0.35)) { chosen = n } }, onMore: { opening = true })
                Button(p.isEmpty ? "Choose" : "Change") { opening = true }.buttonStyle(.pill).accessibilityLabel(p.isEmpty ? "Choose what they can open" : "Change what they can open")
            }
        }.sheet(isPresented: $opening) { PlacesSheet(places: p) { chosen = $0 } }
    }
    private var answer: some View {
        let able = Seat.able(seats), pick: (String) -> Void = { leader = $0 }
        return OptionRow(name: "Final answer by", text: "", wide: wide) {
            if able.count > 4 { Pop("Final answer by", lead, able.map { (id: $0.provider, name: Words.name($0.provider)) }, pick: pick) } else { Segments("Final answer by", lead, able.map { Choice($0.provider, Words.name($0.provider)) }, pick: pick) }
        }
    }
    private var earlier: some View {
        OptionRow(name: "Earlier chats", text: context.isEmpty ? "Let them read a chat you already had" : "They read these first", wide: wide) {
            Wrap(gap: 6, end: wide) {
                ForEach(context) { c in Token(name: c.title.str, remove: { context.removeAll { $0.id == c.id } }) { Avatar(ai: Words.face(c), size: 22).accessibilityHidden(true) } }
                if context.count < 5 { Button("Choose") { picking = true }.buttonStyle(.pill).accessibilityLabel("Choose an earlier chat") }
            }
        }.sheet(isPresented: $picking) { PickChat(taken: context.map(\.id)) { context.append($0) } }
    }
    /// What happens once you send it, and what it costs.
    private var what: String {
        if open { return "The AI whose plan has the most left when it starts does the work alone." }
        let names = seats.map { Words.name($0.provider) }
        if names.count < 2 { return "\(names.first ?? "It") answers on its own." }
        if compare { return "The same question goes to \(Words.list(names)) at once, so it counts against each of those plans. Nobody sees what the others wrote. Then you go on with the one you like best." }
        var plans: [String] = []
        for s in seats { let p = Words.name(s.provider == "duet" ? "claude" : s.provider); if !plans.contains(p) { plans.append(p) } }
        return "They read each other’s replies and talk for as long as someone has something to add. Then \(Words.name(lead)) writes the final answer. You can stop them or ask for it at any time. Every reply counts against your \(Words.list(plans)) plans."
    }
    private func send(_ text: String, _ files: [String]) async throws {
        if start == "save" {
            // It would come back without them. The box puts your words and files back.
            if !files.isEmpty { throw Trouble("A saved task can’t keep files. Take them out first.") }
            var setup: [String: Any] = ["places": places.map { $0.any }]
            if open { setup["pick"] = "most" } else { setup["seats"] = seats.map { $0.body }; setup["lead"] = lead; if compare { setup["mode"] = "compare" } }
            try await API.call("saved", ["title": String((text.split(whereSeparator: \.isNewline).first.map(String.init) ?? text).prefix(80)), "text": text, "setup": setup]); store.toast("Task saved."); if here { store.go(.groups, "saved") }; return
        }
        var body: [String: Any] = open ? ["pick": "most"] : ["seats": seats.map { $0.body }, "lead": lead]
        body.merge(["places": places.map { $0.any }, "contextChats": context.map { $0["id"].str }, "text": text, "files": files]) { $1 }
        body["projectId"] = chosen == nil && project.has ? project["id"].any : NSNull()
        body["mode"] = compare ? "compare" as Any : NSNull()
        if let later {
            body["when"] = later.body
            try await API.call("schedule", body); store.toast(later.started); if here { store.go(.groups, "scheduled") }; return
        }
        if start == "queue" { try await API.call("queue", body); store.toast("It’s in the queue."); if here { store.go(.groups, "queue") }; return }
        body["one"] = single
        let r = try await API.call("rooms", body), to = Route.group(r["id"].str)
        if let course { _ = try? await API.call("courses/chat", ["id": course["id"].any, "chat": "room:\(r["id"].str)", "how": "added"]) }
        if here { store.go(to) } else { store.toast("The group has started.", action: "Open") { store.go(to) } }
    }
    /// You may have gone to another page while it was being made.
    private var here: Bool { store.route.section == .groups && store.route.id == "new" }
}

/// One line of a new group: what it's about on the left, the choice on the right. In a narrow pane the choice goes below.
private struct OptionRow<End: View>: View {
    let name: String, text: String, wide: Bool; var top = false; @ViewBuilder let end: End
    var body: some View {
        let layout = wide ? AnyLayout(HStackLayout(alignment: top ? .top : .center, spacing: 16)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 9))
        layout {
            AtMost(300) { VStack(alignment: .leading, spacing: 2) { Text(name); if !text.isEmpty { Text(text).font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true) } } }.accessibilityElement(children: .combine)
            end.frame(maxWidth: .infinity, alignment: wide ? .trailing : .leading)
        }.padding(.vertical, 11).frame(minHeight: 58).overlay(alignment: .bottom) { Divider() }
    }
}

/// A sheet with your chats, to pick one that the group reads first.
struct PickChat: View {
    private let taken: [String]
    private let onPick: (JSON) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""
    @State private var focus = 0
    @State private var chats: [JSON]?
    @State private var error: String?
    init(taken: [String], onPick: @escaping (JSON) -> Void) { self.taken = taken; self.onPick = onPick }
    var body: some View {
        let rows = (chats ?? []).filter { !taken.contains($0["id"].str) }
        Paper(title: "Choose a chat") {
            SearchField(placeholder: "Search", text: $search, focus: focus).accessibilityElement(children: .contain).accessibilityLabel("Search chats")
            if let error { ErrorText(error) }
            ScrollView { LazyVStack(spacing: 2) {
                ForEach(rows) { c in
                    Button { onPick(c); dismiss() } label: { HStack(spacing: 12) { Avatar(ai: Words.face(c), size: 34); Text(c.title.str).fontWeight(.semibold).lineLimit(1); Spacer(minLength: 8); Clock(at: c.updatedAt.date) }.padding(.horizontal, 10).padding(.vertical, 7) }.buttonStyle(RowStyle())
                }
                if chats == nil, error == nil { Waiting(rows: 4).padding(10).frame(maxWidth: .infinity, alignment: .leading) }
                if chats != nil, rows.isEmpty { Text(search.isEmpty ? "No chats yet." : "No chat matches “\(search)”.").quiet().padding(.vertical, 18) }
            } }.frame(height: 360).padding(.horizontal, -10)
        } foot: { Button("Cancel") { dismiss() }.buttonStyle(.pill) }
        .onAppear { focus += 1 }.task(id: search) { await find() }
    }
    private func find() async {
        if chats != nil { try? await Task.sleep(for: .milliseconds(120)) }
        if Task.isCancelled { return }
        do { let d = try await API.call(API.path("chats", ["ready": "1", "limit": "30", "search": search])); if !Task.isCancelled { chats = d.chats.list; error = nil } } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
}
