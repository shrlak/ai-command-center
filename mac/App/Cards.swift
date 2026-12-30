// Flashcards that an AI makes from a chat or an answer, and learning them: what you know comes back later, what you don't comes back soon.
import SwiftUI

/// Who makes the cards, and how many.
struct CardsMaker: View {
    let spot: Spot, message: Any?
    @Environment(\.dismiss) private var dismiss
    @Environment(Store.self) private var store
    @State private var ai = ""
    @State private var count = 15
    @State private var busy = false
    @State private var error: String?
    private static let sizes = [10, 15, 25, 40]
    var body: some View {
        let ready = Store.order.filter(store.isReady)
        Paper(title: "Make flashcards") {
            Text(message == nil ? "From everything in “\(spot.title)”. You can change the cards afterwards." : "From this answer. You can change the cards afterwards.").quiet().fixedSize(horizontal: false, vertical: true)
            if ready.isEmpty { ErrorText("None of the AIs is ready. Set one up in Settings first.") } else { Named("Made by") { OneOf(label: "Made by", ais: ready, value: ai, faces: true) { ai = $0 } } }
            Named("About how many") { Segments("About how many", count, CardsMaker.sizes.map { Choice($0, "\($0)") }) { count = $0 } }
            if let error { ErrorText(error) }
        } foot: { Buttons(action: busy ? "Starting" : "Make cards", busy: busy || ready.isEmpty) { await make() } }
        .onAppear { ai = Words.roomiest(store.l.limits).map(\.ai).flatMap { ready.contains($0) ? $0 : nil } ?? ready.first ?? "" }
    }
    private func make() async {
        busy = true; error = nil; var b: [String: Any] = ["id": spot.key, "provider": ai, "count": count]; if let message { b["message"] = message }
        do { try await API.call("cards/make", b); dismiss(); store.toast("\(Words.name(ai)) is making the cards.", action: "Open") { store.go(.chats, "cards") } } catch { self.error = error.localizedDescription; busy = false }
    }
}

/// All decks, and what's due today.
struct CardsPage: View {
    @Environment(Store.self) private var store
    @Environment(\.room) private var room
    @State private var feed = Feed("cards")
    /// The deck you're learning. "": everything that's due.
    @State private var learning: String?
    @State private var open: Deck?
    private struct Deck: Identifiable { let id: String, title: String }
    var body: some View {
        let back: (() -> Void)? = room <= 830 ? { store.go(.chats) } : nil
        ZStack {
            if let l = learning { Learn(deck: l) { learning = nil }.id(l).transition(.opacity) } else {
                VStack(spacing: 0) {
                    let due = feed.data?.due.int ?? 0
                    ThreadHead(back: back, backName: "All chats") { Text("Flashcards").font(.system(size: 15.5, weight: .semibold)).accessibilityAddTraits(.isHeader) } tools: { if due > 0 { Button("Learn \(Words.plural(due, "card"))") { learning = "" }.buttonStyle(.primary) } }
                    if let d = feed.data { if d.decks.list.isEmpty { Empty(icon: "rectangle.on.rectangle.angled", title: "Learn from your chats", text: "Open a chat, choose “Make flashcards” in its menu, and an AI writes the cards for you.") { EmptyView() } } else { decks(d.decks.list) } }
                    else { Group { if let e = feed.error { Failed(error: e, retry: feed.load) } else { Waiting(rows: 3) } }.padding(20).frame(maxWidth: 760, maxHeight: .infinity, alignment: .topLeading).frame(maxWidth: .infinity) }
                }
            }
        }.animation(.smooth(duration: 0.3), value: learning).task { await feed.follow("cards") }
        .onChange(of: store.route.query["deck"], initial: true) { if store.route.id == "cards", let d = store.route.query["deck"] { learning = d; store.route.query["deck"] = nil } }.sheet(item: $open) { DeckView(id: $0.id, title: $0.title) }
    }
    private func decks(_ all: [JSON]) -> some View {
        ScrollView { VStack(spacing: 12) { ForEach(all) { d in row(d) } }.padding(20).frame(maxWidth: 760).frame(maxWidth: .infinity).animation(.spring(duration: 0.4), value: all.map(\.id)) }
    }
    private func row(_ d: JSON) -> some View {
        let id = d["id"].any, due = d.due.int, making = d.state.str == "making", failed = d.state.str == "failed"
        return HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 3) {
                Text(d.title.str).fontWeight(.semibold).lineLimit(2)
                if making { HStack(spacing: 7) { ProgressView().controlSize(.mini); Text("The cards are being written.") }.font(.system(size: 12.5)).quiet() }
                else if failed { ErrorText(d.error.has ? d.error.str : "The cards couldn’t be made.") }
                else { Text(Words.plural(d["count"].int, "card") + (due > 0 ? ", \(due) to learn now" : ", all learned for now")).font(.system(size: 12.5)).monospacedDigit().foregroundStyle(due > 0 ? Look.blueText : Look.ink2) }
                if d.sourceHash.has, let r = Route(d.sourceHash.str) { Button(d.sourceTitle.has ? "From “\(d.sourceTitle.str)”" : "Open the chat") { store.go(r) }.buttonStyle(.wordy).font(.system(size: 12.5)).lineLimit(1) }
            }.frame(maxWidth: .infinity, alignment: .leading)
            if failed { Button("Try again") { store.call("cards/retry", ["id": id]) }.buttonStyle(.pill) }
            else if !making { Button(due > 0 ? "Learn" : "Practice") { learning = "\(id)" }.buttonStyle(.pill) }
            Menu {
                if !making, !failed { Button("Change the cards…") { open = Deck(id: "\(id)", title: d.title.str) }; Button("Save for Anki…") { export("\(id)") }; Divider() }
                Button("Delete deck") { remove(d) }
            } label: { Image(systemName: "ellipsis").font(.system(size: 14, weight: .medium)).foregroundStyle(Look.ink2).frame(width: 28, height: 28).contentShape(Circle()) }.menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize().accessibilityLabel("More for \(d.title.str)")
        }.padding(.horizontal, 18).padding(.vertical, 14).plate(22).accessibilityElement(children: .contain)
    }
    private func export(_ id: String) { Task { await store.attempt { let r = try await API.call(API.path("cards/export", ["deck": id])); Save.text(r.name.str, r.text.str) } } }
    private func remove(_ d: JSON) { Task { await store.attempt { let r = try await API.call("decks/delete", ["id": d["id"].any]); store.toast("Deck deleted.", action: "Undo") { store.call("decks/restore", r.any as? [String: Any] ?? [:]) } } } }
}

