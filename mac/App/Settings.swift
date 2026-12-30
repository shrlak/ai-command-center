// Settings: a bar of tabs that stays at the top, and below it one pane at a time.
import AppKit
import SwiftUI

private enum SettingsTab: String, CaseIterable, Identifiable {
    case general, widget, notifications, ais, skills, snippets, sync, github, cloudflare, iphone, backup, updates
    var id: String { rawValue }
    var name: String { switch self { case .ais: "AIs"; case .github: "GitHub"; case .iphone: "iPhone"; default: rawValue.capitalized } }
    var title: String { self == .skills ? "Skills and connectors" : self == .snippets ? "Snippets and labels" : name }
    var symbol: String { switch self { case .general: "slider.horizontal.3"; case .widget: "macwindow"; case .notifications: "bell"; case .skills: "sparkles"; case .snippets: "text.quote"; case .backup: "externaldrive"; case .iphone: "iphone"; case .sync: "arrow.triangle.2.circlepath"; default: "arrow.down.circle" } }
}

struct SettingsPage: View {
    @Environment(Store.self) private var store
    @Environment(\.room) private var room
    @Kept("settingsPane") private var last = "general"
    @Namespace private var lens
    /// The one in the address, or the one you had open last.
    private var pane: SettingsTab { SettingsTab(rawValue: store.route.id ?? "") ?? SettingsTab(rawValue: last) ?? .general }
    var body: some View {
        ZStack { Page(title: pane.title, width: 780) { Loaded(store.state, rows: 4) { _ in content } }.id(pane).transition(.opacity) }
            .safeAreaInset(edge: .top, spacing: 0) { bar }
            .onChange(of: store.route, initial: true) { if store.route.section == .settings, let t = SettingsTab(rawValue: store.route.id ?? "") { last = t.rawValue } }
    }
    @ViewBuilder private var content: some View {
        switch pane {
        case .general: GeneralPane()
        case .widget: WidgetPane()
        case .notifications: NotifyPane()
        case .ais: AIsPane()
        case .skills: ExtrasPane()
        case .snippets: VStack(alignment: .leading, spacing: 24) { SnippetList(); LabelList() }
        case .sync: SyncPane()
        case .github: GithubPane()
        case .cloudflare: CloudflarePane()
        case .iphone: PhonePane()
        case .backup: BackupPane()
        case .updates: UpdatesPane()
        }
    }

    // ---- The bar ----
    private var bar: some View {
        Group {
            if room > 900 { tabs } else { ScrollViewReader { r in ScrollView(.horizontal) { tabs.padding(.horizontal, 12) }.scrollIndicators(.hidden).onChange(of: pane, initial: true) { r.scrollTo(pane.id, anchor: .center) } } }
        }.frame(maxWidth: .infinity).padding(.top, 4).padding(.bottom, 8)
    }
    private var tabs: some View {
        HStack(spacing: 0) { ForEach(SettingsTab.allCases) { t in tab(t) } }
            .padding(4).glass(RoundedRectangle(cornerRadius: 24, style: .continuous)).focusable(interactions: .activate).onKeyPress(keys: [.leftArrow, .rightArrow, .home, .end]) { step($0.key) }
            .accessibilityElement(children: .contain).accessibilityLabel("Settings")
    }
    private func tab(_ t: SettingsTab) -> some View {
        let on = t == pane, new = t == .updates && store.l.update.has
        return Button { store.go(.settings, t.rawValue) } label: {
            VStack(spacing: 3) { icon(t).frame(height: 24); Text(t.name).font(.system(size: 12, weight: .medium)).lineLimit(1).fixedSize() }
                .foregroundStyle(on ? Look.ink : Look.ink2).padding(.horizontal, 6).padding(.top, 7).padding(.bottom, 7).frame(minWidth: 66)
                .overlay(alignment: .topTrailing) { if new { Circle().fill(Look.red).frame(width: 7, height: 7).padding(.top, 7).padding(.trailing, 20) } }
                .background { if on { RoundedRectangle(cornerRadius: 20, style: .continuous).fill(Look.fill2).matchedGeometryEffect(id: "lens", in: lens) } }.contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        }.buttonStyle(.plain).id(t.id).accessibilityLabel(new ? "\(t.name), new version" : t.name).accessibilityAddTraits(on ? .isSelected : [])
    }
    @ViewBuilder private func icon(_ t: SettingsTab) -> some View {
        switch t {
        case .ais: let used = store.used; HStack(spacing: 1) { ForEach(used, id: \.self) { Avatar(ai: $0, size: used.count > 3 ? 14 : 17) } }.accessibilityHidden(true)
        case .github: Logo(name: "github", size: 20)
        case .cloudflare: Logo(name: "cloudflare", size: 22)
        default: Image(systemName: t.symbol).font(.system(size: 17)).accessibilityHidden(true)
        }
    }
    private func step(_ k: KeyEquivalent) -> KeyPress.Result {
        let all = SettingsTab.allCases, i = all.firstIndex(of: pane) ?? 0
        let n = k == .home ? 0 : k == .end ? all.count - 1 : (i + (k == .rightArrow ? 1 : -1) + all.count) % all.count
        store.go(.settings, all[n].rawValue); return .handled
    }
}
extension Store {
    /// The AIs in use here: those whose tool is installed or that have a chat here.
    var used: [String] { ais }
}

