// How to set up the tool of an AI: how it stands, what to install and how to sign in.
// Settings shows it, and so does a group that an AI can't join yet.
import SwiftUI

/// One numbered step of what's left to do.
struct SetupStep<Content: View>: View {
    let n: Int; @ViewBuilder let content: Content
    init(_ n: Int, @ViewBuilder content: () -> Content) { self.n = n; self.content = content() }
    var body: some View { HStack(alignment: .firstTextBaseline, spacing: 8) { Text("\(n).").monospacedDigit().quiet().frame(width: 18, alignment: .trailing); VStack(alignment: .leading, spacing: 6) { content }.fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading) } }
}
/// The steps below a tool.
struct SetupBox<Content: View>: View { @ViewBuilder let content: Content; var body: some View { VStack(alignment: .leading, spacing: 8) { content }.padding(.horizontal, 16).padding(.vertical, 14).frame(maxWidth: .infinity, alignment: .leading) } }
/// A tool by its logo, how it stands, and what you can do about it.
struct ToolRow<End: View>: View {
    let ai: String, name: String, hint: String; @ViewBuilder let end: End
    var body: some View {
        HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 3) { Tool(ai: ai, name: name).frame(height: 21); Text(hint).font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true) }
            Spacer(minLength: 8); end.layoutPriority(1)
        }.padding(.horizontal, 16).padding(.vertical, 10)
    }
}

/// An AI's tool, how it stands, and what's left to do. auto: Duet gets connected right away.
struct SetUp: View {
    let ai: String, auto: Bool
    init(ai: String, auto: Bool = false) { self.ai = ai; self.auto = auto }
    private struct Way { let install: String, start: String, then: String }
    private static let ways: [String: Way] = [
        "claude": Way(install: "curl -fsSL https://claude.ai/install.sh | bash", start: "claude", then: "Choose your Claude account, not an API key."),
        "chatgpt": Way(install: "curl -fsSL https://chatgpt.com/codex/install.sh | sh", start: "codex", then: "Choose “Sign in with ChatGPT”."),
        "gemini": Way(install: "curl -fsSL https://antigravity.google/cli/install.sh | bash", start: "agy", then: "Sign in with the Google account that has Google AI Pro."),
        "grok": Way(install: "curl -fsSL https://x.ai/cli/unified/install.sh | bash", start: "grok login", then: "Sign in with the account that has your Grok plan, not with an API key."),
        "duet": Way(install: "curl -fsSL https://claude.ai/install.sh | bash", start: "claude /login", then: "Choose your Claude account, not an API key."),
    ]
    @Environment(Store.self) private var store
    private var p: JSON { let own = store.ai(ai); return own.has ? own : store.s.guests[ai] }
    var body: some View {
        let p: JSON = self.p, st = p.status, state = st.state.str
        if ai == "duet", ["ready", "not-connected", "checking"].contains(state) { DuetSetup(st: st, auto: auto) } else {
            ToolRow(ai: ai, name: p.tool.str, hint: standing(st)) { if state == "ready" { Tag("Ready", .good) } else { Button("Check again") { store.call("limits/check", ["provider": ai]) }.buttonStyle(.pill) } }
            if st.apiKey.isTrue { ErrorText("\(p.tool.str) is signed in with an API key, so replies are billed per use. Sign out there and sign in with your \(p.plan.str) account.").padding(.horizontal, 16).padding(.vertical, 11) }
            if ["missing", "signed-out"].contains(state), let way = SetUp.ways[ai] { SetupBox { steps(way, install: state == "missing") } }
            if state == "outdated" { SetupBox { Text(st.updating.isTrue ? "If this doesn’t change within a few minutes, update it in Terminal:" : "Update it in Terminal, then press Check again:").fixedSize(horizontal: false, vertical: true); Command(p.update.str) } }
        }
    }
    @ViewBuilder private func steps(_ way: Way, install: Bool) -> some View {
        let n = install ? 1 : 0
        if install { SetupStep(1) { Text("Install it in Terminal:"); Command(way.install) } }
        SetupStep(n + 1) { Text(way.start.contains(" ") ? "Sign in:" : "Start it once and sign in:"); Command(way.start); Text(way.then) }
        SetupStep(n + 2) { Text("Come back and press Check again.") }
    }
    private func standing(_ st: JSON) -> String {
        switch st.state.str {
        case "checking": return "Checking"
        case "ready": return st.account.has ? "Signed in as \(st.account.str)" : "Signed in"
        case "missing": return "Not installed on this computer"
        case "signed-out": return "Installed, but not signed in"
        case "outdated": return "Version \(st.version.str) is too old for this app\(st.updating.isTrue ? ". It’s being updated" : "")"
        default: return st.detail.str
        }
    }
}

