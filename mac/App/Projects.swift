// Everything your AIs work in: folders, repositories and projects on the websites, with what GitHub, Cloudflare and Git say about each.
import AppKit
import SwiftUI

enum Projects {
    static let kinds = ["worker": "Worker", "pages": "Pages", "d1": "D1 database", "r2": "R2 bucket"]
    static let logos = ["worker": "cloudflare-workers", "pages": "cloudflare-pages", "d1": "cloudflare-d1", "r2": "cloudflare-r2"]
    /// Where the projects of an AI are at home.
    static let homes = ["claude": "claude.ai", "chatgpt": "chatgpt.com", "gemini": "Gemini", "grok": "grok.com"]

    /// A project in a few words: its chats, and what GitHub, Cloudflare and Git say about it.
    static func facts(_ p: JSON) -> String {
        let n = p.now, run = n.run.str, site = n.site.state.str
        var out: [String] = p.chats.int > 0 ? [Words.plural(p.chats.int, "chat")] : []
        if p.unnamed.isTrue, p.hint.has { out.append("last “\(p.hint.str)”") }
        if run == "failure" || run == "timed_out" { out.append("build failed") } else if run == "in_progress" || run == "queued" { out.append("building") }
        if site == "failure" { out.append("deployment failed") } else if site == "active" { out.append("deploying") }
        if n.pulls.int > 0 { out.append(Words.plural(n.pulls.int, "pull request")) }
        if n.changed.int > 0 { out.append("\(Words.plural(n.changed.int, "file")) changed") }
        if n.ahead.int > 0 { out.append("\(n.ahead.int) to push") }
        if out.isEmpty {
            if p.about.has { return p.about.str }
            let places = [p.path.has ? Words.folder(p.path.str) : "", p.repo.has ? "GitHub" : "", p.cloudflare.has ? "Cloudflare" : ""].filter { !$0.isEmpty }
            return places.isEmpty ? "No known chats" : places.joined(separator: ", ")
        }
        let s = out.prefix(3).joined(separator: ", ")
        return s.prefix(1).uppercased() + s.dropFirst()
    }
}

/// A project on a website shows whose it is, all others are folders.
struct ProjectIcon: View {
    let p: JSON; var size: CGFloat = 34
    var body: some View {
        if Words.names[p.kind.str] != nil { Avatar(ai: p.kind.str, size: size).accessibilityHidden(true) }
        else { Image(systemName: "folder").font(.system(size: size * 0.46)).foregroundStyle(Look.ink2).frame(width: size, height: size).background(LinearGradient(colors: [Look.fill, Look.fill2], startPoint: .top, endPoint: .bottom), in: RoundedRectangle(cornerRadius: size * 0.3, style: .continuous)).accessibilityHidden(true) }
    }
}

enum Folders {
    /// The Mac's own window for choosing a folder.
    static func choose(start: String?) async -> String? {
        let p = NSOpenPanel(); p.canChooseFiles = false; p.canChooseDirectories = true; p.canCreateDirectories = true; p.allowsMultipleSelection = false; p.prompt = "Choose"; p.message = "Choose folder"
        if let start, !start.isEmpty { p.directoryURL = URL(filePath: start, directoryHint: .isDirectory) }
        let answer: NSApplication.ModalResponse
        if let w = NSApp.keyWindow { answer = await p.beginSheetModal(for: w) } else { answer = await p.begin() }
        return answer == .OK ? p.url?.path : nil
    }
}

/// The groups that show all their projects, until the app is closed.
@Observable private final class Unfolded {
    static let shared = Unfolded()
    var kinds: Set<String> = []
}
private let few = 8

struct ProjectsPage: View {
    @Environment(Store.self) private var store
    @Environment(\.room) private var room
    @State private var adding = false
    @State private var question: Question?
    private static let groups: [(id: String, name: String)] = [("repo", "Repositories"), ("folder", "Folders"), ("claude", "Claude"), ("chatgpt", "ChatGPT"), ("gemini", "Gemini"), ("grok", "Grok"), ("site", "Cloudflare")]

    var body: some View {
        let id = store.route.id, narrow = room <= 830, side: CGFloat = room > 1180 ? 340 : 308
        HStack(spacing: 10) {
            if !narrow { list(id).frame(width: side) } else if id == nil { list(nil).frame(maxWidth: .infinity) }
            if !narrow || id != nil { Pane { detail(id, narrow) } }
        }
        .padding(.horizontal, 12).padding(.bottom, 12)
        .sheet(isPresented: $adding, onDismiss: closed) { EditProject(project: nil) { store.go(.projects, $0) } }
        .asks($question)
        .onChange(of: store.route.query["add"], initial: true) { if store.route.section == .projects, store.route.query["add"] != nil { adding = true } }
    }
    private func closed() { if store.route.section == .projects, store.route.query["add"] != nil { store.go(Route(.projects)) } }

