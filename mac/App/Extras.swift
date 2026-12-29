// Settings, Skills: the skills and connectors each AI already has. The menu behind “/” is in the message box.
import SwiftUI

struct ExtrasPane: View {
    @Environment(Store.self) private var store
    @State private var feed = Feed("extras", "settings")
    @State private var asked = false
    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            Inset(foot: "While a group is talking, the AIs are told to only look things up. Sending, changing or deleting something waits for the step that carries the work out, and only if you asked for it.") {
                Setting("Use skills and connectors", store.settings.may.str == "all" ? "In group chats, and in chats you continue here" : "Only Claude, in chats you continue here, because it can ask you first. For all of them and for groups, allow everything under AIs.") { Switch("Use skills and connectors", store.settings.extras.isTrue) { store.set(["extras": $0]) } }
                Setting("Call a skill by name", "Type / in a message and pick one. The AIs also use them by themselves when one fits the work.")
            }
            Loaded(feed, rows: 4) { d in all(d) }
        }.task { await feed.follow("extras") }
    }
    @ViewBuilder private func all(_ d: JSON) -> some View {
        let ais = Store.order.filter { d[$0].has }, checking = asked || ais.contains { d[$0].checking.isTrue }
        if ais.isEmpty { HStack(spacing: 5) { Text("No AI is set up on this computer yet.").quiet(); Button("Set one up") { store.go(.settings, "ais") }.buttonStyle(.wordy) } } else {
            VStack(alignment: .leading, spacing: 24) {
                ForEach(ais, id: \.self) { a in One(ai: a, x: d[a]) }
                Button(checking ? "Checking" : "Check again", action: again).buttonStyle(.pill).disabled(checking)
            }
        }
    }
    private func again() { asked = true; Task { await store.attempt { try await API.call("extras?fresh=1") }; await feed.load(); asked = false } }
}

/// One AI: how its connectors are doing, its skills behind a line you can open, and where to add more.
private struct One: View {
    let ai: String, x: JSON
    @State private var open = false
    @State private var height: CGFloat = 200
    private struct About { let text: String, links: [(title: String, to: String)] }
    private var about: About {
        switch ai {
        case "claude": About(text: "What you connected at claude.ai, and the skills, plugins and connections of Claude Code.", links: [("Connect more at claude.ai", "https://claude.ai/customize/connectors"), ("How to add skills", "https://code.claude.com/docs/en/skills")])
        case "chatgpt": About(text: "The skills and plugins of Codex, with the apps they connect in your ChatGPT account.", links: [("How to add plugins", "https://learn.chatgpt.com/docs/plugins"), ("How to add skills", "https://learn.chatgpt.com/docs/build-skills")])
        case "gemini": About(text: "What’s set up in Antigravity. The connections in the Gemini app itself, like your Google Calendar, work only there.", links: [("How to connect more", "https://antigravity.google/docs/mcp"), ("How to add skills", "https://antigravity.google/docs/skills")])
        default: About(text: "What’s set up in Grok Build. The connectors at grok.com work only there.", links: [("How to connect more", "https://docs.grok.com/build/features/mcp-servers"), ("How to add skills", "https://docs.grok.com/build/features/skills-plugins-marketplaces")])
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            Inset { if x.at.has { connectors; skills } else { Waiting(rows: 2).padding(16) } } head: { HStack(spacing: 9) { Avatar(ai: ai, size: 26).accessibilityHidden(true); Text(Words.name(ai)) } }
            VStack(alignment: .leading, spacing: 7) {
                if x.error.has { Text("The list couldn’t be read just now. \(x.error.str)") }
                if x.elsewhere.isTrue { Text("Your Codex settings send it to another service. In groups it stays with ChatGPT, so the plugins in those settings are off here.") }
                Text(about.text)
                Wrap(gap: 16) { ForEach(about.links, id: \.to) { l in Out(l.title, l.to) } }
            }.font(.system(size: 13)).quiet().fixedSize(horizontal: false, vertical: true).padding(.horizontal, 16)
        }
    }
    @ViewBuilder private var connectors: some View {
        if x.connectors.list.isEmpty { none("Connectors") }
        ForEach(x.connectors.list, id: \.name.str) { c in line { Text(c.name.str).fontWeight(.medium).lineLimit(1).help(c.name.str); Spacer(minLength: 8); state(c.state.str) }.accessibilityElement(children: .combine) }
    }
    private func state(_ s: String) -> Tag {
        switch s { case "ready": Tag("Ready", .good); case "starting": Tag("Starting", .busy); case "sign-in": Tag("Sign in first", .warn); case "off": Tag("Switched off"); default: Tag("Not working", .bad) }
    }
    @ViewBuilder private var skills: some View {
        let all = x.skills.list
        if all.isEmpty { none("Skills") } else {
            Button { withAnimation(.snappy(duration: 0.28)) { open.toggle() } } label: { line { Text(Words.plural(all.count, "skill")).fontWeight(.medium); Spacer(minLength: 8); Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Look.ink3).rotationEffect(.degrees(open ? 90 : 0)) }.contentShape(Rectangle()) }
                .buttonStyle(.plain).accessibilityLabel(Words.plural(all.count, "skill")).accessibilityValue(open ? "Expanded" : "Collapsed")
            if open {
                ScrollView { VStack(alignment: .leading, spacing: 10) { ForEach(all, id: \.name.str) { s in
                    VStack(alignment: .leading, spacing: 1) { Text("/\(s.name.str)").fontWeight(.medium); if s.about.has { Text(s.about.str).font(.system(size: 12.5)).quiet().lineLimit(2).help(s.about.str) } }.frame(maxWidth: .infinity, alignment: .leading).accessibilityElement(children: .combine)
                } }.padding(.horizontal, 16).padding(.vertical, 12).onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 } }.scrollBounceBehavior(.basedOnSize).frame(height: min(height, 340))
            }
        }
    }
    private func none(_ name: String) -> some View { line { Text(name).fontWeight(.medium); Spacer(minLength: 8); Text("None yet").quiet() }.accessibilityElement(children: .combine) }
    private func line(@ViewBuilder _ content: () -> some View) -> some View { HStack(spacing: 14, content: content).padding(.horizontal, 16).padding(.vertical, 8).frame(maxWidth: .infinity, minHeight: 46, alignment: .leading) }
}
