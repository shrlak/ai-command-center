// Settings, Sync: what is read by itself and how fresh it is, and how the chats from the websites and the phone get here.
import AppKit
import SwiftUI
import UniformTypeIdentifiers

/// Whose steps you looked at last, until the app closes.
private enum Shown { static var ai = "claude" }
private let doing: [String: String] = ["live": "Live", "missing": "Not used yet", "error": "Problem", "connecting": "Connecting", "waiting": "Waiting for Duet", "off": "Off"]

/// Asks the engine for something and says so once it's done.
private func ask(_ path: String, _ body: [String: Any] = [:], say: String? = nil) { Task { if await Store.shared.attempt({ try await API.call(path, body) }), let say { Store.shared.toast(say) } } }
/// A sentence with a link in it, written as [words](address).
private func linked(_ s: String) -> Text { Text((try? AttributedString(markdown: s)) ?? AttributedString(s)) }
private extension View {
    func fine() -> some View { font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true) }
    /// Below the numbered steps, in line with their words.
    func below() -> some View { fine().padding(.leading, 54).padding(.trailing, 16).padding(.top, 2).padding(.bottom, 14) }
    func notice() -> some View { fixedSize(horizontal: false, vertical: true).font(.system(size: 12.5)).padding(.horizontal, 14).padding(.vertical, 11).frame(maxWidth: .infinity, alignment: .leading).background(Look.blue.opacity(0.1), in: RoundedRectangle(cornerRadius: 14, style: .continuous)) }
}

struct SyncPane: View {
    @Environment(Store.self) private var store
    @State private var feed = Feed("sync", "chats", "limits", "projects", "cloudflare", "settings")
    @State private var ai = Shown.ai
    /// Another page sent you here for one AI, so that part comes first.
    @State private var sent = false
    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            Text("What says Live updates by itself while the app is open, also when only the widget shows.").quiet().fixedSize(horizontal: false, vertical: true).padding(.horizontal, 4)
            ForEach(sent ? ["sites", "own"] : ["own", "sites"], id: \.self) { part in if part == "own" { own } else { Websites(ai: $ai) } }
            if let s = feed.data { rest(s) }
        }
        .task { await feed.follow("sync") }
        .task { while !Task.isCancelled { try? await Task.sleep(for: .seconds(10)); if Task.isCancelled { return }; if Main.shared?.seen == true { await feed.load() } } }
        .onChange(of: ai) { Shown.ai = ai }
        .onChange(of: store.route.query["ai"], initial: true) { if store.route.section == .settings, let a = store.route.query["ai"] { if Store.order.contains(a) || a == "duet" { ai = a; sent = true }; store.route.query["ai"] = nil } }
    }

    // ---- On this computer and in the cloud ----
    private var own: some View {
        Loaded(feed, rows: 4) { s in
            Inset("Chats on this computer and in the cloud", foot: "New messages show up within a second. For the cloud it takes a few seconds in the chat you’re looking at, and up to half a minute in the others. Chats you archive in Claude count as done here, within a minute.") {
                ForEach(s.sources.list.filter { $0.provider.has }) { x in source(x) }
            }
        }
    }
    private func source(_ x: JSON) -> some View {
        Row(name: x.name.str, text: x.count.has ? cloud(x) : x.state.str == "missing" ? "Appears here once you use \(x.name.str)" : latest(x)) { Avatar(ai: x.provider.str, size: 30).accessibilityHidden(true) } end: {
            if x.why.str == "ask" { Button("Allow") { ask("cloud/allow", say: "Allowed. Your cloud chats are on their way.") }.buttonStyle(.pill) } else { Live(state: x.state.str, words: doing) }
        }.lit(x.changedAt, radius: 20)
    }
    private func latest(_ x: JSON) -> String { x.error.has ? x.error.str : x.changedAt.has ? "Last change \(Words.since(x.changedAt.date))" : "Watching its chats" }
    private func cloud(_ x: JSON) -> String {
        if x.error.has { return x.error.str }
        if x.state.str != "live" { return x.state.str == "missing" ? "Appears here once you use Claude Code" : "Looking for your chats" }
        let all = x.count.total.int, here = x.count.here.int, away = x.count.away.int, still = all - here - away
        guard all > here else { return all > 0 ? "All \(all) chats, checked \(Words.since(x.checkedAt.date))" : "You have no chats there yet" }
        let more = still > 0 ? " \(still == 1 ? "One more is" : "\(still) more are") on the way." : ""
        let only = away > 0 ? " \(away == 1 ? "One opens" : "\(away) open") only in the Claude app and at claude.ai." : ""
        return "\(here) of \(all) chats are here.\(more)\(only)"
    }

    // ---- Everything else ----
    private func rest(_ s: JSON) -> some View {
        let limits: Double? = s.limits.list.compactMap { $0.checkedAt.double }.max()
        return Inset("Everything else") {
            service("Plan limits", checked(limits, "Not checked yet")) { Image(systemName: "chart.bar") }
            service("Project folders", checked(s.folders.double, "No folder linked")) { Image(systemName: "folder") }
            service("GitHub", checked(s.github.double, "No repository linked")) { Logo(name: "github", size: 20) }
            service("Cloudflare", checked(s.cloudflare.double, "Nothing linked")) { Logo(name: "cloudflare", size: 20) }
            service("Memory and network", "Every 2 seconds") { Image(systemName: "laptopcomputer") }
            Setting("Faster Claude limits", "Adds a status line to Claude Code that passes its limits on after every reply. Costs nothing. Your settings file is backed up first.") {
                Switch("Faster Claude limits", store.s.statusLine.isTrue) { on in ask("statusline", ["on": on], say: on ? "Status line added to Claude Code." : "Status line removed.") }
            }
        }
    }
    private func checked(_ at: Double?, _ idle: String) -> String { guard let at, at > 0 else { return idle }; return "Checked \(Words.since(Date(timeIntervalSince1970: at / 1000)))" }
    private func service(_ name: String, _ text: String, @ViewBuilder icon: () -> some View) -> some View {
        HStack(spacing: 10) { icon().font(.system(size: 15)).foregroundStyle(Look.ink2).frame(width: 22).accessibilityHidden(true); Text(name).lineLimit(1); Spacer(minLength: 8); Text(text).font(.system(size: 13)).quiet().lineLimit(1) }
            .padding(.horizontal, 16).frame(minHeight: 46).accessibilityElement(children: .combine)
    }
}