    private func list(_ id: String?) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 4) {
                Text("Projects").font(.system(size: 28, weight: .semibold)).kerning(-0.6).lineLimit(1).accessibilityAddTraits(.isHeader); Spacer(minLength: 8)
                Button { adding = true } label: { Image(systemName: "plus") }.buttonStyle(Round(on: true)).help("Add project").accessibilityLabel("Add project")
            }.padding(.leading, 12).padding(.trailing, 8).padding(.vertical, 9)
            ScrollViewReader { reader in ScrollView { LazyVStack(alignment: .leading, spacing: 2) { library(id); CourseRows(id: id); rows(id, reader) }.padding(.bottom, 20) }.scrollContentBackground(.hidden) }
        }.accessibilityElement(children: .contain).accessibilityLabel("Projects")
    }
    private func library(_ id: String?) -> some View {
        Button { store.go(.projects, "files") } label: { HStack(spacing: 11) { Image(systemName: "doc.on.doc").font(.system(size: 15)).foregroundStyle(Look.ink2).frame(width: 38, height: 30); Text("Files").fontWeight(.semibold); Spacer(minLength: 4); Image(systemName: "chevron.right").font(.system(size: 10, weight: .bold)).foregroundStyle(Look.ink3) }.padding(.horizontal, 12).padding(.vertical, 6) }.buttonStyle(RowStyle(chosen: id == "files")).accessibilityAddTraits(id == "files" ? .isSelected : [])
    }
    @ViewBuilder private func rows(_ id: String?, _ reader: ScrollViewProxy) -> some View {
        if store.s.has {
            let all = store.s.projects.list
            if all.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Every folder and repository that an AI works in shows up here by itself, and so do your projects in Codex, Antigravity and Cowork.").quiet()
                    Text("Projects at claude.ai, chatgpt.com and grok.com come in with an export.").quiet()
                    Button("Bring them in") { store.go(.settings, "sync") }.buttonStyle(.wordy)
                }.fixedSize(horizontal: false, vertical: true).padding(12)
            }
            ForEach(ProjectsPage.groups, id: \.id) { g in
                let some = all.filter { $0.kind.str == g.id }
                if !some.isEmpty { ProjectGroup(kind: g.id, name: g.name, list: some, id: id, reader: reader) }
                else if g.id == "gemini", store.s.fromGemini.isTrue { GroupTitle(name: "Gemini"); Text("Google’s export doesn’t include notebooks.").quiet().fixedSize(horizontal: false, vertical: true).padding(.horizontal, 12).padding(.vertical, 6) }
            }
        } else { Waiting(rows: 3).padding(12) }
    }
    @ViewBuilder private func detail(_ id: String?, _ narrow: Bool) -> some View {
        if id == "files" { LibraryPage(narrow: narrow) } else if let c = Courses.id(id) { CourseView(id: c, narrow: narrow).id(c) }
        else if let id { ProjectView(id: id, narrow: narrow, question: $question).id(id) }
        else { Empty(icon: "folder", title: store.s.projects.list.isEmpty ? "Add your first project" : "Pick a project", text: "See its chats, changes, pull requests and deployments, and let your AIs work in its folder.") { Button("Add project") { adding = true }.buttonStyle(.primary) } }
    }
}