// ---- General ----
private struct GeneralPane: View {
    @Environment(Store.self) private var store
    @State private var login = false
    /// What you just picked, until the engine says the same.
    @State private var look: String?
    var body: some View {
        let s = store.settings, appearance = s.ui.appearance.str
        VStack(alignment: .leading, spacing: 24) {
            Inset {
                Setting("Your name") { Saved("What the AIs call you", s.name.str) { store.set(["name": $0]) }.multilineTextAlignment(.trailing).frame(width: 220).accessibilityLabel("Your name") }
                Setting("Appearance") { Segments("Appearance", look ?? appearance, [Choice("auto", "Auto"), Choice("light", "Light"), Choice("dark", "Dark")]) { show($0) } }
                Setting("Open at login", "Starts with your Mac, so the widget is always there") { Switch("Open at login", login) { System.shared.openAtLogin = $0; login = System.shared.openAtLogin } }
                QuickKeys()
                TidyUp()
                Setting("Find chats with Spotlight", "⌘Space also finds your chats and groups, by title, project and last message") { Switch("Find chats with Spotlight", Spotlight.shared.on) { Spotlight.shared.turn($0) } }
            }
            Inset("Your data", foot: "Chats, settings and tokens stay in that folder. What you write goes to the AIs in that chat or group, through their own apps, signed in as you.") { Setting("Stored on this computer only", s.dataDir.str).textSelection(.enabled) }
        }
        .onChange(of: appearance) { look = nil }.onAppear { login = System.shared.openAtLogin }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in login = System.shared.openAtLogin }
    }
    private func show(_ v: String) { look = v; Task { let ok = await store.attempt { try await API.call("settings", ["ui": ["appearance": v]]) }; if !ok { look = nil } } }
}
/// Chats that have been quiet for long go to Done by themselves, if you want that.
private struct TidyUp: View {
    @Environment(Store.self) private var store
    @State private var feed = Feed("settings", "tidy")
    private static let days: [(id: String, name: String)] = [(id: "0", name: "Off"), (id: "14", name: "After 2 weeks"), (id: "30", name: "After 30 days"), (id: "90", name: "After 90 days")]
    var body: some View {
        let now = store.settings.tidy.int, last = feed.data?.last ?? .null, n = last["count"].int
        Setting("Tidy up quiet chats", now == 0 ? "Moves chats where nothing happens any more to Done. Pinned, labeled, starred and unread ones stay" : last.has && n > 0 ? "\(Words.plural(n, "chat")) moved to Done \(last.at.date.map { Words.ago($0) } ?? "")" : "Pinned, labeled, starred and unread chats stay where they are") {
            HStack(spacing: 10) {
                if last.has, n > 0 { Button("Undo") { store.call("tidy/undo", ["at": last.at.any]) }.buttonStyle(.wordy) }
                Pop("Tidy up quiet chats", "\(now)", TidyUp.days) { store.set(["tidy": Int($0) ?? 0]) }
            }
        }.task { await feed.follow("tidy") }
    }
}
/// Asking from any app. macOS or another app may already use the keys, and then this says so.
private struct QuickKeys: View {
    private static let keys: [(id: String, name: String)] = [(id: "Alt+Shift+Space", name: "⌥⇧Space"), (id: "Command+Shift+Space", name: "⌘⇧Space"), (id: "Alt+Space", name: "⌥Space"), (id: "Control+Alt+Q", name: "⌃⌥Q"), (id: "", name: "Off")]
    @Environment(Store.self) private var store
    @State private var refused: String?
    var body: some View {
        let now = store.settings.ui.quick.str, name = QuickKeys.keys.first { $0.id == now }?.name ?? now, taken = !now.isEmpty && System.shared.quickRefused
        Setting("Quick question", refused.map { "Another app already uses \($0). Pick different keys." } ?? (taken ? "Another app already uses \(name). Pick different keys." : "These keys open a small window over any app, where you ask an AI. For words you selected, right-click them and choose Services, Ask AI Command Center")) {
            HStack(spacing: 8) {
                if taken || refused != nil { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Look.amber).accessibilityHidden(true) }
                Pop("Keys for a quick question", now, QuickKeys.keys) { k in
                    // The keys from before stay if another app has these.
                    if System.shared.tryQuick(k) { refused = nil; store.set(["ui": ["quick": k]]) } else { refused = QuickKeys.keys.first { $0.id == k }?.name ?? k }
                }
            }
        }
    }
}