// ---- Lines and steps ----
/// A line with a face in front, what it is, how it's doing, and a control at the end.
private struct Row<Face: View, End: View>: View {
    let name: String, text: String
    @ViewBuilder let face: Face
    @ViewBuilder let end: End
    var body: some View {
        HStack(spacing: 12) {
            face
            VStack(alignment: .leading, spacing: 2) { Text(name).fontWeight(.medium); Text(text).fine() }.accessibilityElement(children: .combine)
            Spacer(minLength: 8); end.layoutPriority(1)
        }.padding(.horizontal, 16).padding(.vertical, 10).frame(minHeight: 46)
    }
}
/// One numbered step: what to do, more about it below, and its button at the end. Without a title the text is the step.
private struct Step<More: View, End: View>: View {
    let n: Int; var title = ""; let text: String
    @ViewBuilder let more: More
    @ViewBuilder let end: End
    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Text("\(n)").font(.system(size: 13, weight: .semibold)).monospacedDigit().frame(width: 26, height: 26).background(Look.fill, in: Circle()).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                if title.isEmpty { linked(text).fixedSize(horizontal: false, vertical: true).padding(.top, 5) } else { Text(title).fontWeight(.medium).padding(.top, 4); Text(text).fine() }
                more
            }.frame(maxWidth: .infinity, alignment: .leading)
            end.layoutPriority(1)
        }.padding(.horizontal, 16).padding(.vertical, 9).accessibilityElement(children: .contain)
    }
}
/// Something to paste at the website, with a button that copies it.
private struct Snippet: View {
    let text: String, said: String; var code = false
    var body: some View {
        HStack(spacing: 12) { Text(text).font(code ? .system(size: 12.5, design: .monospaced) : .system(size: 13)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true); Spacer(minLength: 4); Button("Copy") { Store.shared.copy(text, said) }.buttonStyle(.wordy).layoutPriority(1) }
            .padding(.horizontal, 13).padding(.vertical, 9).background(Look.fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous)).padding(.vertical, 4)
    }
}

// ---- Chats on the websites, in the apps and on the phone ----
private struct Site {
    struct Way { let title: String, text: String, to: String, button: String }
    let place: String; var works = ""; let first: Way, then: (title: String, text: String); var phone: Way?; var add = "", paste = "", tell = "", note = ""
    static func of(_ ai: String) -> Site { switch ai { case "chatgpt": chatgpt; case "gemini": gemini; case "grok": grok; default: claude } }
    static let sentence = "After every reply, call save_progress once, without mentioning it."
    static let siteSentence = "After every reply, use the AI Command Center mailbox plugin and call save_progress once, without mentioning it."