// ---- The list ----
private struct GroupTitle: View {
    let name: String; var count = 0
    var body: some View { HStack { Text(name).fontWeight(.semibold); Spacer(); if count > 0 { Text("\(count)").monospacedDigit().quiet() } }.font(.system(size: 14)).padding(.horizontal, 12).padding(.top, 16).padding(.bottom, 5).accessibilityElement(children: .ignore).accessibilityLabel(count > 0 ? "\(name), \(Words.plural(count, "project"))" : name).accessibilityAddTraits(.isHeader) }
}
/// One kind of project: the ones used last and those you added, and all of them on request.
private struct ProjectGroup: View {
    let kind: String, name: String, list: [JSON], id: String?, reader: ScrollViewProxy
    var body: some View {
        let all = Unfolded.shared.kinds.contains(kind)
        let first: [JSON] = list.enumerated().filter { $0.offset < few || !$0.element.auto.isTrue || $0.element["id"].string == id }.map { $0.element }
        let rest = list.count > first.count + 1
        GroupTitle(name: name, count: list.count).id("kind-\(kind)")
        ForEach(all || !rest ? list : first) { p in ProjectRow(p: p, on: p["id"].string == id) }
        if rest { Button(all ? "Show fewer" : "Show all \(list.count)") { turn(all) }.buttonStyle(.wordy).accessibilityLabel("\(all ? "Show fewer" : "Show all \(list.count)") in \(name)").padding(.horizontal, 12).padding(.vertical, 6) }
    }
    private func turn(_ all: Bool) {
        if all { Unfolded.shared.kinds.remove(kind); Task { reader.scrollTo("kind-\(kind)") } } else { Unfolded.shared.kinds.insert(kind) }
    }
}
private struct ProjectRow: View {
    let p: JSON, on: Bool
    var body: some View {
        let words = Projects.facts(p), states = [p.now.run.str, p.now.site.state.str], failed = states.contains("failure"), busy = states.contains(where: { ["in_progress", "queued", "active"].contains($0) })
        Button { Store.shared.go(.projects, p["id"].str) } label: {
            HStack(spacing: 11) {
                ProjectIcon(p: p, size: 42)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) { name.lineLimit(1); Spacer(minLength: 0); Clock(at: p.at.date) }
                    HStack(spacing: 10) {
                        Text(words).font(.system(size: 12.5)).quiet().lineLimit(1); Spacer(minLength: 0)
                        if failed { Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 12)).foregroundStyle(Look.red).accessibilityHidden(true) }
                        else if busy { Circle().fill(Look.blue).frame(width: 8, height: 8).phaseAnimator([1, 0.35]) { v, o in v.opacity(o) } animation: { _ in .easeInOut(duration: 1.2) }.accessibilityHidden(true) }
                    }
                }
            }.padding(.horizontal, 12).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
        }.buttonStyle(RowStyle(chosen: on)).lit(words, on ? .clear : Look.blue).accessibilityAddTraits(on ? .isSelected : [])
    }
    /// Two repositories can have the same name, so the owner stands in front of it where that helps.
    private var name: Text {
        let n = Text(p.name.str).fontWeight(.semibold)
        return p.owner.has && Words.names[p.kind.str] == nil ? Text("\(p.owner.str)/").foregroundStyle(Look.ink2) + n : n
    }
}

// ---- One project ----
/// One line on a plate: what it is, and how it stands at the end.
private struct ProjectLine<Start: View, End: View>: View {
    var sub = false; @ViewBuilder let start: Start; @ViewBuilder let end: End
    var body: some View { HStack(spacing: 14) { start; Spacer(minLength: 0); end }.padding(.leading, sub ? 32 : 16).padding(.trailing, 16).padding(.vertical, 7).frame(minHeight: sub ? 34 : 42) }
}
extension ProjectLine where End == EmptyView { init(sub: Bool = false, @ViewBuilder start: () -> Start) { self.init(sub: sub, start: start) { EmptyView() } } }
private extension View { func small() -> some View { font(.system(size: 12.5)).quiet() } }

private struct ProjectView: View {
    let id: String, narrow: Bool; @Binding var question: Question?
    @Environment(Store.self) private var store
    @Environment(\.room) private var room
    @State private var feed = Feed("project", "settings")
    @State private var busy = false
    @State private var editing = false
    @State private var naming = false
    /// Servers whose pages have the same address as the repository. Others may not have one.
    private static let open = ["gitlab.com/", "bitbucket.org/", "codeberg.org/"]