// ---- Widget ----
private struct WidgetPane: View {
    @Environment(Store.self) private var store
    var body: some View {
        let ui = store.settings.ui
        Inset {
            Setting("Float above other apps", "A tiny strip at the edge of every screen, also over full-screen apps. Drag it anywhere.") { Switch("Float above other apps", ui.widget.isTrue) { set("widget", $0) } }
            Setting("Show chat titles", "Turn this off when others can see your screen") { Switch("Show chat titles in the widget", ui.widgetTitles.isTrue) { set("widgetTitles", $0) } }
            Setting("Show memory and network", "How full this computer’s memory is, and how fast it’s downloading") { Switch("Show memory and network in the widget", ui.widgetMac.isTrue) { set("widgetMac", $0) } }
        }
    }
    private func set(_ key: String, _ on: Bool) { store.set(["ui": [key: on]]) }
}

// ---- AIs ----
private struct AIsPane: View {
    /// What each choice means, in one line.
    private static let means = [
        "read": "They look at files in the chat’s folder and change nothing",
        "edit": "They change files in the chat’s folder. ChatGPT may also run commands there, without internet",
        "run": "They also run commands. Claude asks before most of them, the others are kept to the chat’s folder",
        "all": "They change and delete files, run commands and use the web, anywhere on this computer. You don’t see a command before it runs",
    ]
    private static let may: [(id: String, name: String)] = Words.may.map { (id: $0.0, name: $0.1) }
    @Environment(Store.self) private var store
    var body: some View {
        let may = store.settings.may.str, more = may == "run" && store.used.contains("grok") ? ". Grok runs them only in group chats" : ""
        VStack(alignment: .leading, spacing: 24) {
            Inset {
                Setting("What the AIs may do", (AIsPane.means[may] ?? "") + more) { Pop("What the AIs may do", may, AIsPane.may) { store.set(["may": $0]) } }
                Setting("Continue by itself", "When a limit stops a chat, it goes on as soon as the limit resets") { Switch("Continue by itself when a limit resets", store.settings.autoContinue.isTrue) { store.set(["autoContinue": $0]) } }
            }
            ForEach(Store.order.filter { store.ai($0).has }, id: \.self) { PlanInset(ai: $0) }
            if store.s.guests.duet.has { GuestInset(ai: "duet") }
        }
    }
}
private struct FaceTitle: View { let ai: String; var body: some View { HStack(spacing: 9) { Avatar(ai: ai, size: 26).accessibilityHidden(true); Text(Words.name(ai)) } } }
/// One AI: its tool, what its plan costs, and when the plan renews.
private struct PlanInset: View {
    let ai: String
    @Environment(Store.self) private var store
    var body: some View {
        let plan = store.settings.plans[ai]
        Inset {
            SetUp(ai: ai)
            Setting("Price a month") { Saved("US dollars", written(plan.price)) { price($0) }.multilineTextAlignment(.trailing).monospacedDigit().frame(width: 160).accessibilityLabel("Price a month") }
            Setting("Renews on day") { Saved("1 to 31", written(plan.renewsOn)) { day($0) }.multilineTextAlignment(.trailing).monospacedDigit().frame(width: 160).accessibilityLabel("Renews on day") }
            Setting("Keep for yourself", "Tasks that start by themselves leave this much of every limit alone") { Pop("Keep for yourself", "\(store.settings.keep[ai].int)", PlanInset.shares) { store.set(["keep": [ai: Int($0) ?? 0]]) } }
        } head: { FaceTitle(ai: ai) }
    }
    private static let shares: [(id: String, name: String)] = [(id: "0", name: "Nothing")] + [10, 20, 30, 50, 70].map { (id: String($0), name: "\($0)%") }
    private func written(_ n: JSON) -> String { n.double.map { $0 == $0.rounded() && abs($0) < 1e12 ? String(Int($0)) : String($0) } ?? "" }
    private func price(_ text: String) {
        // 1,000 is a thousand, and 19,99 is what many write for 19.99.
        let plain = text.replacingOccurrences(of: "$", with: "").trimmingCharacters(in: .whitespaces), t = plain.replacingOccurrences(of: ",", with: plain.contains(/^\d{1,3}(,\d{3})+(\.\d+)?$/) ? "" : ".")
        if t.isEmpty { keep("price", NSNull()) } else if let n = Double(t), n.isFinite { keep("price", n) } else { store.toast("The price has to be a number.") }
    }
    private func day(_ text: String) {
        let t = text.trimmingCharacters(in: .whitespaces)
        if t.isEmpty { keep("renewsOn", NSNull()) } else if let n = Int(t) { keep("renewsOn", n) } else { store.toast("The renewal day has to be between 1 and 31.") }
    }
    private func keep(_ key: String, _ value: Any) {
        var plan: [String: Any] = store.settings.plans[ai].any as? [String: Any] ?? [:]
        plan[key] = value; store.set(["plans": [ai: plan]])
    }
}
/// An AI without a ring of its own, so what's left of its plan shows here.
private struct GuestInset: View {
    let ai: String
    private static let about = ["duet": "In group chats Duet only talks. It uses your Claude plan. The app reaches it through a small Claude Code session called “AI Command Center”, which does nothing but pass messages on. Settings, Sync shows how your own chats with Duet get here."]
    @Environment(Store.self) private var store
    var body: some View {
        Inset(foot: GuestInset.about[ai] ?? "") {
            SetUp(ai: ai)
            ForEach(store.s.guests[ai].limits.list) { l in Setting("\(l.label.str) limit") { Text(left(l)).monospacedDigit() } }
        } head: { FaceTitle(ai: ai) }
    }
    private func left(_ l: JSON) -> String {
        if l.expired.isTrue { return "Not known since it was reset" }
        let until: String = l.resetsAt.date.map { ", resets \(Words.when($0))" } ?? ""
        return "\(l.left.int)% left\(until)"
    }
}