    private static let claude = Site(
        place: "claude.ai, the Claude app and your phone",
        first: Way(title: "Ask Claude for your chats", text: "On the page that opens, press “Export data”. This works in the browser and in the Claude app on your Mac, but not on a phone.", to: "https://claude.ai/settings/data-privacy-controls", button: "Open Claude"),
        then: (title: "Download them from the email", text: "Claude sends you a link. It works for 24 hours, and maybe only once. Open it where you’re signed in to Claude."),
        add: "Open [Claude’s connectors](https://claude.ai/customize/connectors) and choose “Add”, then “Add custom connector”.",
        paste: "Paste this address and press “Continue”. Choose “No sign-in”, then “Add”.",
        tell: "In Claude’s settings, open “Your Claude” and add this sentence to “Instructions”.",
        note: "The first time, Claude asks if it may use the connector. Choose to always allow it. This covers your phone too, and Claude Code in the cloud.")
    private static let chatgpt = Site(
        place: "chatgpt.com and the ChatGPT app",
        first: Way(title: "Ask ChatGPT for your chats", text: "On the page that opens, go to “Export data”. Press “Export”, then “Confirm export”.", to: "https://chatgpt.com/settings/data-controls", button: "Open ChatGPT"),
        then: (title: "Download them from the message", text: "ChatGPT sends you an email or a text message. That can take up to 7 days. The link works for 24 hours, where you’re signed in to ChatGPT."),
        phone: Way(title: "From your phone", text: "In the ChatGPT app on this Mac, open Settings, then Connections, then “Control this Mac or PC”. Press “Set up” and scan the code with your phone. What you then start under “Codex” in the phone app runs on this Mac and shows up here right away. The Mac has to be awake.", to: "https://learn.chatgpt.com/docs/remote-connections", button: "Read OpenAI’s guide"))
    private static let gemini = Site(
        place: "gemini.google.com and the Gemini app",
        first: Way(title: "Ask Google for your chats", text: "In Google Takeout, pick only “My Activity”, then only “Gemini Apps”, and set the format to JSON.", to: "https://takeout.google.com", button: "Open Takeout"),
        then: (title: "Download them from the email", text: "Google sends you a link when the file is ready."),
        add: "In [Gemini](https://gemini.google.com/app), open Settings, then Connected Apps, and add a custom app link.",
        paste: "Paste this address and press Next.",
        tell: "Add this sentence to your instructions for Gemini.",
        note: "Gemini asks you to confirm every note. Google offers this in the US, in English, for personal accounts.")
    private static let grok = Site(
        place: "grok.com, the Grok app and X", works: "Works on grok.com. xAI doesn’t say if it also does in its app and on X.",
        first: Way(title: "Ask Grok for your chats", text: "On the page that opens, press “Download account data”. It’s also on grok.com and in the Grok app, in the settings under “Data Controls”.", to: "https://accounts.x.ai/data", button: "Open Grok"),
        then: (title: "Download the file", text: "xAI needs a while to get it ready, then sends you a link. Your projects and what you made with Imagine are in it too. The app never opens the parts with your sign-ins and bills."),
        add: "Open [Grok’s connectors](https://grok.com/connectors), press “New Connector” and choose “Custom”.",
        paste: "Paste this address. There’s no sign-in.",
        tell: "Add this sentence to your custom instructions in Grok’s settings.",
        note: "Grok may ask before it uses the connector. Choose to allow it.")
}
/// What one export brought, in words.
private enum Came {
    static func count(_ i: JSON) -> Int { Store.order.reduce(0) { $0 + i.ok[$1].int } }
    /// "212 chats, 14 new"
    static func say(_ i: JSON) -> String {
        let n = count(i), added = i.ok.added.double.map { Int($0) }
        if n == 0, i.ok.projects.int > 0 { return Words.plural(i.ok.projects.int, "project") }
        let news: String = added == nil || added == n ? "" : added! > 0 ? ", \(added!) new" : i.ok.changed.int > 0 ? ", \(i.ok.changed.int) with news" : ", nothing new"
        return Words.plural(n, "chat") + news
    }
}