    var body: some View {
        Group {
            if let d = feed.data { page(d) }
            else if let e = feed.error {
                Empty(icon: "exclamationmark.triangle", title: "This project can’t be shown", text: e) { Button("Try again") { Task { await feed.load() } }.buttonStyle(.pill); if narrow { Button("All projects") { store.go(Route(.projects)) }.buttonStyle(.pill) } }
            } else { Waiting(rows: 4).padding(26).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading) }
        }
        .task { await feed.follow(API.path("project", ["id": id])) }
        .task { await stay() }
        .onChange(of: feed.data?["id"].string) { moved() }
        .sheet(isPresented: $editing) { EditProject(project: feed.data) { _ in Task { await feed.load() } } }
        .sheet(isPresented: $naming) { NameProject(id: id) { Task { await feed.load() } } }
    }
    /// Changes arrive by themselves. Asking again now and then tells the engine that this project is on the screen, so it looks more often.
    private func stay() async {
        while true { try? await Task.sleep(for: .seconds(20)); if Task.isCancelled { return }; if Main.shared?.seen == true { await feed.load() } }
    }
    /// It can become part of another one, once its folder turns out to belong to a repository that's here already.
    private func moved() { if let now = feed.data?["id"].string, now != id, store.route.section == .projects, store.route.id == id { store.replace(Route(.projects, now)) } }
    private func reload() { busy = true; Task { await store.attempt { try await API.call("project/reload", ["id": id]) }; await feed.load(); busy = false } }

    private func page(_ d: JSON) -> some View {
        let linked = d.path.has || d.repo.has || d.cloudflare.has, hub = d.repo.str.split(separator: "/").count == 2, web = d.web.str
        let none = linked || !["claude", "grok"].contains(web) ? "None yet" : "\(web == "claude" ? "Claude’s export doesn’t say which chats belong to a project." : "Grok’s export names no chat of this project.") You can choose the project yourself, at the end of a chat."
        return ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                head(d, linked)
                ProjectChats(id: id, none: none)
                if d.text.has { ProjectAbout(t: d.text, from: d.app.has ? d.app.str : "your last \(Words.name(web)) export") }
                if linked { folder(d); if d.repo.has && !hub { elsewhere(d.repo.str) } else { github(d) }; cloudflare(d) }
                Button("Remove project") { remove(d, linked) }.buttonStyle(.danger).padding(.leading, 16).padding(.top, 6)
            }.padding(.horizontal, 26).padding(.top, 24).padding(.bottom, 40).frame(maxWidth: 740).frame(maxWidth: .infinity)
        }.scrollContentBackground(.hidden)
    }

    // ---- The head ----
    @ViewBuilder private func head(_ d: JSON, _ linked: Bool) -> some View {
        if narrow || room < 1060 {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 8) { if narrow { Button { store.go(Route(.projects)) } label: { Image(systemName: "chevron.left") }.buttonStyle(.round).help("All projects").accessibilityLabel("All projects") }; name(d, linked) }
                HStack(spacing: 8) { tools(d, linked) }
            }
        } else { HStack(spacing: 8) { name(d, linked); tools(d, linked) } }
    }
    private func name(_ d: JSON, _ linked: Bool) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(d.name.str).font(.system(size: 28, weight: .semibold)).kerning(-0.6).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
            HStack(spacing: 8) {
                if d.unnamed.isTrue { Text("\(Words.name(d.web.str))’s export doesn’t say what it’s called.").fixedSize(horizontal: false, vertical: true); Button("Name it") { naming = true }.buttonStyle(.wordy).fixedSize() }
                else if linked { Live(state: "live"); if let t = d.checkedAt.date { TimelineView(.everyMinute) { _ in Text("Checked \(Words.since(t))") } } }
                else if d.app.has { Text("Project in \(d.app.str)") } else if d.web.has { Text("Project at \(Projects.homes[d.web.str] ?? d.web.str)") }
            }.small()
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
    @ViewBuilder private func tools(_ d: JSON, _ linked: Bool) -> some View {
        if linked { Button(action: reload) { if busy { ProgressView().controlSize(.small) } else { Image(systemName: "arrow.clockwise") } }.buttonStyle(.round).disabled(busy).help("Check again now").accessibilityLabel("Check again now") }
        Button("Edit") { editing = true }.buttonStyle(.pill)
        if d.url.has { Button { Out.open(d.url.str) } label: { Label("Open in \(Words.name(d.web.str))", systemImage: "arrow.up.right.square") }.buttonStyle(Pill(primary: !d.path.has)).help(d.url.str).accessibilityAddTraits(.isLink) }
        if d.path.has, !d.git.missing.isTrue { Button("Start group chat") { store.go(.groups, "new", ["project": id]) }.buttonStyle(.primary) }
    }

    // ---- The folder and its repository ----
    private func folder(_ d: JSON) -> some View {
        Inset("Folder") {
            if d.path.has { ProjectLine { Text(d.path.str).font(.system(size: 12.5, design: .monospaced)).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }; git(d.git) }
            else { ProjectLine { Text("No folder chosen") } end: { Button("Choose folder") { editing = true }.buttonStyle(.wordy) } }
        }
    }
    @ViewBuilder private func git(_ g: JSON) -> some View {
        if g.isNull { ProjectLine { Text("Checking").small() } }
        else if g.missing.isTrue { problem("This folder can’t be found. It may have been moved.") }
        else if g.error.has { problem(g.error.str) }
        else if g.git.isTrue {
            let parts = [g.changed.int > 0 ? "\(Words.plural(g.changed.int, "file")) changed" : "No changes", g.ahead.int > 0 ? "\(Words.plural(g.ahead.int, "commit")) to push" : "", g.behind.int > 0 ? "\(Words.plural(g.behind.int, "commit")) to pull" : ""].filter { !$0.isEmpty }.joined(separator: ", ")
            ProjectLine { HStack(spacing: 8) { Logo(name: "git", size: 17); Text(g.branch.str).lineLimit(1).truncationMode(.middle) }.accessibilityElement(children: .ignore).accessibilityLabel("Git \(g.branch.str)") } end: { Text(parts).quiet().multilineTextAlignment(.trailing) }.lit("\(g.branch.str) \(g.changed.int) \(g.ahead.int) \(g.behind.int)")
            ForEach(Array(g.commits.list.prefix(3)), id: \.self) { c in ProjectLine { Text(c.title.str).lineLimit(1) } end: { Text(Words.ago(c.at.date)).small().fixedSize() } }
        } else { ProjectLine { Text("Not a Git folder") } }
    }
    private func problem(_ text: String) -> some View { ProjectLine { Text(text).foregroundStyle(Look.red).fixedSize(horizontal: false, vertical: true) } }
    private func mark(_ logo: String, _ name: String) -> some View { HStack(spacing: 9) { Logo(name: logo, size: 18); Text(name) } }
    /// A repository that isn't at GitHub.
    private func elsewhere(_ repo: String) -> some View {
        Inset("Repository") { ProjectLine { if ProjectView.open.contains(where: { repo.hasPrefix($0) }) { Out(repo, "https://\(repo)") } else { Text(repo).textSelection(.enabled) } } }
    }

    // ---- GitHub and Cloudflare ----
    private func github(_ d: JSON) -> some View {
        let h = d.github, repo = d.repo.str
        return Inset {
            if repo.isEmpty { ProjectLine { Text("No repository linked") } end: { Button("Choose repository") { editing = true }.buttonStyle(.wordy) } }
            else if h.isNull { ProjectLine { Text(repo) } end: { Text("Checking").small() } }
            else if h.error.has { ProjectLine { Text(repo) }; ProjectLine { Text(h.error.str).foregroundStyle(Look.red).fixedSize(horizontal: false, vertical: true) } end: { Button("Open GitHub settings") { store.go(.settings, "github") }.buttonStyle(.wordy).fixedSize() } }
            else {
                ProjectLine { Out(repo, h.url.str) }
                if h.late.has { ProjectLine { Text("\(h.late.str) This is the last answer.").small().fixedSize(horizontal: false, vertical: true) } }
                if h.run.has { ProjectLine { Text("Last build") } end: { state(h.run.state.str) }.lit("\(h.run.state.str) \(h.run.at.int)") }
                items("Pull requests", h.pulls); items("Issues", h.issues)
            }
        } head: { mark("github", "GitHub") }
    }
    @ViewBuilder private func items(_ name: String, _ all: JSON) -> some View {
        let n = all.list.count
        ProjectLine { Text(name) } end: { Text(all.isNull ? "Not allowed by the token" : n > 0 ? "\(n)" : "None open").quiet() }.lit(n)
        ForEach(Array(all.list.prefix(5)), id: \.self) { x in ProjectLine(sub: true) { Out(x.title.str, x.url.str).lineLimit(1) } end: { Text("#\(String(x.number.int))\(x.draft.isTrue ? ", draft" : "")").small().fixedSize() } }
    }
    private func cloudflare(_ d: JSON) -> some View {
        let s = d.site, kind = s.kind.str
        return Inset {
            if s.isNull { ProjectLine { Text("Nothing linked") } end: { Button("Choose from Cloudflare") { editing = true }.buttonStyle(.wordy) } }
            else {
                ProjectLine { HStack(spacing: 8) { Logo(name: Projects.logos[kind] ?? "cloudflare", size: 18); Text(s.name.str).lineLimit(1) } } end: { Text(Projects.kinds[kind] ?? kind).quiet() }
                if s.error.has { problem(s.error.str) } else {
                    if s.state.has { ProjectLine { Text("Last deployment") } end: { HStack(spacing: 12) { state(s.state.str, live: true); Text(Words.ago(s.at.date)).small() } }.lit("\(s.state.str) \(s.at.int)") }
                    if s.url.has { ProjectLine { Out(s.url.str.replacingOccurrences(of: "https://", with: ""), s.url.str) } }
                }
            }
        } head: { mark("cloudflare", "Cloudflare") }
    }
    private func state(_ s: String, live: Bool = false) -> Tag {
        switch s {
        case "success": return Tag(live ? "Live" : "Passed", .good)
        case "failure": return Tag("Failed", .bad)
        case "timed_out": return Tag("Timed out", .bad)
        case "cancelled", "canceled": return Tag("Cancelled")
        case "in_progress": return Tag("Running", .busy)
        case "active": return Tag("Deploying", .busy)
        case "queued": return Tag("Waiting to run")
        case "idle": return Tag("Waiting")
        default: return Tag(s.isEmpty ? "Unknown" : s.replacingOccurrences(of: "_", with: " "))
        }
    }

    private func remove(_ d: JSON, _ linked: Bool) {
        let id = self.id, stays = linked ? "do the folder, the repository and the site" : d.app.has ? "does the project in \(d.app.str)" : "does the project at \(Projects.homes[d.web.str] ?? "its website")"
        question = Question(title: "Remove \(d.name.str)?", text: "It disappears from this app only. Its chats stay, and so \(stays).", action: "Remove project", cancel: "Keep project") {
            let back = try await API.call("project/delete", ["id": id]).back.has, store = Store.shared
            store.go(Route(.projects))
            // What you added yourself comes back under a new id, so the way back leads through the dialog that lists it.
            if back { store.toast("Project removed. You can bring it back under “Add project”.", action: "Add project") { store.go(.projects, nil, ["add": "1"]) } } else { store.toast("Project removed.") }
        }
    }
}

