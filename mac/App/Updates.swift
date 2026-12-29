// Settings, Updates: this app and the AI tools, what version each one has and whether something new is waiting.
import AppKit
import SwiftUI

private func isToday(_ at: JSON) -> Bool { at.date.map { Calendar.current.isDateInToday($0) } ?? false }

struct UpdatesPane: View {
    @Environment(Store.self) private var store
    @State private var feed = Feed("updates", "limits", "settings")
    /// Asked by hand: since when, and whether the check has been seen running. Once it's over there's an answer.
    @State private var asked: Date?
    @State private var running = false
    private var ais: [String] { store.used }
    var body: some View {
        Loaded(feed, rows: 4) { d in
            VStack(alignment: .leading, spacing: 24) {
                Inset(foot: source(d.app)) { AppUpdate(app: d.app); checkRow(d); automatic(d) }
                Inset("AI tools", foot: "Each one is updated with its own official command, never while it’s writing a reply here.") { ForEach(ais, id: \.self) { a in ToolUpdate(ai: a, name: tool(a), t: d.tools[a]) } }
            }
        }
        .task { await feed.follow("updates") }
        .task { while !Task.isCancelled { try? await Task.sleep(for: .seconds(30)); if Task.isCancelled { return }; await feed.load() } }
        .onChange(of: feed.data) { answer() }
        .onChange(of: store.route, initial: true) { if store.route.id == "updates", store.route.query["check"] != nil { store.route = Route(.settings, "updates"); check() } }
    }
    private func tool(_ ai: String) -> String { store.ai(ai).tool.str }
    private func source(_ app: JSON) -> String { app.repo.has && !app.missing.has ? "New versions of this app come from the releases of \(app.repo.str) on GitHub." : "" }
    /// One that waits for its reply doesn't keep you waiting too.
    private func busy(_ d: JSON) -> Bool { d.app.checking.isTrue || ais.contains { d.tools[$0].state.str == "updating" } }

    private func checkRow(_ d: JSON) -> some View {
        let busy: Bool = self.busy(d), times: [Double] = [d.app.checkedAt.double ?? 0] + ais.map { d.tools[$0].at.double ?? 0 }, last = times.max() ?? 0
        func hint() -> String { busy ? "Checking this app and the AI tools" : last > 0 ? "Last checked \(Words.since(Date(timeIntervalSince1970: last / 1000)))" : "Not checked yet" }
        return TimelineView(.everyMinute) { _ in
            Setting("Check for updates", hint()) {
                Button { check() } label: { HStack(spacing: 6) { if busy { ProgressView().controlSize(.mini) }; Text(busy ? "Checking" : "Check now") } }.buttonStyle(.pill).disabled(busy)
            }
        }
    }
    private func automatic(_ d: JSON) -> some View {
        Setting("Update automatically", d.app["self"].isTrue ? "Updates the AI tools about once a day, and this app while you’re away from the Mac" : "Updates the AI tools about once a day, and tells you about new versions of this app") {
            Switch("Update automatically", d.auto.isTrue) { store.set(["updates": ["auto": $0]]) }
        }
    }

    // ---- A check by hand ----
    private func check() {
        asked = .now; running = false
        Task { let ok = await store.attempt { try await API.call("updates/check", [:]) }; if !ok { asked = nil } }
    }
    private func answer() {
        guard let since = asked, let d = feed.data else { return }
        if busy(d) { running = true; return }
        guard running || (d.app.checkedAt.double ?? 0) >= (since.timeIntervalSince1970 * 1000).rounded(.down) else { return }
        asked = nil; store.toast(found(d))
    }
    /// What a check by hand found out, in one sentence.
    private func found(_ d: JSON) -> String {
        let app = d.app, v = app.next.version.str
        switch app.state.str {
        case "ready": return "Version \(v) is ready to install."
        case "available": return "Version \(v) is available."
        case "failed", "missing": return app.error.str
        default: break
        }
        let bad: [String] = ais.filter { d.tools[$0].state.str == "failed" }.map(tool), later: [String] = ais.filter { d.tools[$0].state.str == "waiting" }.map(tool)
        if !bad.isEmpty { return "This app is up to date. \(Words.list(bad)) couldn’t be updated." }
        if !later.isEmpty { return "This app is up to date. \(Words.list(later)) \(later.count > 1 ? "are busy right now and follow by themselves" : "is busy right now and follows by itself")." }
        let fresh: [String] = ais.filter { a in let at = d.tools[a].changedAt; return isToday(at) && Date.now.timeIntervalSince(at.date ?? .distantPast) < 1800 }.map(tool)
        return "\(fresh.isEmpty ? "" : "Updated \(Words.list(fresh)). ")You have the newest version of everything."
    }
}

