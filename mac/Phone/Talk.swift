// What a chat and a group have in common: bubbles, steps, pictures, a question from an AI, and the field you write in.
import SwiftUI
import UIKit

// ---- Bubbles ----
/// you: on the right, in blue. last: the last one of a run has the small corner that points to who said it.
struct Bubble<Content: View>: View {
    var you = false, last = true
    @ViewBuilder let content: Content
    var body: some View {
        let near: CGFloat = last ? 5 : 19
        content
            .foregroundStyle(you ? Color.white : Color.primary)
            .padding(.horizontal, 14).padding(.vertical, 9)
            .background(you ? Look.mine : Look.theirs, in: UnevenRoundedRectangle(topLeadingRadius: 19, bottomLeadingRadius: you ? 19 : near, bottomTrailingRadius: you ? near : 19, topTrailingRadius: 19, style: .continuous))
    }
}
/// One line of the talk: yours on the right, theirs on the left with the sign of whoever speaks.
struct Speech<Content: View>: View {
    var ai: String?
    var first = true, last = true
    @ViewBuilder let content: Content
    var body: some View {
        HStack(alignment: .bottom, spacing: 8) {
            if let ai {
                ZStack { if last { Avatar(ai: ai, size: 28) } }.frame(width: 28).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) { content }
                Spacer(minLength: 24)
            } else {
                Spacer(minLength: 56)
                VStack(alignment: .trailing, spacing: 4) { content }
            }
        }
        .padding(.top, first ? 12 : 2)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(ai.map(Words.name) ?? "You")
    }
}
/// What you wrote, with its pictures and files above.
struct Yours: View {
    let text: String
    var first = true, last = true
    var body: some View {
        let said = Attached.apart(text)
        Speech(first: first, last: last) {
            ForEach(said.files, id: \.self) { f in FileView(path: f) }
            if !said.text.isEmpty { Bubble(you: true, last: last) { Text(said.text) }.contextMenu { CopyButton(text: said.text) } }
        }
    }
}
struct Theirs: View {
    let ai: String, text: String
    var first = true, last = true
    var body: some View {
        Speech(ai: ai, first: first, last: last) {
            Bubble(last: last) { Reader(text: text) }.contextMenu { CopyButton(text: text); ShareLink(item: text) }
        }
    }
}
struct CopyButton: View {
    let text: String
    var body: some View { Button { UIPasteboard.general.string = text } label: { Label("Copy", systemImage: "doc.on.doc") } }
}
/// Somebody is writing, and what they're doing.
struct Typing: View {
    let ai: String
    var activity: String?
    var first = true
    var body: some View {
        Speech(ai: ai, first: first) {
            HStack(spacing: 10) {
                Bubble { Busy() }
                if let activity, !activity.isEmpty { Text(activity).font(.footnote).foregroundStyle(.secondary).lineLimit(3) }
            }
        }
        .accessibilityElement(children: .ignore).accessibilityLabel("\(Words.name(ai)) is working").accessibilityValue(activity ?? "")
    }
}
/// A quiet line in the middle: a time, or what begins here.
struct Stamp: View {
    let text: String
    var body: some View { Text(text).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.top, 18).padding(.bottom, 2) }
}
/// Small words that belong to the bubble above.
struct Aside: View {
    let text: String
    var body: some View { Text(text).font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true).padding(.leading, 50).padding(.vertical, 3) }
}
/// What an AI did between two messages. Closed it's one line.
struct Did: View {
    let steps: [JSON]
    @State private var open = false
    private func words(_ s: JSON) -> String { s.string ?? s.text.str }
    var body: some View {
        DisclosureGroup(isExpanded: $open) {
            VStack(alignment: .leading, spacing: 5) {
                ForEach(Array(steps.enumerated()), id: \.offset) { _, s in Text(words(s)).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading) }
            }.padding(.top, 4)
        } label: { Text(steps.count == 1 ? words(steps[0]) : Words.plural(steps.count, "step")).lineLimit(1).multilineTextAlignment(.leading).frame(minHeight: 32) }
        .font(.footnote).foregroundStyle(.secondary).tint(.secondary).padding(.leading, 50).padding(.vertical, 4)
    }
}
/// It didn't work, and why, with a way to go on.
struct Trap: View {
    let title: String, text: String
    var button: String?
    var action: () -> Void = {}
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label(title, systemImage: "exclamationmark.triangle").font(.subheadline.weight(.semibold)).foregroundStyle(Look.red)
            if !text.isEmpty { Text(text).font(.subheadline).fixedSize(horizontal: false, vertical: true) }
            if let button { Button(button, action: action).buttonStyle(.bordered).padding(.top, 2) }
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(Look.fill, in: RoundedRectangle(cornerRadius: 16)).padding(.top, 10)
    }
}
/// Stopped because a plan's limit is used up. note: what the Mac says about it. kind: chat or room.
struct Again: View {
    @Environment(Store.self) private var store
    let kind: String, id: String, note: JSON
    var body: some View {
        let mine = note.auto.isTrue && !note.held.isTrue, offer = note.offer.isTrue
        VStack(alignment: .leading, spacing: 8) {
            Text(Pause.why(note)).font(.subheadline.weight(.semibold))
            Text(Pause.next(note)).font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 10) {
                Button(mine ? "Continue now" : "Continue") {
                    if offer { store.act("chat/go-on", ["id": id]) } else { store.act("again/now", ["kind": kind, "id": id]) }
                }.prominent()
                if mine { Button("Don’t continue") { store.act("again/stop", ["kind": kind, "id": id]) }.buttonStyle(.bordered) }
            }.padding(.top, 2)
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(Look.fill, in: RoundedRectangle(cornerRadius: 16)).padding(.top, 14)
    }
}

