// Ask something new: one AI, or several that talk about it. It can also wait in the queue on your Mac.
import SwiftUI

struct NewQuestion: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @AppStorage("draft-new") private var draft = ""
    @AppStorage("new-ais") private var kept = ""
    @AppStorage("new-side-by-side") private var apart = false
    @State private var chosen: Set<String> = []
    @State private var begun = false
    @State private var sending = false
    @State private var trouble: String?
    @State private var saved = Feed()
    /// A saved task that needs a few words from you before it starts.
    @State private var filling: JSON?
    @FocusState private var focused: Bool

    private var text: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var ais: [String] { store.ready.filter { Words.order.contains($0) } }
    /// In the usual order, and only those that are ready.
    private var seats: [String] { ais.filter { chosen.contains($0) } }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("What do you want to know?", text: $draft, axis: .vertical).lineLimit(4...14).focused($focused)
                } footer: { if let trouble { Label(trouble, systemImage: "exclamationmark.circle").foregroundStyle(Look.red) } }
                Section {
                    if ais.isEmpty { Text(store.about.data == nil ? "Waiting for your Mac." : "No AI is ready. Set one up on your Mac first.").foregroundStyle(.secondary) }
                    ForEach(ais, id: \.self) { ai in choice(ai) }
                } header: { Text("Who answers") }
                if seats.count > 1 {
                    Section {
                        Picker("How they work", selection: $apart) { Text("Together").tag(false); Text("Side by side").tag(true) }.pickerStyle(.segmented)
                    } footer: { Text(apart ? "Each one answers on its own, so you can compare." : "They read each other’s answers, discuss, and one of them writes the final answer.") }
                }
                if store.queue.data != nil {
                    Section { Button("Add to the queue") { queue() }.disabled(text.isEmpty || sending) } footer: { Text("Your Mac answers it when its turn comes, with the AI that has the most left.") }
                }
                tasks
            }
            .navigationTitle("New question").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { if sending { ProgressView() } else { Button("Ask") { ask() }.disabled(text.isEmpty || seats.isEmpty) } }
            }
            .reachable()
            .navigationDestination(item: $filling) { t in Blanks(task: t, sending: sending, trouble: trouble) { run(t, $0) } }
        }
        .task { start(); await saved.follow("saved", on: ["saved"]) }
        .onChange(of: store.ready) { start() }
        .onChange(of: draft) { trouble = nil }
    }
    private func choice(_ ai: String) -> some View {
        let on = chosen.contains(ai), left = store.live.data?.limits[ai].now ?? .null
        return Button {
            if on { chosen.remove(ai) } else { chosen.insert(ai) }
            kept = Words.order.filter { chosen.contains($0) }.joined(separator: ",")
        } label: {
            HStack(spacing: 12) {
                Avatar(ai: ai, size: 32)
                Text(Words.name(ai)).foregroundStyle(Color.primary)
                Spacer(minLength: 8)
                if let n = left.left.double { Text("\(Int(n))% left").foregroundStyle(.secondary).monospacedDigit() }
                Image(systemName: on ? "checkmark.circle.fill" : "circle").font(.title3).foregroundStyle(on ? Look.blue : Color.secondary)
            }.contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityElement(children: .ignore).accessibilityLabel(Words.name(ai)).accessibilityValue(left.left.double.map { "\(Int($0))% left" } ?? "")
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
    }
    @ViewBuilder private var tasks: some View {
        let list = saved.data?.list ?? []
        if !list.isEmpty {
            Section("Saved tasks") {
                ForEach(list) { t in
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(t.title.string ?? t.text.str).lineLimit(2)
                            Text(t.lastAt.date.map { "Last started \(Words.since($0))" } ?? "Not started yet").font(.subheadline).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 8)
                        Button("Start") { if t.blanks.list.isEmpty { run(t) } else { trouble = nil; filling = t } }.buttonStyle(.bordered).disabled(sending).accessibilityLabel("Start \(t.title.str)")
                    }
                }
            }
        }
    }
    /// Begins with whom you asked last, or with everyone who's ready.
    private func start() {
        guard !begun, !ais.isEmpty else { return }
        begun = true
        let last = Set(kept.split(separator: ",").map(String.init)).intersection(ais)
        chosen = last.isEmpty ? Set(ais) : last
        focused = text.isEmpty
    }

    // ---- Off it goes ----
    /// What you wrote only goes away once it has arrived.
    private func send(_ what: @escaping () async throws -> Void) {
        sending = true; trouble = nil
        Task {
            do { try await what() } catch is CancellationError {} catch { trouble = error.localizedDescription }
            sending = false
        }
    }
    private func ask() {
        let said = text, who = seats
        var body: [String: Any] = ["text": said, "seats": who.map { ["provider": $0] }]
        if apart, who.count > 1 { body["mode"] = "compare" }
        send {
            let r = try await store.post("rooms", body)
            if text == said { draft = "" }
            dismiss()
            store.go.show(.groups, .group(r["id"].str))
        }
    }
    private func queue() {
        let said = text
        send {
            try await store.post("queue", ["text": said, "pick": "most"])
            if text == said { draft = "" }
            dismiss()
            store.go.tab = .now
        }
    }
    private func run(_ t: JSON, _ words: [String: String] = [:]) {
        send {
            let r = try await store.post("saved/run", ["id": t["id"].str, "blanks": words])
            dismiss()
            if let room = r["id"].string { store.go.show(.groups, .group(room)) }
        }
    }
}
/// What a saved task leaves open, like {topic}. You fill it in, and it starts.
private struct Blanks: View {
    let task: JSON, sending: Bool, trouble: String?
    let start: ([String: String]) -> Void
    @State private var words: [String: String] = [:]
    @FocusState private var at: String?
    private var names: [String] { task.blanks.list.map(\.str) }
    private var given: [String: String] { words.mapValues { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.value.isEmpty } }
    var body: some View {
        Form {
            Section {
                ForEach(names, id: \.self) { n in
                    TextField(n.prefix(1).uppercased() + n.dropFirst(), text: Binding { words[n] ?? "" } set: { words[n] = $0 }, axis: .vertical).lineLimit(1...6).focused($at, equals: n)
                }
            } header: { Text("Fill in") } footer: { if let trouble { Label(trouble, systemImage: "exclamationmark.circle").foregroundStyle(Look.red) } }
            Section("The task") { Text(task.text.str).foregroundStyle(.secondary) }
        }
        .navigationTitle(task.title.string ?? "Saved task").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { if sending { ProgressView() } else { Button("Start") { start(given) }.disabled(given.count < names.count) } } }
        .onAppear { at = names.first }
    }
}
