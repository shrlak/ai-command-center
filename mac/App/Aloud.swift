// Reads an answer to you, with the voices of the Mac. A small bar shows that it's reading, and stops it.
import AVFoundation
import NaturalLanguage
import SwiftUI

nonisolated extension Mark {
    /// What's read, piece by piece. Code is left out, tables are read row by row, and formulas the way they'd be written in letters.
    static func spoken(_ blocks: [Block]) -> [String] {
        blocks.flatMap { b -> [String] in
            switch b {
            case .heading(_, let t), .text(let t): return [said(t)]
            case .formula(let f): return [Tex.written(f)]
            case .quote(let q): return spoken(q)
            case .list(let items): return items.flatMap { spoken($0.blocks) }
            case .table(let h, let rows, _): return rows.map { r in zip(h, r).filter { !$1.isEmpty }.map { a, c in a.isEmpty || c == r.first ? said(c) : "\(said(a)): \(said(c))" }.joined(separator: ", ") }
            case .code, .rule: return []
            }
        }.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { $0.contains(where: \.isLetter) || $0.contains(where: \.isNumber) }
    }
    /// Addresses are left out: nobody wants to hear them.
    private static func said(_ s: String) -> String { Cells.bare(s).replacing(/https?:\/\/\S+/, with: "").replacing(/\s+/, with: " ") }
}

@Observable final class Aloud: NSObject, AVSpeechSynthesizerDelegate {
    static let shared = Aloud()
    /// Whose words it reads. nil: it's quiet.
    private(set) var who: String?
    private(set) var paused = false
    private(set) var at = 0
    private(set) var count = 0
    @ObservationIgnored private var parts: [String] = []
    @ObservationIgnored private var voice: AVSpeechSynthesisVoice?
    @ObservationIgnored private var mouth: AVSpeechSynthesizer?
    static let speeds: [(name: String, rate: Float)] = [("1×", 0.5), ("1.25×", 0.54), ("1.5×", 0.58)]
    private(set) var speed = min(max(UserDefaults.standard.integer(forKey: "aloudSpeed"), 0), 2)

    /// The best voice on this Mac for the language of the text. Better ones can be downloaded in System Settings.
    static func voice(for text: String) -> AVSpeechSynthesisVoice? {
        let ear = NLLanguageRecognizer(); ear.processString(String(text.prefix(2000)))
        let own = AVSpeechSynthesisVoice.currentLanguageCode(), l = String((ear.dominantLanguage?.rawValue ?? own).prefix(2))
        let all = AVSpeechSynthesisVoice.speechVoices().filter { $0.language.hasPrefix(l) && !$0.voiceTraits.contains(.isNoveltyVoice) }
        let best = all.max { a, b in (a.quality.rawValue, a.language == own ? 1 : 0) < (b.quality.rawValue, b.language == own ? 1 : 0) }
        if let best, best.quality != .default { return best }
        return AVSpeechSynthesisVoice(language: own.hasPrefix(l) ? own : all.first?.language ?? own) ?? best
    }
    func read(_ text: String, who: String) {
        let new = Mark.spoken(Markdown.parsed(text)); guard !new.isEmpty else { Store.shared.toast("There’s nothing in it to read aloud."); return }
        stop(); parts = new; count = new.count; voice = Aloud.voice(for: new.joined(separator: " ")); self.who = who; next()
    }
    private func next() {
        guard at < parts.count else { stop(); return }
        // During checks nothing sounds, and the first part stays the one that's read.
        guard !Drive.on, Snapshot.folder == nil else { return }
        let u = AVSpeechUtterance(string: parts[at]); u.voice = voice; u.rate = Aloud.speeds[speed].rate; u.postUtteranceDelay = 0.12
        if mouth == nil { mouth = AVSpeechSynthesizer(); mouth?.delegate = self }
        mouth?.speak(u)
    }
    func toggle() { guard who != nil else { return }; paused.toggle(); if paused { mouth?.pauseSpeaking(at: .word) } else { mouth?.continueSpeaking() } }
    /// Another speed starts the part again that it's in.
    func faster() { speed = (speed + 1) % Aloud.speeds.count; UserDefaults.standard.set(speed, forKey: "aloudSpeed"); if who != nil, !paused { let n = at; hush(); at = n; next() } }
    func skip(_ by: Int) { guard who != nil else { return }; let n = min(max(at + by, 0), count); hush(); paused = false; at = n; next() }
    private func hush() { mouth?.delegate = nil; mouth?.stopSpeaking(at: .immediate); mouth = nil }
    func stop() { hush(); who = nil; paused = false; parts = []; at = 0; count = 0 }
    /// The end of a text that was stopped doesn't count for the new one.
    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) { let old = ObjectIdentifier(s); Task { @MainActor in guard who != nil, mouth.map({ ObjectIdentifier($0) }) == old else { return }; at += 1; next() } }
}

struct AloudBar: View {
    var body: some View {
        let a = Aloud.shared
        ZStack {
            if let who = a.who {
                HStack(spacing: 4) {
                    Image(systemName: "speaker.wave.2.fill").font(.system(size: 12)).foregroundStyle(Color(0xa6a6ad)).symbolEffect(.variableColor.iterative, isActive: !a.paused).padding(.trailing, 6).accessibilityHidden(true)
                    Text("Reading \(who)").fontWeight(.medium).lineLimit(1).padding(.trailing, 8)
                    key("backward.end.fill", "Previous paragraph") { a.skip(-1) }
                    key(a.paused ? "play.fill" : "pause.fill", a.paused ? "Go on reading" : "Pause reading") { a.toggle() }
                    key("forward.end.fill", "Next paragraph") { a.skip(1) }
                    Button { a.faster() } label: { Text(Aloud.speeds[a.speed].name).font(.system(size: 12, weight: .semibold)).monospacedDigit().frame(width: 42, height: 28).contentShape(Rectangle()) }.buttonStyle(.plain).help("Reading speed").accessibilityLabel("Reading speed").accessibilityValue(Aloud.speeds[a.speed].name)
                    key("xmark", "Stop reading") { a.stop() }
                }
                .padding(.leading, 16).padding(.trailing, 8).frame(height: 42).environment(\.colorScheme, .dark).foregroundStyle(Color(0xf5f5f7)).background(Color(0x1d1d20), in: Capsule()).overlay { Capsule(style: .circular).strokeBorder(.white.opacity(0.14)) }.shadow(color: .black.opacity(0.3), radius: 14, y: 8)
                .transition(.move(edge: .top).combined(with: .opacity)).accessibilityElement(children: .contain).accessibilityLabel("Reading aloud")
            }
        }.animation(.spring(duration: 0.4), value: a.who)
    }
    private func key(_ icon: String, _ label: String, _ run: @escaping () -> Void) -> some View { Button(action: run) { Image(systemName: icon).font(.system(size: 12, weight: .semibold)).frame(width: 28, height: 28).contentShape(Circle()) }.buttonStyle(.plain).help(label).accessibilityLabel(label) }
}