/// One card after the other. Space turns it over, 1 to 4 say how well you knew it.
private struct Learn: View {
    let deck: String, close: () -> Void
    @Environment(Store.self) private var store
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var line: [JSON]?
    @State private var turned = false
    /// Cards you went through, without those that come again right away.
    @State private var known = 0
    @State private var total = 0
    @State private var step = 0
    /// Those start from the beginning, so the times that came along with them no longer hold.
    @State private var again: Set<String> = []
    @State private var error: String?
    @FocusState private var on: Bool
    private static let ways: [(how: String, name: String)] = [("again", "Again"), ("hard", "Hard"), ("good", "Good"), ("easy", "Easy")]
    var body: some View {
        VStack(spacing: 0) {
            ThreadHead(back: close, backName: "All decks") { Text(total > 0 ? "\(min(known + 1, total)) of \(total)" : "Flashcards").font(.system(size: 15.5, weight: .semibold)).monospacedDigit().accessibilityAddTraits(.isHeader) } tools: { EmptyView() }
            if let c = line?.first { card(c) }
            else if line != nil { Empty(icon: "checkmark.circle", title: "Done for now", text: known > 0 ? "You went through \(Words.plural(known, "card")). Each one comes back when it’s time to look at it again." : "There’s nothing to learn in here.") { Button("Back to the decks", action: close).buttonStyle(.pill) } }
            else if let error { Failed(error: error, retry: load).padding(20) } else { Waiting(rows: 3).padding(20) }
        }
        .focusable().focused($on).focusEffectDisabled().onAppear { on = true }.task { await load() }
        .onKeyPress(.space) { turn(); return .handled }
        .onKeyPress(characters: CharacterSet(charactersIn: "1234")) { k in guard turned, let n = Int(k.characters), let c = line?.first else { return .ignored }; rate(c, Learn.ways[n - 1].how); return .handled }
        .onKeyPress(.escape) { close(); return .handled }
    }
    private func card(_ c: JSON) -> some View {
        VStack(spacing: 22) {
            Button(action: turn) {
                ZStack {
                    side(c.front.str, "Question").opacity(turned ? 0 : 1).rotation3DEffect(.degrees(turned && !still ? 180 : 0), axis: (0, 1, 0), perspective: 0.4)
                    side(c.back.str, "Answer").opacity(turned ? 1 : 0).rotation3DEffect(.degrees(turned || still ? 0 : -180), axis: (0, 1, 0), perspective: 0.4)
                }
            }.buttonStyle(.plain).frame(maxWidth: 620, maxHeight: 380).accessibilityLabel(turned ? "Answer: \(Mark.plain(c.back.str))" : "Question: \(Mark.plain(c.front.str))").accessibilityHint("Turns the card over")
            if turned { HStack(spacing: 8) { ForEach(Array(Learn.ways.enumerated()), id: \.offset) { i, w in Button { rate(c, w.how) } label: { HStack(spacing: 7) { Text(w.name); if !again.contains(c.id) { Text(Learn.wait(c.next[w.how].double)).font(.system(size: 11.5)).monospacedDigit().quiet() } } }.buttonStyle(.pill).help(again.contains(c.id) ? "Key \(i + 1)" : "Comes back in \(Learn.wait(c.next[w.how].double)). Key \(i + 1)") } }.transition(.opacity) }
            else { Button("Show answer", action: turn).buttonStyle(.primary) }
        }.padding(24).frame(maxWidth: .infinity, maxHeight: .infinity).id("\(c.id) \(step)").transition(.asymmetric(insertion: .move(edge: .trailing).combined(with: .opacity), removal: .move(edge: .leading).combined(with: .opacity)))
    }
    /// "10 min", "6 h", "4 days"
    private static func wait(_ ms: Double?) -> String { guard let ms else { return "" }; let m = ms / 60_000; return m < 60 ? "\(max(1, Int(m.rounded()))) min" : m < 1440 ? "\(Int((m / 60).rounded())) h" : m < 43_200 ? Words.plural(Int((m / 1440).rounded()), "day") : Words.plural(Int((m / 43_200).rounded()), "month") }
    private func side(_ text: String, _ name: String) -> some View {
        VStack(spacing: 0) { Text(name).font(.system(size: 12, weight: .medium)).quiet().padding(.top, 18); ScrollView { Markdown(text: text, size: 17).frame(maxWidth: .infinity).padding(.horizontal, 28).padding(.vertical, 16) }.scrollBounceBehavior(.basedOnSize).defaultScrollAnchor(.center, for: .alignment) }.frame(maxWidth: .infinity, maxHeight: .infinity).plate(26).contentShape(Rectangle())
    }
    private func turn() { withAnimation(still ? .easeOut(duration: 0.15) : .spring(duration: 0.45, bounce: 0.12)) { turned.toggle() } }
    private func load() async {
        do {
            let r = try await API.call(API.path("cards/deck", ["id": deck.isEmpty ? "due" : deck])), all = r.cards.list, due = all.filter(\.due.isTrue)
            line = due.isEmpty && !deck.isEmpty ? all.shuffled() : due; total = line?.count ?? 0; error = nil
        } catch { self.error = error.localizedDescription }
    }
    private func rate(_ c: JSON, _ how: String) {
        Task { await store.attempt { try await API.call("cards/rate", ["id": c["id"].any, "how": how]) } }
        withAnimation(.smooth(duration: 0.3)) { turned = false; line?.removeFirst(); step += 1; if how == "again" { line?.append(c); again.insert(c.id) } else { known += 1 } }
    }
}