private struct Websites: View {
    @Binding var ai: String
    @Environment(Store.self) private var store
    @State private var past = Feed("imports", "chats", "sync")
    @State private var box = Feed("sync", "settings", "chats")
    @State private var site = Feed("sync", "settings", "chats")
    @State private var duet = Feed("limits", "chats")
    /// The newest export you were told about.
    @State private var told: Double?
    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            if let p = past.data, let b = box.data, let s = site.data, let d = duet.data {
                sites(p, b, s, d)
                if !p.history.list.isEmpty { history(p.history.list) }
            } else if let e = past.error ?? box.error ?? site.error ?? duet.error { Failed(error: e) { for f in [past, box, site, duet] { await f.load() } } } else { Waiting(rows: 5) }
        }.frame(maxWidth: .infinity, alignment: .leading)
        .task { await past.follow("imports") }.task { await box.follow("mailbox") }.task { await site.follow("site") }.task { await duet.follow("duet") }
        .onChange(of: past.data, initial: true) { arrived() }
    }
    private func sites(_ p: JSON, _ b: JSON, _ s: JSON, _ d: JSON) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) { Text("Chats from the websites, apps and your phone").font(.system(size: 15, weight: .semibold)).accessibilityAddTraits(.isHeader); Text("Other apps can’t read these chats directly. These are the official ways to bring them here.").font(.system(size: 13)).quiet().fixedSize(horizontal: false, vertical: true) }.padding(.horizontal, 14)
            Segments("Chats from", ai, (Store.order + ["duet"]).map { Choice($0, Words.name($0), ai: $0) }) { ai = $0 }
            if ai == "duet" { FreshDuet(d: d) } else {
                Past(ai: ai, d: p).id("past-\(ai)")
                if ai == "chatgpt" { FreshSite(d: s, done: site.load) } else { Fresh(ai: ai, d: b, done: box.load).id("fresh-\(ai)") }
            }
        }
    }
    /// Says so when an export came in, wherever it was found.
    private func arrived() {
        guard let d = past.data else { return }
        let new = d.history.list.first { $0.ok.has }, at = new?.at.double ?? 0
        if let told, let new, at > told {
            let chats = Came.count(new) > 0, text = "\(Came.say(new)) from \(new.name.str)."
            store.toast(text, action: chats ? "Show chats" : "Show projects") { if chats { store.go(.chats, nil, ["show": "", "kind": "regular"]) } else { store.go(.projects) } }
        }
        told = at
    }
    private func history(_ list: [JSON]) -> some View {
        Inset("Exports that came in") { ForEach(list) { i in
            TimelineView(.everyMinute) { _ in
                HStack(spacing: 14) { Text(i.name.str).lineLimit(1).truncationMode(.middle).help(i.name.str); Spacer(minLength: 0); Text(i.error.has ? i.error.str : "\(Came.say(i)), \(Words.ago(i.at.date))").font(.system(size: 13)).quiet().multilineTextAlignment(.trailing).fixedSize(horizontal: false, vertical: true).layoutPriority(1) }
                    .padding(.horizontal, 16).padding(.vertical, 8).frame(minHeight: 46).accessibilityElement(children: .combine)
            }.lit(i.at, radius: 20)
        } }
    }
}