// ---- GitHub and Cloudflare ----
/// A token to paste. It goes to the engine, which tries it at once, and is never shown again.
private struct TokenForm: View {
    let key: String, name: String, saved: Bool; let check: (Bool) async throws -> Void
    @State private var text = ""
    @State private var error: String?
    @State private var busy = false
    private var typed: Binding<String> { Binding { text } set: { if $0 != text { text = $0; error = nil } } }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Named(saved ? "Replace the saved \(name) token" : "\(name) token") { SecureField("", text: typed).field().onSubmit(connect) }
            if let error { ErrorText(error) }
            HStack(spacing: 12) {
                Button(busy ? "Checking" : "Connect \(name)", action: connect).buttonStyle(.primary)
                if saved { Button("Disconnect") { store("") }.buttonStyle(.pill) }
            }.disabled(busy)
        }
    }
    private func connect() {
        guard !busy else { return }
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { error = "Paste the token first." } else { store(t) }
    }
    private func store(_ token: String) {
        busy = true; error = nil
        Task { do { try await API.call("settings", [key: token]); text = ""; try await check(!token.isEmpty) } catch { self.error = error.localizedDescription }; busy = false }
    }
}
/// How a service is connected, in one line.
private struct Standing: View { let name: String, hint: String, ready: Bool; var body: some View { Inset { Setting(name, hint) { if ready { Tag("Ready", .good) } } } } }

