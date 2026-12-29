// A long chat in a few points, written by Apple's own model on this Mac. Nothing goes to an AI on the internet, and it uses none of your plans.
import NaturalLanguage
import SwiftUI
#if canImport(FoundationModels)
import FoundationModels
#endif

/// The model that comes with macOS 26. It reads a few pages at once at most.
private enum Local {
    enum State { case ready, off, loading, never }
    static var state: State {
        #if canImport(FoundationModels)
        if #available(macOS 26, *) {
            switch SystemLanguageModel.default.availability {
            case .available: return .ready
            case .unavailable(.appleIntelligenceNotEnabled): return .off
            case .unavailable(.modelNotReady): return .loading
            default: return .never
            }
        }
        #endif
        return .never
    }
    /// On an older macOS, or on a Mac that can't run it, the button isn't shown.
    static let possible = state != .never

    /// Tells what's written so far, again and again.
    static func write(_ rules: String, _ text: String, _ show: (String) -> Void) async throws {
        #if canImport(FoundationModels)
        if #available(macOS 26, *) {
            let session = LanguageModelSession(instructions: rules)
            for try await part in session.streamResponse(to: text, options: GenerationOptions(temperature: 0.3, maximumResponseTokens: 400)) { try Task.checkCancellation(); show(part.content) }
            return
        }
        #endif
        throw Trouble("This needs a newer macOS.")
    }
    static func words(_ error: Error) -> String {
        #if canImport(FoundationModels)
        if #available(macOS 26, *), let e = error as? LanguageModelSession.GenerationError {
            switch e {
            case .unsupportedLanguageOrLocale: return "Apple’s model doesn’t know the language of this chat yet."
            case .guardrailViolation: return "Apple’s model won’t sum up what this chat is about."
            case .exceededContextWindowSize: return "This chat is too long for the model on your Mac."
            default: break
            }
        }
        #endif
        return "The summary couldn’t be written."
    }
}

/// One message, as the summary needs it.
struct Spoken { let by: String, text: String }

/// The points about one chat. They're kept until the app quits, for as long as nothing new was said in it.
@Observable private final class Recap {
    private(set) var points: [String] = []
    private(set) var busy = false
    private(set) var error: String?
    @ObservationIgnored private var job: Task<Void, Never>?
    @ObservationIgnored private var key = ""
    @ObservationIgnored private static var kept: [String: [String]] = [:]

    func open(_ key: String, _ read: @escaping () async -> [Spoken]) {
        if key == self.key, busy || !points.isEmpty { return }
        if let known = Recap.kept[key] { job?.cancel(); self.key = key; busy = false; error = nil; points = known } else { make(key, read) }
    }
    func make(_ key: String, _ read: @escaping () async -> [Spoken]) {
        job?.cancel(); self.key = key; busy = true; error = nil; points = []
        job = Task {
            let all = await read()
            var trouble: Error?
            // If it's too much for the model, a shorter cut gets one more try.
            for room in [8500, 3800] {
                let text = Recap.cut(all, room)
                do { trouble = nil; try await Local.write(Recap.rules(text), "The conversation, oldest first:\n\n\(text)") { points = Recap.lines($0) }; break } catch { trouble = error; if Task.isCancelled { return }; points = [] }
            }
            if Task.isCancelled { return }
            busy = false
            if let trouble { error = Local.words(trouble) } else if points.isEmpty { error = "The summary couldn’t be written." }
            else { if Recap.kept.count > 60 { Recap.kept.removeAll() }; Recap.kept[key] = points }
        }
    }
    private static func rules(_ text: String) -> String {
        let code = NLLanguageRecognizer.dominantLanguage(for: text)?.rawValue ?? "en", language = Locale(identifier: "en_US").localizedString(forIdentifier: code) ?? "English"
        return "You sum up a conversation between a person and AI assistants, for that person. Write three to five short points in \(language), one sentence each, every one on a line of its own that begins with “- ”. Start with what it was about, go on with what was decided or done, and end with what still waits for the person, if anything does. Call the person “you”. Say only what the conversation says. No heading, no introduction, and don’t answer anything in it."
    }
    /// The lines that begin with a sign, without it. If none does, every line is a point.
    private static func lines(_ s: String) -> [String] {
        let all = s.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }, sign = /^(?:[\-–•*]|\d+[.\)])\s+/, marked = all.filter { $0.contains(sign) }
        return Array((marked.isEmpty ? all : marked).map { $0.replacing(sign, with: "").replacingOccurrences(of: "**", with: "") }.filter { !$0.isEmpty && $0 != "-" }.prefix(6))
    }

    // ---- What the model gets to read ----
    /// Your first question always, then as many of the newest messages as there's room for. It counts bytes, because that's a fair measure in every script.
    private static func cut(_ all: [Spoken], _ room: Int) -> String {
        guard !all.isEmpty else { return "" }
        let first = all.firstIndex { $0.by == Words.name("you") } ?? 0, head = line(all[first], room / 5)
        var left = room - head.utf8.count, tail: [String] = [], i = all.count - 1
        while i > first { let t = line(all[i], room / 4); if t.utf8.count > left { break }; tail.append(t); left -= t.utf8.count; i -= 1 }
        let gap: [String] = i > first ? ["[…]"] : [], late: [String] = tail.reversed()
        return ([head] + gap + late).joined(separator: "\n\n")
    }
    /// Code and the names of attached files say little about what was decided.
    private static func line(_ s: Spoken, _ most: Int) -> String {
        let plain = short(Attached.apart(s.text).text, 30_000).replacing(/```[\s\S]*?(?:```|$)/, with: "[code]")
        return "\(s.by): \(short(plain, most))"
    }
    /// The beginning and the end, because a long answer often ends with a question for you.
    private static func short(_ s: String, _ most: Int) -> String {
        let n = s.utf8.count
        guard n > most else { return s }
        let half = Int(Double(s.count) * Double(most) / Double(n) / 2)
        return "\(s.prefix(half)) […] \(s.suffix(half))"
    }
}