/// This app: its version, the next one, and how it gets here.
private struct AppUpdate: View {
    let app: JSON
    @Environment(Store.self) private var store
    @State private var sent = false
    private var new: String { app.next.version.str }
    private var error: String { app.error.str }
    private var mine: String { "Version \(app.version.str)" }
    var body: some View {
        switch app.state.str {
        case "ready":
            face("Version \(new) is ready", waiting) {
                if app.restarting.isTrue { Button("Not now") { restart(false) }.buttonStyle(.pill) } else { Button(error.isEmpty ? "Restart to update" : "Try again") { restart(true) }.buttonStyle(.primary).disabled(sent && error.isEmpty) }
            }
            if !error.isEmpty { ErrorText(error).padding(.horizontal, 16).padding(.vertical, 11) }
            news
        case "available":
            face("Version \(new) is available", "You have \(app.version.str)") {
                if app["self"].isTrue { Button("Download") { store.call("updates/download") }.buttonStyle(.primary) } else { Out("Open on GitHub", app.next.url.str) }
            }
            if app.command.has { SetupBox { Text("Get it in Terminal, then start the app again:"); Command(app.command.str) } }
            news
        case "downloading", "preparing": face(Self.name, mine) { Tag(app.state.str == "preparing" ? "Preparing \(new)" : "Downloading \(new)", .busy) }
        case "checking": face(Self.name, mine) { Tag("Checking", .busy) }
        case "missing":
            face(Self.name, mine) {
                if app.missing.str == "github" { Button("Connect GitHub") { store.go(.settings, "github") }.buttonStyle(.pill) }
                else if app.missing.str == "place" { Button("Move to Applications…") { System.shared.moveHome() }.buttonStyle(.pill) }
            }
            note(error)
        case "failed":
            face(Self.name, mine) { Tag("Not updated", .bad) }
            note("\(error) It’s tried again later.")
        case "current": face(Self.name, mine) { Tag(isToday(app.updatedAt) ? "Updated today" : "Up to date", .good) }
        default: face(Self.name, mine) { EmptyView() }
        }
    }
    private static let name = "AI Command Center"
    private var waiting: String {
        if app.restarting.isTrue { return "Restarts as soon as the reply that’s being written is done" }
        if !error.isEmpty { return "You still have \(app.version.str)" }
        return "You have \(app.version.str)" + (app.alone.isTrue ? ". It goes in by itself while you’re away." : app.onQuit.isTrue ? ". It’s also installed when you quit." : "")
    }
    private func face<End: View>(_ title: String, _ hint: String, @ViewBuilder end: () -> End) -> some View {
        HStack(spacing: 12) {
            Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 44, height: 44).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) { Text(title).fontWeight(.medium); Text(hint).font(.system(size: 12.5)).quiet().fixedSize(horizontal: false, vertical: true) }.accessibilityElement(children: .combine)
            Spacer(minLength: 8); end().layoutPriority(1)
        }.padding(.horizontal, 16).padding(.vertical, 11)
    }
    private func note(_ text: String) -> some View { Text(text).font(.system(size: 13)).quiet().fixedSize(horizontal: false, vertical: true).padding(.horizontal, 16).padding(.vertical, 11) }
    @ViewBuilder private var news: some View {
        if app.next.notes.has { VStack(alignment: .leading, spacing: 8) { Text("What’s new in \(new)").font(.system(size: 13.5, weight: .semibold)).accessibilityAddTraits(.isHeader); Markdown(text: app.next.notes.str, size: 13).foregroundStyle(Look.ink2) }.padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 16) }
    }
    private func restart(_ on: Bool) { sent = on; Task { let ok = await store.attempt { try await API.call("updates/restart", ["on": on]) }; if !ok { sent = false } } }
}

/// One AI tool: its version, and what to do if it couldn't be updated.
private struct ToolUpdate: View {
    let ai: String, name: String, t: JSON
    private var state: String { t.state.str }
    private var hint: String {
        if state == "missing" { return "Not installed on this computer" }
        guard t.version.has else { return "Installed" }
        return "Version \(t.version.str)" + (state == "current" && isToday(t.changedAt) && t.from.has ? ", before \(t.from.str)" : "")
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ToolRow(ai: ai, name: name, hint: hint) { end }
            if t.error.has, state == "failed" || state == "manual" { VStack(alignment: .leading, spacing: 8) {
                Text(t.error.str + (state == "failed" ? " It’s tried again later. To see more, run this in Terminal:" : " Run this in Terminal:")).font(.system(size: 13)).quiet().fixedSize(horizontal: false, vertical: true)
                Command(t.manual.has ? t.manual.str : t.command.str)
            }.padding(.horizontal, 16).padding(.bottom, 16) }
        }
    }
    @ViewBuilder private var end: some View {
        switch state {
        case "updating": Tag("Updating", .busy)
        case "waiting": Tag("After this reply", .busy)
        case "missing": Button("Set up") { Store.shared.go(.settings, "ais") }.buttonStyle(.pill)
        case "failed": Tag("Not updated", .bad)
        case "manual": Tag("By hand")
        case "current": Tag(isToday(t.changedAt) ? "Updated today" : "Up to date", .good)
        default: Tag("Not checked yet")
        }
    }
}