/// Duet has no tool of its own. You allow it once inside Duet, and its first message connects it.
private struct DuetSetup: View {
    let st: JSON, auto: Bool
    private static let steps = ["starting": "Getting ready", "waiting": "Waiting for Duet’s message", "other": "Waiting for Duet’s message", "back": "Duet’s message is here. Writing back", "oneway": "Duet’s message is here, but the app can’t write back yet"]
    /// This view started connecting, so it also stops when it goes away.
    @State private var began = false
    private var ready: Bool { st.state.str == "ready" }
    private var checking: Bool { st.state.str == "checking" }
    private var failed: Bool { st.step.str == "failed" }
    private var doing: String? { DuetSetup.steps[st.step.str] }
    private var hint: String { ready ? "Connected" : doing ?? (checking ? "Checking" : failed ? "That didn’t work" : "Not connected yet") }
    var body: some View {
        Setting("Claude Duet", hint) { HStack(spacing: 12) { ends } }.onAppear(perform: begin).onDisappear { if began { began = false; DuetCall.tell("cancel") } }
        if ["waiting", "other", "oneway"].contains(st.step.str) { SetupBox {
            SetupStep(1) { Text("Open Claude Duet and send it this:"); Command("Message my Claude Code session “AI Command Center” and say hello.") }
            SetupStep(2) { Text("Duet asks if it may do that. Turn on “Always allow messages” there first, then allow it.") }
            SetupStep(3) { Text(st.step.str == "oneway" ? "Without “Always allow messages” Duet can write to the app, but the app can’t write to Duet. Turn it on and send the message again." : "Come back here. Duet’s message connects it by itself.") }
        } }
        DuetTrouble(st: st)
    }
    @ViewBuilder private var ends: some View {
        if ready { Tag("Ready", .good); if !auto { Button("Disconnect") { DuetCall.tell("forget") }.buttonStyle(.pill) } }
        else if doing != nil { Dots(ai: "duet"); if !auto { Button("Cancel") { DuetCall.tell("cancel") }.buttonStyle(.pill) } }
        else if !checking { Button(failed ? "Try again" : "Connect") { DuetCall.tell("connect") }.buttonStyle(.pill) }
    }
    private func begin() { guard auto, !ready, !began else { return }; began = true; if doing == nil { DuetCall.tell("connect") } }
}
private enum DuetCall { static func tell(_ what: String) { Store.shared.call("duet", ["do": what]) } }

/// What can come up while Duet gets connected.
struct DuetTrouble: View {
    let st: JSON
    init(st: JSON) { self.st = st }
    var body: some View {
        if st.step.str == "other" { HStack(spacing: 14) { Text("A session called “\(st.other.name.str)” wrote to this app. Is that Duet?").fixedSize(horizontal: false, vertical: true); Spacer(minLength: 8); Button("Yes, that’s Duet") { DuetCall.tell("that") }.buttonStyle(.pill).fixedSize() }.padding(.horizontal, 16).padding(.vertical, 10) }
        if st.step.str == "failed" { SetupBox {
            if st.trust.isTrue {
                Text("Claude only does this on computers you trust.")
                SetupStep(1) { Text("Run this in Terminal:"); Command("claude /login") }
                SetupStep(2) { Text("Choose your Claude account and sign in.") }
                SetupStep(3) { Text("Come back and press Try again.") }
            } else { ErrorText(st.detail.str) }
        } }
    }
}