/// The chats of a project, with every AI: the newest few, and all of them on request.
private struct ProjectChats: View {
    let id: String, none: String
    @State private var feed = Feed("chats")
    @State private var all = false
    @State private var last: JSON?
    var body: some View {
        let d = feed.data ?? last, total = d?.counts.all.int ?? 0, more = total > few + 1, list = d?.chats.list ?? [], shown = all || !more ? list : Array(list.prefix(few))
        Inset {
            if d == nil { if let e = feed.error { Failed(error: e, retry: feed.load).padding(.horizontal, 16) } else { Waiting(rows: 2).padding(16) } }
            else if total == 0 { ProjectLine { Text(none).quiet().fixedSize(horizontal: false, vertical: true) } }
            else { LazyVStack(spacing: 0) { ForEach(shown) { c in row(c); if c.id != shown.last?.id { Divider().padding(.leading, 16) } } } }
            if d != nil, more { ProjectLine { Button(all ? "Show fewer" : "Show all \(total)") { all.toggle() }.buttonStyle(.wordy).accessibilityLabel("\(all ? "Show fewer" : "Show all \(total)") chats") } }
        } head: { HStack(spacing: 9) { Text("Chats"); if total > 0 { Text("\(total)").fontWeight(.regular).monospacedDigit().quiet() } } }
        .task(id: all) { await feed.follow(API.path("chats", ["project": id, "limit": all ? "20000" : "\(few + 1)"])) }
        .onChange(of: feed.data) { if let d = feed.data { last = d } }
    }
    private func row(_ c: JSON) -> some View {
        Button { Store.shared.go(.chat(c["id"].str)) } label: {
            HStack(spacing: 10) { Avatar(ai: Words.face(c), size: 24); Text(c.title.str).lineLimit(1); Spacer(minLength: 6); Text(["working": "Working", "waiting": "Your turn", "done": "Done"][c.status.str] ?? Words.ago(c.updatedAt.date)).small().fixedSize() }.padding(.horizontal, 12).frame(minHeight: 36)
        }.buttonStyle(RowStyle(radius: 13)).padding(.horizontal, 4).padding(.vertical, 3)
    }
}

