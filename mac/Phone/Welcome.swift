// The first page: how this iPhone gets to know your Mac.
import SwiftUI
import UIKit

struct Welcome: View {
    @Environment(Store.self) private var store
    @Environment(\.scenePhase) private var phase
    @State private var scanning = false
    @State private var going = false
    @State private var trouble: String?
    @State private var name = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                HStack(spacing: -8) { ForEach(Words.order, id: \.self) { Avatar(ai: $0, size: 52) } }.accessibilityHidden(true).padding(.top, 48)
                VStack(alignment: .leading, spacing: 10) {
                    Text("Your AIs, away from the desk").font(.largeTitle.bold()).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
                    Text("See what they’re working on, answer their questions and ask new ones. The work itself happens on your Mac.").font(.title3).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
                VStack(alignment: .leading, spacing: 16) {
                    step(1, "Open AI Command Center on your Mac.")
                    step(2, "In Settings, iPhone, turn on “Let your iPhone in” and press “Add your iPhone”.")
                    step(3, "Scan the code that appears there.")
                }
                if let words = trouble ?? store.note { Label(words, systemImage: "exclamationmark.circle").foregroundStyle(trouble == nil ? Color.primary : Look.red).fixedSize(horizontal: false, vertical: true) }
            }
            .padding(.horizontal, 24).padding(.bottom, 24).frame(maxWidth: 560, alignment: .leading).frame(maxWidth: .infinity)
        }
        .scrollBounceBehavior(.basedOnSize)
        .safeAreaInset(edge: .bottom) { buttons }
        .fullScreenCover(isPresented: $scanning) { ScanPage { link in scanning = false; store.open(link) } }
        // A code can come from the camera, the clipboard, or a link you've opened.
        .task(id: store.pairing) { if let link = store.pairing { await connect(link) } }
    }
    private func step(_ n: Int, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 14) {
            Text("\(n)").font(.headline).monospacedDigit().foregroundStyle(.secondary).frame(minWidth: 18, alignment: .trailing)
            Text(text).fixedSize(horizontal: false, vertical: true)
        }.accessibilityElement(children: .combine)
    }
    private var buttons: some View {
        VStack(spacing: 6) {
            if going {
                HStack(spacing: 12) { ProgressView(); Text("Connecting to \(name)") }.frame(minHeight: 50)
                Text("If your iPhone asks whether the app may find devices on your network, choose Allow.").font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                Button("Cancel") { store.stopPairing() }.frame(minHeight: 44)
            } else {
                Button { scanning = true } label: { Text("Scan the code on your Mac").font(.headline).frame(maxWidth: .infinity, minHeight: 38) }.prominent()
                Button { paste() } label: { Text("Paste the link").frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle()) }
            }
        }
        .padding(.horizontal, 24).padding(.vertical, 10).frame(maxWidth: 560).frame(maxWidth: .infinity).background(.bar)
    }
    private func paste() {
        trouble = nil
        guard let text = UIPasteboard.general.string, store.open(text) else { trouble = "There’s no link from your Mac on the clipboard. Copy it next to the code first."; return }
    }
    private func connect(_ link: PairLink) async {
        going = true; trouble = nil; name = link.name
        defer { going = false }
        do { try await store.connect(link) } catch {
            if Task.isCancelled || error is CancellationError { return }
            trouble = (error as? Trouble) == .away ? "\(link.name) can’t be reached. Is it awake, and is this iPhone on the same Wi-Fi? In Settings, Apps, AI Command Center, “Local Network” has to be on." : error.localizedDescription
            store.stopPairing()
        }
    }
}