private struct GithubPane: View {
    @Environment(Store.self) private var store
    var body: some View {
        let g = store.s.github, on = g.connected.isTrue, token = g.via.str == "token", saved = store.settings.hasGithubToken.isTrue
        let name: String = on ? "Connected as \(g.login.str)" : g.checking.isTrue ? "Checking" : "Not connected"
        let hint: String = on ? (token ? "With the token you saved here" : "Through the GitHub command-line tool") : g.error.string ?? "Shows pull requests, issues and builds of your projects"
        VStack(alignment: .leading, spacing: 24) {
            Standing(name: name, hint: hint, ready: on)
            if !(on && !token), !(g.checking.isTrue && !saved) {
                Inset(saved ? "Token" : "Connect with a token") { VStack(alignment: .leading, spacing: 14) {
                    VStack(alignment: .leading, spacing: 8) {
                        SetupStep(1) { Text("[Create a fine-grained token](https://github.com/settings/personal-access-tokens/new)") }
                        SetupStep(2) { Text("Give it access to your repositories, with read-only access to Contents, Issues, Pull requests and Actions. Choose “Read and write” for Issues if you want to turn answers into issues.") }
                        SetupStep(3) { Text("Paste it here. It’s saved on this computer only.") }
                    }
                    TokenForm(key: "githubToken", name: "GitHub", saved: saved, check: check)
                }.padding(16) }
            }
        }
    }
    private func check(_ given: Bool) async throws {
        let r = try await API.call("github?fresh=1")
        if given, !r.connected.isTrue { throw Trouble(r.error.string ?? "GitHub didn’t accept the token.") }
        store.toast(given ? "Connected as \(r.login.str)." : "GitHub disconnected.")
    }
}
private struct CloudflarePane: View {
    @Environment(Store.self) private var store
    @State private var feed = Feed("settings")
    var body: some View {
        let saved = store.settings.hasCloudflareToken.isTrue, d = feed.data ?? .null, on = d.connected.isTrue
        let name: String = on ? "Connected to \(d.accounts.list.map(\.name.str).joined(separator: ", "))" : saved && feed.data == nil && feed.error == nil ? "Checking" : "Not connected"
        VStack(alignment: .leading, spacing: 24) {
            Standing(name: name, hint: on ? found(d) : d.error.string ?? feed.error ?? "Shows your Workers, Pages sites, databases and buckets", ready: on)
            Inset(saved ? "Token" : "Connect with a token") { VStack(alignment: .leading, spacing: 14) {
                VStack(alignment: .leading, spacing: 8) {
                    SetupStep(1) { Text("[Create an API token](https://dash.cloudflare.com/profile/api-tokens) with the template “Read all resources”.") }
                    SetupStep(2) { Text("Paste it here. It’s saved on this computer only.") }
                }
                TokenForm(key: "cloudflareToken", name: "Cloudflare", saved: saved, check: check)
            }.padding(16) }
        }.task(id: saved) { await feed.follow(saved ? "cloudflare" : nil) }
    }
    private func found(_ d: JSON) -> String {
        let gaps: [String] = d.gaps.list.map(\.str)
        return "\(Words.plural(d.items.list.count, "item")) found" + (gaps.isEmpty ? "" : ". The token can’t list \(gaps.joined(separator: ", "))")
    }
    private func check(_ given: Bool) async throws {
        let r = try await API.call("cloudflare?fresh=1")
        if given, !r.connected.isTrue { throw Trouble(r.error.string ?? "Cloudflare didn’t accept the token.") }
        await feed.load(); store.toast(given ? "Cloudflare connected." : "Cloudflare disconnected.")
    }
}