// ---- Pictures and files ----
/// Pictures the phone has already fetched. They're gone when the app is closed.
final class Pictures {
    static let shared = Pictures()
    private let kept = NSCache<NSString, UIImage>()
    func get(_ path: String) async -> UIImage? {
        if let i = kept.object(forKey: path as NSString) { return i }
        guard let data = try? await Store.shared.picture(path), let i = UIImage(data: data) else { return nil }
        kept.setObject(i, forKey: path as NSString)
        return i
    }
    func clear() { kept.removeAllObjects() }
}
struct FileView: View {
    let path: String
    @State private var image: UIImage?
    @State private var open = false
    private var name: String { (path as NSString).lastPathComponent }
    var body: some View {
        if let image {
            Button { open = true } label: { Image(uiImage: image).resizable().scaledToFit().frame(maxWidth: 240, maxHeight: 220).clipShape(RoundedRectangle(cornerRadius: 16)) }
                .buttonStyle(.plain).accessibilityLabel("Picture \(name)")
                .sheet(isPresented: $open) { PictureView(name: name, image: image) }
        } else {
            Label(name, systemImage: Attached.isPicture(path) ? "photo" : "doc").font(.subheadline).lineLimit(1).truncationMode(.middle)
                .padding(.horizontal, 13).padding(.vertical, 9).background(Look.fill, in: RoundedRectangle(cornerRadius: 14))
                .task(id: path) { if Attached.isPicture(path) { image = await Pictures.shared.get(path) } }
        }
    }
}
private struct PictureView: View {
    let name: String, image: UIImage
    @Environment(\.dismiss) private var dismiss
    @State private var zoom: CGFloat = 1
    var body: some View {
        NavigationStack {
            GeometryReader { g in
                ScrollView([.horizontal, .vertical]) { Image(uiImage: image).resizable().scaledToFit().frame(width: g.size.width * zoom, height: g.size.height * zoom) }
            }
            .gesture(MagnifyGesture().onChanged { v in zoom = min(5, max(1, v.magnification)) })
            .navigationTitle(name).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { ShareLink(item: Image(uiImage: image), preview: SharePreview(name)) }
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
    }
}

// ---- An AI asks you ----
struct Asks: View {
    let ai: String, ask: JSON
    let answer: (Bool) -> Void
    private var title: String {
        let what = ["run": "run a command", "change": "change a file", "read": "read a file"][ask.verb.str] ?? "use a tool"
        return "\(Words.name(ai)) wants to \(what)"
    }
    var body: some View {
        Speech(ai: ai) {
            VStack(alignment: .leading, spacing: 10) {
                Text(title).font(.headline)
                ScrollView { Text(ask.what.str).font(.system(.footnote, design: .monospaced)).frame(maxWidth: .infinity, alignment: .leading).padding(10) }
                    .scrollBounceBehavior(.basedOnSize).frame(maxHeight: 170).fixedSize(horizontal: false, vertical: true).background(Look.fill, in: RoundedRectangle(cornerRadius: 10))
                if ask.why.has { Text(ask.why.str).font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 10) { buttons }
                    VStack(alignment: .leading, spacing: 8) { buttons }
                }
            }
            .padding(14).frame(maxWidth: .infinity, alignment: .leading)
            .overlay { RoundedRectangle(cornerRadius: 18).strokeBorder(Color(uiColor: .separator), lineWidth: 1) }
        }
        .accessibilityElement(children: .contain).accessibilityLabel("\(Words.name(ai)) needs your OK")
    }
    @ViewBuilder private var buttons: some View {
        Button("Allow") { answer(true) }.prominent()
        Button("Don’t allow") { answer(false) }.buttonStyle(.bordered)
    }
}

