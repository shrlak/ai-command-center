// Colors, faces and small signs that every page uses.
import SwiftUI
import UIKit

nonisolated extension Color {
    init(_ hex: UInt32) { self.init(.sRGB, red: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255, blue: Double(hex & 255) / 255, opacity: 1) }
    /// One color for light and one for dark.
    static func pair(_ light: UInt32, _ dark: UInt32) -> Color {
        let l = UIColor(Color(light)), d = UIColor(Color(dark))
        return Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? d : l })
    }
}

enum Look {
    static let blue = Color.pair(0x0062cc, 0x409cff)
    /// Your own bubbles, with white words on them.
    static let mine = Color(0x1c70e6)
    static let theirs = Color(uiColor: .secondarySystemBackground)
    static let fill = Color(uiColor: .tertiarySystemFill)
    static let red = Color.pair(0xcd001e, 0xff7a75)

    /// The same colors as on the Mac.
    static func ai(_ id: String) -> Color {
        switch id {
        case "claude": return .pair(0xec6420, 0xf26a25)
        case "chatgpt": return .pair(0x00a383, 0x00ab8c)
        case "gemini": return .pair(0x6a4ce2, 0x9181f0)
        case "grok": return .pair(0xb31e7d, 0xd43cba)
        case "duet": return .pair(0x8e4c2c, 0xb05861)
        default: return .pair(0x6d6d73, 0xd9d9df)
        }
    }
}