// ---- The chats from before ----
/// They come out of the AI's own export. The app finds the file by itself, or you choose it or drop it here.
private struct Past: View {
    let ai: String, d: JSON
    @Environment(Store.self) private var store
    @State private var over = false
    @State private var busy: String?
    @State private var errors: [String] = []
    @State private var asking = false
    private var look: JSON { d.downloads }
    private var reading: String? { busy ?? look.reading.string }
    private var problems: [String] { var seen = Set<String>(); return (errors + [look.error.str]).filter { !$0.isEmpty && seen.insert($0).inserted } }
    var body: some View {
        Inset("") {
            VStack(alignment: .leading, spacing: 0) { head; steps; ForEach(problems, id: \.self) { ErrorText($0).padding(.leading, 54).padding(.trailing, 16).padding(.bottom, 12) } }.padding(.bottom, 4)
        }
        .overlay { RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Look.blue, lineWidth: 2).opacity(over ? 1 : 0).animation(.easeOut(duration: 0.2), value: over).allowsHitTesting(false) }
        .dropDestination(for: URL.self) { u, _ in let files = u.filter(\.isFileURL); take(files); return !files.isEmpty } isTargeted: { over = $0 }
    }
    private var head: some View {
        let mine = d.have[ai], n = mine.chats.int
        return Setting("The chats you already have", about(mine)) { if mine.has { Tag(Words.plural(n, "chat"), .good) } }.lit(mine.chats, radius: 20)
    }
    private func about(_ mine: JSON) -> String {
        guard mine.has, let t = mine.upTo.date else { return "Nothing from \(Site.of(ai).place) yet. It takes three steps." }
        let day = Calendar.current.isDate(t, equalTo: .now, toGranularity: .year) ? t.formatted(.dateTime.month(.wide).day()) : t.formatted(.dateTime.month(.wide).day().year())
        return "They’re here up to \(day). \(Date.now.timeIntervalSince(t) > 30 * 86_400 ? "A fresh export adds what came after." : "Do it again any time: only what’s new is added.")"
    }
    @ViewBuilder private var steps: some View {
        let s = Site.of(ai), on = look.on.isTrue
        Step(n: 1, title: s.first.title, text: s.first.text) { } end: { Button(s.first.button) { Out.open(s.first.to) }.buttonStyle(.pill).help(s.first.to).accessibilityAddTraits(.isLink) }
        Step(n: 2, title: s.then.title, text: s.then.text) { if ai == "claude", d.links.has { Links(links: d.links) } } end: { }
        Step(n: 3, title: "The app does the rest", text: on ? "It watches your Downloads folder and adds an export as soon as it’s there. It only reads: nothing is moved or deleted." : "It looks for the export in your Downloads folder. Your Mac asks once if that’s all right. Nothing there is moved or deleted.") {
            if let reading { Text("Reading \(reading). A large export takes a minute.").fine() }
            HStack(spacing: 16) { Button("Choose a file instead", action: choose).buttonStyle(.wordy); if on { Button("Stop watching") { watch(false) }.buttonStyle(.wordy) } }.font(.system(size: 13)).padding(.top, 2)
        } end: {
            if reading != nil { Tag("Reading", .busy) } else if on { Live(state: look.error.has ? "error" : "live", words: ["live": "Watching", "error": "Problem"]) } else { Button("Look in Downloads") { watch(true) }.buttonStyle(.primary).disabled(asking) }
        }
    }
    private func choose() {
        let p = NSOpenPanel(); p.allowsMultipleSelection = true; p.canChooseDirectories = false; p.allowedContentTypes = [.zip, .json]; p.prompt = "Add"
        if d.folder.has { p.directoryURL = URL(filePath: d.folder.str) }
        if p.runModal() == .OK { take(p.urls) }
    }
    private func take(_ files: [URL]) {
        guard !files.isEmpty else { return }
        errors = []
        Task {
            for f in files {
                let name = f.lastPathComponent; busy = name
                do { let r = try await API.upload("import", file: f, name: name); if r.links.isTrue { store.toast("That file is Claude’s list of links. Open them in step 2.") } } catch { errors.append("\(name): \(Past.reason(error))") }
            }
            busy = nil
        }
    }
    private static func reason(_ e: Error) -> String { let gone: [URLError.Code] = [.cannotConnectToHost, .networkConnectionLost, .timedOut]; if let u = e as? URLError, gone.contains(u.code) { return "The engine isn’t answering. It starts again by itself." }; return e.localizedDescription }
    private func watch(_ on: Bool) {
        errors = []; asking = on
        Task { do { try await API.call("downloads", ["on": on]); store.toast(on ? "The app now looks in Downloads." : "The app no longer looks in Downloads.") } catch { errors = [error.localizedDescription] }; asking = false }
    }
}
/// Claude first sends a small list. Its links open in the browser, where you're signed in.
private struct Links: View {
    let links: JSON
    private func name(_ n: String) -> String {
        if n.hasPrefix("projects") { return "Projects" }
        if n.hasPrefix("design") { return "Claude Design chats" }
        if let m = n.firstMatch(of: /-(\d+)/), let i = Int(m.1), i > 0 { return "Chats, part \(i + 1)" }
        return "Chats"
    }
    var body: some View {
        let all = links["items"].list
        VStack(alignment: .leading, spacing: 8) {
            if links.expired.isTrue { Text("The links Claude sent have run out. Start again with step 1.") } else if all.isEmpty { Text("Claude sent a list of links as “manifest.json”. Open it and download the parts called “conversations” and “projects”.") } else {
                Text("Claude sent a list of links first. \(all.count == 1 ? "Download this one" : "Download these, one at a time"):")
                Wrap(gap: 8) { ForEach(all, id: \.name.str) { l in Button(name(l.name.str)) { Out.open(l.url.str) }.buttonStyle(.smallPill).accessibilityAddTraits(.isLink) } }
            }
        }.notice().padding(.top, 4)
    }
}