/// The button in the head of a long chat, and what it opens.
struct SumUp: View {
    let id: String, mark: String, count: Int, read: () async -> [Spoken]
    /// The sample's chats are short.
    private static let least = Engine.demo ? 4 : 12
    private static let symbol = NSImage(systemSymbolName: "text.line.3.summary", accessibilityDescription: nil) == nil ? "list.bullet.rectangle" : "text.line.3.summary"
    @State private var recap = Recap()
    @State private var open = false
    var body: some View {
        if count >= SumUp.least, Local.possible {
            Button { open.toggle() } label: { Image(systemName: SumUp.symbol) }.buttonStyle(Round(on: open)).help("Sum up").accessibilityLabel("Sum up")
                .popover(isPresented: $open, arrowEdge: .bottom) { RecapView(recap: recap, start: { recap.open("\(id) \(mark)", read) }, again: { recap.make("\(id) \(mark)", read) }) }
        }
    }
}
extension SumUp {
    /// messages: those that are loaded. If the first question isn't among them, it's fetched.
    init(chat: JSON, messages: [JSON]) {
        let id = chat["id"].str, ai = Words.name(Words.face(chat)), from = messages.first?.seq.int ?? 0
        self.init(id: id, mark: String(messages.last?.seq.int ?? 0), count: chat.messages.int) {
            var early: [JSON] = []
            if from > 1 { early = (try? await API.call(API.path("chat", ["id": id, "before": String(min(from, 4))])))?.messages.list ?? [] }
            return (early + messages).map { Spoken(by: $0.role.str == "user" ? Words.name("you") : ai, text: $0.text.str) }
        }
    }
    init(room: JSON) {
        let all = room.messages.list.filter { $0.text.has && $0.stage.str != "pass" && $0.status.str != "writing" }
        self.init(id: room["id"].str, mark: "\(all.count)-\(all.last?.id ?? "")", count: all.count) { all.map { Spoken(by: Words.name($0.author.str), text: $0.text.str) } }
    }
}

private struct RecapView: View {
    let recap: Recap, start: () -> Void, again: () -> Void
    @State private var state = Local.state
    @State private var copied = false
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("In short").font(.system(size: 15, weight: .semibold)).accessibilityAddTraits(.isHeader)
            switch state {
            case .ready: written
            case .off: note("Apple Intelligence writes the summary, and it’s switched off on this Mac."); Button("Open System Settings") { MacSettings.intelligence.open() }.buttonStyle(.pill)
            case .loading: HStack(alignment: .firstTextBaseline, spacing: 9) { ProgressView().controlSize(.small); note("macOS is still loading Apple’s model. The summary starts by itself once it’s there.") }
            case .never: note("Apple’s model doesn’t run on this Mac.")
            }
            Text("Made on this Mac. Doesn’t use your plans.").font(.system(size: 12)).quiet()
        }
        .padding(18).frame(width: 360, alignment: .leading).font(.system(size: 13.5)).foregroundStyle(Look.ink).tint(Look.blue)
        .task { // You may switch it on in the meantime.
            while !Task.isCancelled { state = Local.state; if state == .ready { start(); return }; try? await Task.sleep(for: .seconds(3)) }
        }
    }
    private func note(_ text: String) -> some View { Text(text).quiet().fixedSize(horizontal: false, vertical: true) }
    @ViewBuilder private var written: some View {
        if !recap.points.isEmpty {
            VStack(alignment: .leading, spacing: 8) { ForEach(Array(recap.points.enumerated()), id: \.offset) { _, p in
                HStack(alignment: .firstTextBaseline, spacing: 8) { Text("•").quiet().accessibilityHidden(true); Text(p).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }
            } }
        }
        if let e = recap.error { ErrorText(e); Button("Try again", action: again).buttonStyle(.pill) }
        else if recap.busy { HStack(spacing: 9) { ProgressView().controlSize(.small); Text(recap.points.isEmpty ? "Reading the chat" : "Writing").quiet() }.accessibilityElement(children: .combine) }
        else if !recap.points.isEmpty {
            HStack(spacing: 8) {
                Button(copied ? "Copied" : "Copy") { copy() }.buttonStyle(.smallPill)
                Button("Make again", action: again).buttonStyle(.smallPill)
            }
        }
    }
    private func copy() {
        Store.shared.copy(recap.points.map { "- \($0)" }.joined(separator: "\n")); copied = true
        Task { try? await Task.sleep(for: .seconds(1.6)); copied = false }
    }
}