/// An AI as a contact: the first letters of its name on its color. If you build the app with its logo in the folder Own, that's shown instead. The names are in the README.
struct Avatar: View {
    let ai: String
    var size: CGFloat = 36
    @Environment(\.colorScheme) private var scheme
    private static let logos = ["claude": "claude-icon", "chatgpt": "openai", "gemini": "gemini", "grok": "grok", "duet": "duet"]
    private var logo: UIImage? {
        guard let name = Avatar.logos[ai] else { return nil }
        // Grok always stands on black.
        return (scheme == .dark || ai == "grok" ? UIImage(named: name + "-dark") : nil) ?? UIImage(named: name)
    }
    var body: some View {
        let own = logo, sign = Words.sign(ai)
        ZStack {
            if let own { back; Image(uiImage: own).resizable().scaledToFit().frame(width: size * share) } else {
                Circle().fill(sign.isEmpty ? Look.fill : Look.ai(ai).mix(with: .black, by: 0.18))
                Text(sign).font(.system(size: size * 0.42, weight: .semibold, design: .rounded)).foregroundStyle(.white).fixedSize()
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .overlay { if own != nil, ai != "claude" { Circle().strokeBorder(Color(uiColor: .separator), lineWidth: 0.5) } }
        .accessibilityElement()
        .accessibilityLabel(Words.name(ai))
    }
    private var back: some View { Circle().fill(ai == "grok" ? Color(0x050505) : ai == "duet" ? Color(0xfafaf8) : .pair(0xffffff, 0x0d0d0f)) }
    private var share: CGFloat { ["gemini": 0.58, "grok": 0.6, "duet": 1.04][ai] ?? 1 }
}
/// Everyone in a group, close together.
struct Faces: View {
    let ais: [String]
    var size: CGFloat = 36
    var body: some View {
        let few = Array(ais.prefix(4)), small: CGFloat = few.count > 1 ? size * 0.62 : size
        ZStack {
            ForEach(Array(few.enumerated()), id: \.offset) { i, ai in
                Avatar(ai: ai, size: small).offset(offset(i, few.count))
            }
        }
        .frame(width: size, height: size)
        .accessibilityElement()
        .accessibilityLabel(Words.list(ais.map(Words.name)))
    }
    private func offset(_ i: Int, _ n: Int) -> CGSize {
        let far = size * 0.19
        if n < 2 { return .zero }
        if n == 2 { return i == 0 ? CGSize(width: -far, height: -far) : CGSize(width: far, height: far) }
        if n == 3 { return [CGSize(width: 0, height: -far), CGSize(width: -far, height: far), CGSize(width: far, height: far)][i] }
        return [CGSize(width: -far, height: -far), CGSize(width: far, height: -far), CGSize(width: -far, height: far), CGSize(width: far, height: far)][i]
    }
}

/// How much is left of a limit. Without a number the ring is empty.
struct Ring: View {
    let ai: String, left: Double?
    @ScaledMetric(relativeTo: .headline) private var size: CGFloat = 62
    var body: some View {
        let part: Double = min(1, max(0, (left ?? 0) / 100))
        ZStack {
            Circle().stroke(Look.fill, lineWidth: 6)
            Circle().trim(from: 0, to: CGFloat(part)).stroke(Look.ai(ai), style: StrokeStyle(lineWidth: 6, lineCap: .round)).rotationEffect(.degrees(-90))
            Text(left.map { "\(Int($0))%" } ?? "–").font(.subheadline.weight(.semibold)).monospacedDigit().minimumScaleFactor(0.6).lineLimit(1).padding(8)
        }
        .frame(width: size, height: size)
        .padding(3)
        .accessibilityHidden(true)
    }
}

/// Somebody is at work.
struct Busy: View {
    @Environment(\.accessibilityReduceMotion) private var still
    var body: some View { Image(systemName: "ellipsis").symbolEffect(.variableColor.iterative, isActive: !still).accessibilityHidden(true) }
}

/// While the first answer is on its way.
struct Loading: View {
    var body: some View { ProgressView().controlSize(.large).frame(maxWidth: .infinity, maxHeight: .infinity).accessibilityLabel("Loading") }
}
/// There's nothing to show because the Mac didn't answer. What helps stands in the line above, so here's only the reason.
struct Failed: View {
    let text: String, again: () -> Void
    var body: some View {
        ContentUnavailableView { Label("Nothing to show yet", systemImage: "wifi.exclamationmark") } description: { Text(text) } actions: { Button("Try again", action: again).buttonStyle(.bordered) }
    }
}

// ---- When the Mac can't be reached ----
private struct Away: View {
    @Environment(Store.self) private var store
    @State private var help = false
    var body: some View {
        if store.reach == .away {
            Button { help = true } label: {
                HStack(spacing: 8) {
                    Image(systemName: "wifi.slash")
                    Text("Can’t reach your Mac")
                    Spacer(minLength: 8)
                    Text("What helps").foregroundStyle(Look.blue)
                }
                .font(.subheadline).padding(.horizontal, 16).padding(.vertical, 11).frame(maxWidth: .infinity).contentShape(Rectangle())
            }
            // Only behind the line itself. Otherwise it would reach up to the edge of the screen and cover the page's title.
            .buttonStyle(.plain).background(.bar, ignoresSafeAreaEdges: .horizontal).overlay(alignment: .bottom) { Divider() }
            .sheet(isPresented: $help) { AwayHelp() }
        }
    }
}
struct AwayHelp: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            List {
                Section {
                    Label("Is your Mac awake, and is AI Command Center open on it?", systemImage: "laptopcomputer")
                    Label("Are your Mac and this iPhone on the same Wi-Fi?", systemImage: "wifi")
                    Label("In Settings, Apps, AI Command Center, “Local Network” has to be on.", systemImage: "network")
                    Label("Away from home it works with Tailscale, a free app, on your Mac and on this iPhone.", systemImage: "globe")
                } footer: { Text("The app keeps trying by itself. Until then you see what was there last.") }
                Section { Button("Try again") { store.tryAgain(); dismiss() } }
            }
            .navigationTitle("Can’t reach your Mac").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }
}
extension View {
    /// The one button that matters most. White words on it are easy to read in light and dark.
    func prominent() -> some View { buttonStyle(.borderedProminent).tint(Look.mine) }
    /// Under a title of two lines, what scrolls past would show through and make it hard to read.
    @ViewBuilder func solidTop() -> some View { if #available(iOS 26, *) { scrollEdgeEffectStyle(.hard, for: .top) } else { self } }
    /// The line at the top of a page that says when the Mac can't be reached.
    func reachable() -> some View { safeAreaInset(edge: .top, spacing: 0) { Away() } }
}

/// Opens what a list or a page leads to.
struct Target: View {
    let route: Route
    var body: some View {
        Group {
            switch route {
            case .chat(let id): ChatPage(id: id)
            case .group(let id): GroupPage(id: id)
            case .usage(let ai): UsagePage(ai: ai)
            }
        }.id(route) // another chat is another page, not the same one with new words
    }
}