/// The cards of a deck, to correct, add and remove.
private struct DeckView: View {
    let id: String; @State var title: String
    @Environment(\.dismiss) private var dismiss
    @State private var feed = Feed("cards")
    @State private var front = ""
    @State private var back = ""
    var body: some View {
        Paper(title: "Change the cards", wide: true) {
            Named("Name") { Saved("", title) { t in if !t.isEmpty { Store.shared.call("decks/rename", ["id": deck, "title": t]) } } }
            if let e = feed.error { ErrorText(e) }
            ForEach(feed.data?.cards.list ?? []) { c in
                HStack(alignment: .top, spacing: 10) {
                    Saved("Question", c.front.str) { t in save(c, t, c.back.str) }.frame(maxWidth: .infinity); Saved("Answer", c.back.str) { t in save(c, c.front.str, t) }.frame(maxWidth: .infinity)
                    Button { remove(c) } label: { Image(systemName: "trash") }.buttonStyle(Round(size: 28)).help("Delete card").accessibilityLabel("Delete card")
                }
            }
            HStack(alignment: .bottom, spacing: 10) { Named("New question") { TextField("", text: $front, axis: .vertical).lineLimit(1...4).field() }; Named("Answer") { TextField("", text: $back, axis: .vertical).lineLimit(1...4).field() }; Button { add() } label: { Image(systemName: "plus") }.buttonStyle(Round(size: 28, on: true)).padding(.bottom, 2).disabled(front.isEmpty || back.isEmpty).help("Add card").accessibilityLabel("Add card") }
        } foot: { Button("Done") { dismiss() }.buttonStyle(.primary).keyboardShortcut(.defaultAction) }
        .task { await feed.follow(API.path("cards/deck", ["id": id])) }
    }
    private var deck: Any { Int(id) ?? id }
    private func save(_ c: JSON, _ f: String, _ b: String) { guard !f.isEmpty, !b.isEmpty else { return }; Store.shared.call("cards/edit", ["id": c["id"].any, "deck": deck, "front": f, "back": b]) }
    private func add() { Store.shared.call("cards/edit", ["deck": deck, "front": front, "back": back]); front = ""; back = "" }
    private func remove(_ c: JSON) { Task { await Store.shared.attempt { let r = try await API.call("cards/delete", ["id": c["id"].any]); Store.shared.toast("Card deleted.", action: "Undo") { Store.shared.call("cards/restore", ["row": r.any]) } } } }
}