// ---- The talk scrolls ----
/// Starts at the newest message and stays there while more comes in, until you scroll up.
/// sent: goes up with each message of yours. held: older messages are coming in above, and what you're reading shouldn't move.
struct TalkScroll<Content: View>: View {
    var sent = 0, held = false
    @ViewBuilder let content: Content
    @State private var stick = true
    @State private var position = ScrollPosition(edge: .bottom)
    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) { content }.padding(.horizontal, 12).padding(.bottom, 12)
        }
        .scrollPosition($position)
        .defaultScrollAnchor(.bottom)
        .defaultScrollAnchor(stick || held ? .bottom : .top, for: .sizeChanges)
        .defaultScrollAnchor(.top, for: .alignment)
        .scrollDismissesKeyboard(.interactively)
        .solidTop()
        .onScrollGeometryChange(for: Bool.self) { g in g.contentSize.height - g.visibleRect.maxY < 80 } action: { _, near in stick = near }
        .onChange(of: sent) { withAnimation { position.scrollTo(edge: .bottom) } }
        .overlay(alignment: .bottomTrailing) {
            if !stick {
                Button { withAnimation { position.scrollTo(edge: .bottom) } } label: { Image(systemName: "chevron.down").font(.headline).frame(width: 44, height: 44).background(.regularMaterial, in: Circle()) }
                    .buttonStyle(.plain).padding(12).accessibilityLabel("Go to the newest message")
            }
        }
    }
}

// ---- Writing ----
/// What you type stays until it has arrived, also if you leave the page or the app is closed. stop: shown while an answer is being written.
struct Composer: View {
    let prompt: String
    /// Why it can't be sent right now, if it can't.
    var hold: String?
    var stop: (() -> Void)?
    let send: (String) async throws -> Void
    @AppStorage private var draft: String
    @State private var sending = false
    @State private var trouble: String?
    @FocusState private var focused: Bool

    init(_ prompt: String, key: String, hold: String? = nil, stop: (() -> Void)? = nil, send: @escaping (String) async throws -> Void) {
        self.prompt = prompt; self.hold = hold; self.stop = stop; self.send = send
        _draft = AppStorage(wrappedValue: "", "draft-" + key.replacingOccurrences(of: ".", with: "_")) // iOS doesn't notice changes under a name with a dot
    }
    private var text: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let trouble { Label(trouble, systemImage: "exclamationmark.circle").font(.footnote).foregroundStyle(Look.red).fixedSize(horizontal: false, vertical: true) }
            else if let hold, !text.isEmpty { Text(hold).font(.footnote).foregroundStyle(.secondary) }
            HStack(alignment: .bottom, spacing: 8) {
                TextField(prompt, text: $draft, axis: .vertical).lineLimit(1...8).focused($focused)
                    .padding(.horizontal, 14).padding(.vertical, 9).frame(minHeight: 40)
                    .overlay { RoundedRectangle(cornerRadius: 20).strokeBorder(Color(uiColor: .separator), lineWidth: 1) }
                if let stop { round("stop.fill", "Stop", on: true, action: stop) }
                if stop == nil || !text.isEmpty { round("arrow.up", "Send", on: !text.isEmpty && hold == nil && !sending, action: go) }
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 8).background(.bar)
        .onChange(of: draft) { trouble = nil }
    }
    private func round(_ icon: String, _ name: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            ZStack { if sending, name == "Send" { ProgressView() } else { Image(systemName: icon).font(.headline).foregroundStyle(on ? Color.white : Color.secondary) } }
                .frame(width: 40, height: 40).background(on ? Look.mine : Look.fill, in: Circle())
        }
        .buttonStyle(.plain).disabled(!on).accessibilityLabel(name)
    }
    private func go() {
        let said = text
        guard !said.isEmpty, !sending else { return }
        sending = true; trouble = nil
        Task {
            do {
                try await send(said)
                // If you went on typing meanwhile, that stays.
                if text == said { draft = "" }
            } catch { trouble = error.localizedDescription }
            sending = false
        }
    }
}