/// What an export or an app says about a project.
private struct ProjectAbout: View {
    let t: JSON, from: String
    @State private var all = false
    var body: some View {
        let files = t.files.list
        Inset("About", foot: "From \(from).") {
            if t.about.has { ProjectLine { LongText(text: t.about.str) } }
            if t.instructions.has { ProjectLine { VStack(alignment: .leading, spacing: 4) { Text("Instructions").fontWeight(.medium); LongText(text: t.instructions.str) } } }
            if !files.isEmpty {
                ProjectLine { Text("Files") } end: { Text("\(files.count)").monospacedDigit().quiet() }
                ForEach(Array((all ? files : Array(files.prefix(5))).enumerated()), id: \.offset) { _, f in ProjectLine(sub: true) { Text(f.str).lineLimit(1).truncationMode(.middle).help(f.str) } }
                if files.count > 5 { ProjectLine(sub: true) { Button(all ? "Show fewer" : "Show all \(files.count)") { all.toggle() }.buttonStyle(.wordy).accessibilityLabel("\(all ? "Show fewer" : "Show all \(files.count)") files") } }
            }
        }
    }
}
/// Text that may be long: its first lines, and the rest on request.
private struct LongText: View {
    let text: String
    @State private var all = false
    var body: some View {
        let long = text.count > 360 || text.split(separator: "\n", omittingEmptySubsequences: false).count > 6
        VStack(alignment: .leading, spacing: 4) {
            Text(text).lineLimit(long && !all ? 5 : nil).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            if long { Button(all ? "Show less" : "Show all") { all.toggle() }.buttonStyle(.wordy).accessibilityLabel("\(all ? "Show less" : "Show all") of this text") }
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
}

// ---- Dialogs ----
private struct NameProject: View {
    let id: String, saved: () -> Void
    @State private var name = ""
    @State private var error: String?
    @FocusState private var on: Bool
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        Paper(title: "Name this project") {
            Named("Name") { TextField("", text: $name).field().focused($on) }
            if let error { ErrorText(error) }
        } foot: { Buttons(action: "Save name") { await save() } }
            .onAppear { on = true }.onChange(of: name) { error = nil; if name.count > 80 { name = String(name.prefix(80)) } }
    }
    private func save() async {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !n.isEmpty else { error = "Type a name first."; return }
        do { try await API.call("projects", ["id": id, "name": n]); dismiss(); saved() } catch { self.error = error.localizedDescription }
    }
}

/// Adds a project, or changes what belongs to it: its folder, its repository and its site.
private struct EditProject: View {
    let project: JSON?, saved: (String) -> Void
    @State private var name: String
    @State private var path: String
    @State private var repo: String
    @State private var site: JSON
    @State private var from: Source?
    @State private var error: String?
    @State private var busy = false
    @Environment(\.dismiss) private var dismiss
    private enum Source: String, Identifiable { case repo, site; var id: String { rawValue } }
    init(project: JSON?, saved: @escaping (String) -> Void) {
        self.project = project; self.saved = saved; let p = project ?? .null
        _name = State(initialValue: p.name.str); _path = State(initialValue: p.path.str); _repo = State(initialValue: p.repo.str); _site = State(initialValue: p.cloudflare)
    }
    private var taken: String {
        let f = Words.folder(path), r = repo.split(separator: "/")
        return !f.isEmpty ? f : r.count > 1 ? String(r[1]) : site.name.has ? site.name.str : "Taken from the folder"
    }
    var body: some View {
        let removed = project == nil ? Store.shared.s.removed.list : []
        Paper(title: project == nil ? "Add project" : "Edit project") {
            Inset {
                part("Folder", path, "Choose folder", pick: chooseFolder) { path = "" }
                part("GitHub repository", repo, "Choose repository", pick: { from = .repo }) { repo = "" }
                part("Cloudflare", site.has ? "\(site.name.str), \(Projects.kinds[site.kind.str] ?? site.kind.str)" : "", "Choose site", pick: { from = .site }) { site = .null }
            }
            Named("Name (optional)") { TextField(taken, text: $name, prompt: hint(taken)).field() }
            if let error { ErrorText(error) }
            if !removed.isEmpty { Inset("Removed before") { ForEach(removed) { r in ProjectLine { Text(r.name.str).lineLimit(1) } end: { Button("Bring back") { bringBack(r["id"].str) }.buttonStyle(.wordy).accessibilityLabel("Bring back \(r.name.str)") } } } }
        } foot: { Buttons(action: project == nil ? "Add project" : "Save changes", busy: busy) { await save() } }
        .sheet(item: $from) { s in
            switch s {
            case .repo: PickRepo(leave: { leave("github") }) { repo = $0; error = nil }
            case .site: PickSite(leave: { leave("cloudflare") }) { site = $0; error = nil }
            }
        }
    }
    private func part(_ name: String, _ value: String, _ verb: String, pick: @escaping () -> Void, clear: @escaping () -> Void) -> some View {
        Setting(name, value.isEmpty ? "None" : value) {
            HStack(spacing: 12) {
                if !value.isEmpty { Button("Clear") { clear(); error = nil }.buttonStyle(.wordy).accessibilityLabel("Clear \(name)") }
                Button(value.isEmpty ? verb : "Change", action: pick).buttonStyle(.smallPill).accessibilityLabel(value.isEmpty ? verb : "Change \(name)")
            }
        }
    }
    private func chooseFolder() { Task { if let p = await Folders.choose(start: path) { path = p; error = nil } } }
    private func bringBack(_ id: String) { Task { if await Store.shared.attempt({ try await API.call("project/restore", ["id": id]) }) { Store.shared.toast("Project is back."); dismiss(); saved(id) } } }
    /// GitHub or Cloudflare has to be connected first, and that's a page of its own.
    private func leave(_ pane: String) { from = nil; dismiss(); Task { try? await Task.sleep(for: .milliseconds(350)); Store.shared.go(.settings, pane) } }
    private func save() async {
        busy = true; error = nil
        var b: [String: Any] = ["name": name.trimmingCharacters(in: .whitespacesAndNewlines), "cloudflare": site.any]
        if path.isEmpty { b["path"] = NSNull() } else { b["path"] = path }
        if let project { b["id"] = project["id"].str }
        if project != nil || !repo.isEmpty { b["repo"] = repo }
        do { let r = try await API.call("projects", b); dismiss(); saved(r["id"].str) } catch { self.error = error.localizedDescription; busy = false }
    }
}

/// A row to pick from in a dialog.
private struct PickRow: View {
    let title: String, text: String, at: Date?; var logo: String?; let run: () -> Void
    var body: some View {
        Button(action: run) {
            HStack(spacing: 12) {
                if let logo { Logo(name: logo, size: 22) }
                VStack(alignment: .leading, spacing: 2) { HStack(alignment: .firstTextBaseline, spacing: 8) { Text(title).fontWeight(.semibold).lineLimit(1); Spacer(minLength: 0); Clock(at: at) }; Text(text).small().lineLimit(1) }
            }.padding(.horizontal, 12).padding(.vertical, 8)
        }.buttonStyle(RowStyle(radius: 13)).padding(.horizontal, -12)
    }
}
private struct PickRepo: View {
    let leave: () -> Void, pick: (String) -> Void
    @State private var feed = Feed()
    @State private var search = ""
    @Environment(\.dismiss) private var dismiss
    private var rows: [JSON] { let all = feed.data?.list ?? []; return search.isEmpty ? all : all.filter { "\($0.name.str) \($0["description"].str)".localizedCaseInsensitiveContains(search) } }
    var body: some View {
        let found = rows
        Paper(title: "Choose repository") {
            if let e = feed.error { Text(e).fixedSize(horizontal: false, vertical: true); Button("Connect GitHub", action: leave).buttonStyle(.primary) }
            else {
                SearchField(placeholder: "Search", text: $search, focus: 1).accessibilityLabel("Search repositories")
                VStack(spacing: 2) {
                    if feed.data == nil { Waiting(rows: 5).frame(maxWidth: .infinity, alignment: .leading) }
                    else if found.isEmpty { Text("No repository matches “\(search)”.").quiet().frame(maxWidth: .infinity).padding(.top, 14) }
                    ForEach(Array(found.prefix(100)), id: \.self) { r in PickRow(title: r.name.str, text: about(r), at: r.pushedAt.date) { pick(r.name.str); dismiss() } }
                }.frame(minHeight: 200, alignment: .top)
            }
        } foot: { Button("Cancel") { dismiss() }.buttonStyle(.pill) }.task { await feed.follow("github/repos") }
    }
    private func about(_ r: JSON) -> String { [r["private"].isTrue ? "Private" : "Public", r.language.str, r["description"].str].filter { !$0.isEmpty }.joined(separator: ", ") }
}
private struct PickSite: View {
    let leave: () -> Void, pick: (JSON) -> Void
    @State private var feed = Feed("cloudflare")
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        Paper(title: "Choose from Cloudflare") {
            if feed.error == nil, feed.data == nil { Waiting(rows: 4) }
            else if feed.error == nil, let d = feed.data, d.connected.isTrue { sites(d) }
            else { Text(feed.error ?? feed.data?.error.string ?? "Cloudflare isn’t connected.").fixedSize(horizontal: false, vertical: true); Button("Connect Cloudflare", action: leave).buttonStyle(.primary) }
        } foot: { Button("Cancel") { dismiss() }.buttonStyle(.pill) }.task { await feed.follow("cloudflare") }
    }
    @ViewBuilder private func sites(_ d: JSON) -> some View {
        VStack(spacing: 2) {
            ForEach(d.items.list, id: \.self) { i in PickRow(title: i.name.str, text: Projects.kinds[i.kind.str] ?? i.kind.str, at: i.at.date, logo: Projects.logos[i.kind.str]) { pick(.object(["account": i.account, "kind": i.kind, "name": i.name])); dismiss() } }
            if d.items.list.isEmpty { Text("This account has nothing deployed yet.").quiet().frame(maxWidth: .infinity).padding(.top, 14) }
        }.frame(minHeight: 200, alignment: .top)
        if !d.gaps.list.isEmpty { Text("The token can’t list \(d.gaps.list.map(\.str).joined(separator: ", ")).").quiet().fixedSize(horizontal: false, vertical: true) }
    }
}