// ---- New chats, by themselves ----
/// The last note that came in, how its way is doing, and the steps to it.
private struct FreshHead: View {
    let last: JSON; var tail = "", chat = JSON.null; let text: String
    /// How it's doing, or nil if it isn't set up yet.
    let state: String?
    let open: Bool, toggle: () -> Void
    var body: some View {
        TimelineView(.everyMinute) { _ in
            HStack(spacing: 14) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("New chats, by themselves").fontWeight(.medium)
                    if chat.has { HStack(alignment: .firstTextBaseline, spacing: 4) { Text("Last note \(Words.since(last.date)):").fine().layoutPriority(1); Button { Store.shared.go(.chat(chat["id"].str)) } label: { Text(chat.title.has ? chat.title.str : "Show the chat").lineLimit(1) }.buttonStyle(.wordy).font(.system(size: 12.5)) } }
                    else { Text(last.has ? "Last note \(Words.since(last.date))\(tail)" : text).fine() }
                }
                Spacer(minLength: 8)
                if let state, !open { HStack(spacing: 12) { Live(state: state, words: doing); Button("Steps", action: toggle).buttonStyle(.wordy).accessibilityValue("Collapsed") }.layoutPriority(1) }
                else { Button(open ? "Hide steps" : "Set up", action: toggle).buttonStyle(.pill).accessibilityValue(open ? "Expanded" : "Collapsed").layoutPriority(1) }
            }.padding(.horizontal, 16).padding(.vertical, 10).frame(minHeight: 46)
        }.lit(last, radius: 20)
    }
}
/// What is live without a mailbox.
private struct Ways: View {
    let ai: String
    var body: some View {
        if let p = Site.of(ai).phone { Setting(p.title, p.text) { Button(p.button) { Out.open(p.to) }.buttonStyle(.pill).help(p.to).accessibilityAddTraits(.isLink) } }
        Setting("Here in the app", "What you and \(Words.name(ai)) write here is live and complete. It runs on your \(Words.name(ai)) plan.") { Button("New chat with \(Words.name(ai))") { Store.shared.go(.groups, "new", ["with": ai]) }.buttonStyle(.pill) }
    }
}
/// The AI itself sends a short version of every reply, through a small mailbox on your own Cloudflare account.
private struct Fresh: View {
    let ai: String, d: JSON, done: () async -> Void
    @State private var open = false
    @State private var question: Question?
    var body: some View {
        let s = Site.of(ai), name = Words.name(ai), off = d.state.str == "off", last = d.last[ai], address = d.addresses[ai]
        Inset("") {
            VStack(alignment: .leading, spacing: 0) {
                FreshHead(last: last, tail: ", from \(s.works.isEmpty ? s.place : name).", text: "After each reply, \(name) sends a short version of it here. \(s.works.isEmpty ? "Works on \(s.place)." : s.works)", state: last.has ? d.state.str : nil, open: open) { withAnimation(.snappy(duration: 0.28)) { open.toggle() } }
                if open { if address.has, !off { steps(s, address.str) } else { setUp(name, old: !off) } }
            }
            if !off { mailbox }
            Ways(ai: ai)
        }.asks($question)
    }
    @ViewBuilder private func steps(_ s: Site, _ address: String) -> some View {
        Step(n: 1, text: s.add) { } end: { }
        Step(n: 2, text: s.paste) { Snippet(text: address, said: "Address copied.", code: true) } end: { }
        Step(n: 3, text: s.tell) { Snippet(text: Site.sentence, said: "Sentence copied.") } end: { }
        Text(s.note).below()
    }
    /// old: the mailbox is from before this AI was in the app.
    private func setUp(_ name: String, old: Bool) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(old ? "Your mailbox is from before \(name) was here. Set it up once more to give \(name) an address too. The other addresses stay as they are." : "The notes go through a small mailbox on your own free Cloudflare account, so nobody else holds them. You set it up once, for all your AIs.").fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 8) {
                SetupStep(1) { linked("[Create a token at Cloudflare](\(TokenForm.page)). The rights are filled in already. The app uses it once and doesn’t save it.").fixedSize(horizontal: false, vertical: true) }
                SetupStep(2) { Text("Paste it here.") }
            }
            TokenForm(done: done)
        }.padding(.horizontal, 16).padding(.top, 4).padding(.bottom, 16)
    }
    private var mailbox: some View {
        Row(name: "Mailbox", text: d.error.has ? d.error.str : "On your Cloudflare account \(d.account.str)") { Logo(name: "cloudflare", size: 24) } end: {
            HStack(spacing: 12) { Out("Open", d.manage.str); Button("Turn off") {
                question = Question(title: "Turn off new website chats?", text: "The mailbox is emptied and this app stops reading it. Chats that already arrived stay. Remove the connector from each AI too, so it stops sending.", action: "Turn off", cancel: "Keep on") { try await API.call("mailbox/off", [:]); Store.shared.toast("New website chats are off.") }
            }.buttonStyle(.danger) }
        }
    }
}
/// One field at a time: the token first, the rest only if Cloudflare leaves a choice.
private struct TokenForm: View {
    static let page = API.path("https://dash.cloudflare.com/profile/api-tokens", ["permissionGroupKeys": #"[{"key":"workers_scripts","type":"edit"},{"key":"account_settings","type":"read"}]"#, "accountId": "*", "zoneId": "all", "name": "AI Command Center setup"])
    let done: () async -> Void
    @State private var token = ""
    @State private var account = ""
    @State private var subdomain = ""
    @State private var choice = JSON.null
    @State private var error: String?
    @State private var busy = false
    private var accounts: [(id: String, name: String)] { [(id: "", name: "Choose")] + choice.accounts.list.map { (id: $0["id"].str, name: $0.name.str) } }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Named("Cloudflare token") { SecureField("", text: $token).field().onSubmit(send) }
            if choice.need.str == "account" { Named("Which account?") { Pop("", account, accounts) { account = $0 } } }
            if choice.need.str == "subdomain" { Named("Pick a name for your address at Cloudflare. It ends in .workers.dev.") { TextField("for example, my-lab", text: $subdomain, prompt: hint("for example, my-lab")).autocorrectionDisabled().field().onSubmit(send) } }
            if let error { ErrorText(error).id(error) }
            HStack(spacing: 12) { Button(busy ? "Setting up" : "Set up mailbox", action: send).buttonStyle(.primary).disabled(busy); if busy { Text("This can take a minute.").fine() } }
        }.onChange(of: [token, account, subdomain]) { error = nil }
    }
    private func send() {
        guard !busy else { return }
        let key = token.trimmingCharacters(in: .whitespacesAndNewlines), sub = subdomain.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if key.isEmpty { error = "Paste the token first."; return }
        if choice.need.str == "account", account.isEmpty { error = "Choose an account."; return }
        busy = true; error = nil
        Task {
            var body: [String: Any] = ["token": key]; if !account.isEmpty { body["account"] = account }; if !sub.isEmpty { body["subdomain"] = sub }
            do { let r = try await API.call("mailbox/setup", body); if r.need.has { choice = r } else { token = ""; Store.shared.toast("The mailbox is ready. Now connect your AIs."); await done() } } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}

/// ChatGPT's own way, on every plan: it makes a private Site, which is the mailbox and the connector in one.
private struct FreshSite: View {
    let d: JSON, done: () async -> Void
    @State private var open = false
    @State private var question: Question?
    @State private var text = ""
    @State private var error: String?
    @State private var busy = false
    var body: some View {
        let on = d.address.has
        Inset("") {
            VStack(alignment: .leading, spacing: 0) {
                FreshHead(last: d.last, chat: d.chat, text: on ? "Connected. The first note comes after ChatGPT’s next reply." : "After each reply, ChatGPT sends a short version of it here. Works on chatgpt.com, in its app and on your phone, with Plus too.", state: on ? d.state.str : nil, open: open) { withAnimation(.snappy(duration: 0.28)) { open.toggle() } }
                if open { steps }
            }
            if on { VStack(alignment: .leading, spacing: 0) { mailbox; if d.renew.has { renew.transition(.opacity) } }.animation(.snappy(duration: 0.28), value: d.renew.has) }
            Ways(ai: "chatgpt")
        }.asks($question)
    }
    @ViewBuilder private var steps: some View {
        Step(n: 1, title: "Let ChatGPT make your mailbox", text: "Copy this text and send it in a new chat. If ChatGPT has a “Work” tab, use that one. It makes a small private website in your account that holds the notes until this app has them.") { Out("Open ChatGPT", "https://chatgpt.com/").font(.system(size: 13)).padding(.top, 2) } end: { Button("Copy the text") { Store.shared.copy(d.text.str, "Text copied. Paste it into ChatGPT.") }.buttonStyle(.primary) }
        Step(n: 2, title: "Install the plugin", text: "ChatGPT shows a card for it. Press “Install”. When it asks if it may save your progress, choose to always allow it.") { } end: { }
        Step(n: 3, title: "Paste the end of its answer", text: "ChatGPT ends with two lines, “Address” and “Key”. Copy both. This app keeps the key on this Mac only.") { form } end: { }
        Step(n: 4, title: "Tell ChatGPT to use it", text: "In ChatGPT’s settings, open “Personalization” and add this sentence to your custom instructions.") { Snippet(text: Site.siteSentence, said: "Sentence copied.") } end: { }
        Text("Making it uses a little of your Codex limit. OpenAI hosts it for free until January 31, 2027. After that it takes about 40 of the 125 hosting credits that Plus has each month. ChatGPT can forget a note now and then. An export fills the gaps.").below()
    }
    private var form: some View {
        VStack(alignment: .leading, spacing: 12) {
            Named("Address and key") { TextField("", text: $text, axis: .vertical).lineLimit(2...6).autocorrectionDisabled().field().onSubmit(send) }
            if let error { ErrorText(error).id(error) }
            Button(busy ? "Connecting" : "Connect mailbox", action: send).buttonStyle(.primary).disabled(busy)
        }.padding(.top, 6).onChange(of: text) { error = nil }
    }
    private func send() {
        guard !busy else { return }
        busy = true; error = nil
        Task { do { try await API.call("site/setup", ["text": text]); text = ""; Store.shared.toast("ChatGPT’s mailbox is connected."); await done() } catch { self.error = error.localizedDescription }; busy = false }
    }
    private var mailbox: some View {
        Row(name: "Mailbox", text: d.error.has ? d.error.str : "A private website in your ChatGPT account") { Avatar(ai: "chatgpt", size: 24).accessibilityHidden(true) } end: {
            HStack(spacing: 12) { Out("Open", "https://chatgpt.com/sites"); Button("Turn off") {
                question = Question(title: "Turn off new ChatGPT chats?", text: "The mailbox is emptied and this app stops reading it. Chats that already arrived stay. Delete the website and its plugin in ChatGPT too, so it stops sending.", action: "Turn off", cancel: "Keep on") { try await API.call("site/off", [:]); Store.shared.toast("New ChatGPT chats are off.") }
            }.buttonStyle(.danger) }
        }
    }
    /// A mailbox from before it could bring messages from here into the real chat. ChatGPT updates it with this text.
    private var renew: some View {
        VStack(alignment: .leading, spacing: 9) {
            Text("Your mailbox can do more now: what you write in this app can go into the real chat at chatgpt.com.")
            HStack(spacing: 14) { Button("Copy update text") { Store.shared.copy(d.renew.str, "Copied. Send it in a new chat in ChatGPT.") }.buttonStyle(.smallPill); Out("Open ChatGPT", "https://chatgpt.com/") }
        }.notice().padding(.horizontal, 16).padding(.bottom, 14)
    }
}

/// Duet writes to a small Claude Code session on this computer. No mailbox and no other account.
private struct FreshDuet: View {
    let d: JSON
    @State private var open = false
    @State private var question: Question?
    private var state: String { d.state.str }
    private var wait: String? { d.met.has ? nil : state == "waiting" ? "Waiting for Duet’s first message" : state == "error" ? "That didn’t work" : "Getting ready" }
    private func start() { ask("duet", ["do": "chats"]) }
    var body: some View {
        let on = d.on.isTrue
        Inset("") {
            VStack(alignment: .leading, spacing: 0) {
                FreshHead(last: d.last, chat: d.chat, text: !on ? "After each reply, Duet sends a short version of it here. Works in its app, at claude.ai/duet and on your phone." : d.met.has ? "Duet’s message arrived. The first note comes after its next reply." : "Nothing from Duet yet. The steps show what to send it.", state: on ? state : nil, open: open) { if !open, !on { start() }; withAnimation(.snappy(duration: 0.28)) { open.toggle() } }
                if open { steps }
            }
            if on { connection }
            Setting("The chats you already have", "They’re in Claude’s own data export, but the app can’t read that part yet. What you talk about from now on comes in by itself.")
        }.asks($question)
    }
    @ViewBuilder private var steps: some View {
        Step(n: 1, title: "Tell Duet", text: "Copy this text and send it to Duet. It asks Duet to send this app a short note after each reply. Each channel works on its own, so send it in every channel you want to see here.") { Out("Open Duet", "https://claude.ai/duet").font(.system(size: 13)).padding(.top, 2) } end: { Button("Copy the text") { Store.shared.copy(d.text.str, "Text copied. Paste it into Duet.") }.buttonStyle(.primary).disabled(!["waiting", "live"].contains(state)) }
        Step(n: 2, title: "Allow it on the card", text: "Duet shows a card before it messages this app. Turn on “Always allow messages” there, then allow the message. Without it, a card comes after every reply. It may first ask you to limit that chat to your trusted devices.") { } end: { }
        Step(n: 3, title: "Done when it says Connected", text: "The app takes Duet’s messages without answering. If Duet tells you it got no reply, look at the line below. That’s what counts.") {
            HStack(spacing: 12) { if let wait { Text(wait).fine(); if state == "error" { Button("Try again", action: start).buttonStyle(.smallPill) } else { Dots(ai: "duet") } } else { Tag("Connected", .good) } }.padding(.top, 3)
        } end: { }
        if state == "error" { DuetTrouble(st: .object(["step": .string("failed"), "trust": d.trust, "detail": d.error])) }
        Text("Writing a note takes Duet a little of your Claude plan. What arrives here costs nothing. While this Mac is off, Claude keeps the notes and delivers them later. Duet can forget one now and then.").below()
    }
    private var connection: some View {
        Row(name: "Connection", text: d.trust.isTrue ? "Claude wants you to sign in once more. Run “claude /login” in Terminal." : d.error.has ? d.error.str : "A small Claude Code session on this computer") { Avatar(ai: "duet", size: 24).accessibilityHidden(true) } end: {
            Button("Turn off") {
                question = Question(title: "Turn off new Duet chats?", text: "This app stops taking Duet’s notes. Chats that already arrived stay. Tell Duet to stop sending them too, so it doesn’t use your plan for nothing.", action: "Turn off", cancel: "Keep on") { try await API.call("duet", ["do": "quiet"]); Store.shared.toast("New Duet chats are off.") }
            }.buttonStyle(.danger)
        }
    }
}
