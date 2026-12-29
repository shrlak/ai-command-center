// What a group works with: folders on this Mac, GitHub repositories, and what's at Cloudflare. You tick as many as you like.
import SwiftUI

enum Places {
    static let most = 100
    static let kinds = ["worker": "Worker", "pages": "Pages site", "d1": "Database", "r2": "Bucket"]
    /// Two places are the same if this is the same.
    static func key(_ p: JSON) -> String {
        switch p.kind.str {
        case "folder": return "folder:\(p.path.str)"
        case "repo": return "repo:\(p.name.str.lowercased())"
        default: return "cloudflare:\(p.account.str):\(p.type.str):\(p.name.str)"
        }
    }
    static func words(_ p: JSON) -> String {
        if p.kind.str == "folder" { return "Folder" }
        if p.kind.str == "repo" { return "GitHub repository" }
        let k = kinds[p.type.str] ?? p.type.str
        return "Cloudflare \(p.type.str == "pages" ? k : k.lowercased())"
    }
    static func folder(_ path: String, _ name: String) -> JSON { .object(["kind": .string("folder"), "path": .string(path), "name": .string(name)]) }
    static func repo(_ name: String) -> JSON { .object(["kind": .string("repo"), "name": .string(name)]) }
    /// Everything that belongs to a project.
    static func of(_ project: JSON) -> [JSON] {
        var out: [JSON] = []; let c = project.cloudflare
        if project.path.has { out.append(folder(project.path.str, project.name.str)) } else if project.repo.has { out.append(repo(project.repo.str)) }
        if c.has { out.append(.object(["kind": .string("cloudflare"), "account": c.account, "type": c.kind, "name": c.name])) }
        return out
    }
}

struct PlaceIcon: View {
    private let p: JSON
    private let size: CGFloat
    init(_ p: JSON, size: CGFloat = 18) { self.p = p; self.size = size }
    private static let logos = ["worker": "cloudflare-workers", "pages": "cloudflare-pages", "d1": "cloudflare-d1", "r2": "cloudflare-r2"]
    var body: some View {
        switch p.kind.str {
        case "folder": Image(systemName: "folder").font(.system(size: size * 0.8)).frame(width: size, height: size).accessibilityHidden(true)
        case "repo": Logo(name: "github", size: size)
        default: Image(PlaceIcon.logos[p.type.str] ?? "cloudflare-workers").renderingMode(.template).resizable().scaledToFit().frame(width: size, height: size).accessibilityHidden(true)
        }
    }
}

/// The chosen ones as tokens. After a few, the rest is a number that opens the list.
struct PlaceTokens: View {
    private let places: [JSON]
    private let most: Int
    private let onChange: ([JSON]) -> Void
    private let onMore: () -> Void
    init(places: [JSON], most: Int = 4, onChange: @escaping ([JSON]) -> Void, onMore: @escaping () -> Void) { self.places = places; self.most = most; self.onChange = onChange; self.onMore = onMore }
    var body: some View {
        let shown: [JSON] = places.count > most ? Array(places.prefix(most - 1)) : places, rest = places.count - shown.count
        ForEach(shown, id: \.self) { p in
            Token(name: p.name.str, remove: { onChange(places.filter { Places.key($0) != Places.key(p) }) }) { PlaceIcon(p, size: 16).padding(.leading, 4) }.help(p.path.string ?? Places.words(p))
        }
        if rest > 0 { Button(action: onMore) { Text("and \(rest) more").fontWeight(.medium).foregroundStyle(Look.blueText).padding(.horizontal, 13).frame(height: 30).background(Look.blue.opacity(0.13), in: Capsule()).contentShape(Capsule()) }.buttonStyle(.plain).fixedSize() }
    }
}

private struct PlaceRow: Identifiable { let p: JSON, sub: String; var at: Date?; var id: String { Places.key(p) } }

/// The list to tick from: every known folder, every repository, and everything at Cloudflare.
struct PlacesSheet: View {
    private let onSave: ([JSON]) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(Store.self) private var store
    @State private var mine: [JSON]
    @State private var search = ""
    @State private var focus = 0
    @State private var tab = "all"
    @State private var error: String?
    @State private var busy = false
    @State private var github = Feed("settings")
    @State private var cloudflare = Feed("cloudflare", "settings")
    init(places: [JSON], onSave: @escaping ([JSON]) async throws -> Void) { self.onSave = onSave; _mine = State(initialValue: places) }

    // ---- What there is ----
    private func fits(_ r: PlaceRow) -> Bool { let s = search.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(); return s.isEmpty || "\(r.p.name.str) \(r.sub)".lowercased().contains(s) }
    private var folders: [PlaceRow] {
        let projects = store.s.projects.list.filter { $0.path.has }, known = Set(projects.map { $0.path.str })
        let own = mine.filter { $0.kind.str == "folder" && !known.contains($0.path.str) }.map { PlaceRow(p: $0, sub: $0.path.str) }
        let there = projects.filter { $0.there != .bool(false) }.map { PlaceRow(p: Places.folder($0.path.str, $0.name.str), sub: $0.path.str, at: $0.at.date) }
        return (own + there).filter { fits($0) }
    }
    private var repos: [PlaceRow] {
        var local: [String: String] = [:]
        for p in store.s.projects.list where p.path.has && p.repo.has { local[p.repo.str.lowercased()] = p.path.str }
        let all = (github.data?.list ?? []).map { r -> PlaceRow in
            let about = [r["private"].isTrue ? "Private" : "Public", r["description"].str].filter { !$0.isEmpty }.joined(separator: ", ")
            return PlaceRow(p: Places.repo(r.name.str), sub: local[r.name.str.lowercased()].map { "On this computer in \($0)" } ?? about, at: r.pushedAt.date)
        }
        return all.filter { fits($0) }
    }
    private var sites: [PlaceRow] {
        let all = (cloudflare.data?.items.list ?? []).map { i -> PlaceRow in
            let p = JSON.object(["kind": .string("cloudflare"), "account": i.account, "type": i.kind, "name": i.name])
            return PlaceRow(p: p, sub: Places.kinds[i.kind.str] ?? i.kind.str, at: i.at.date)
        }
        return all.filter { fits($0) }
    }
    private func shows(_ t: String) -> Bool { tab == "all" || tab == t }
    private func waits(_ f: Feed) -> Bool { f.data == nil && f.error == nil }
    private func count(_ kind: String) -> Int { mine.filter { $0.kind.str == kind }.count }

    // ---- What you choose ----
    private func toggle(_ p: JSON) { let k = Places.key(p); error = nil; if mine.contains(where: { Places.key($0) == k }) { mine.removeAll { Places.key($0) == k } } else { mine.append(p) } }
    private func all(_ list: [JSON], _ add: Bool) { let keys = Set(list.map { Places.key($0) }); error = nil; mine.removeAll { keys.contains(Places.key($0)) }; if add { mine += list } }
    private func addFolder() { Task { if let path = await Folders.choose(start: nil) { let n = Words.folder(path); all([Places.folder(path, n.isEmpty ? path : n)], true) } } }
    private func save() async {
        guard mine.count <= Places.most else { error = "A group can work with up to \(Places.most) of them. Take some away first."; return }
        busy = true
        do { try await onSave(mine); dismiss() } catch { self.error = error.localizedDescription; busy = false }
    }

    // ---- The page ----
    var body: some View {
        Paper(title: "What may they open?", wide: true) {
            SearchField(placeholder: "Search by name", text: $search, focus: focus).accessibilityElement(children: .contain).accessibilityLabel("Search folders, repositories and Cloudflare")
            Segments("Show", $tab, [Choice("all", "All", count: mine.count), Choice("folder", "Folders", count: count("folder")), Choice("repo", "GitHub", count: count("repo")), Choice("cloudflare", "Cloudflare", count: count("cloudflare"))])
            if let error { ErrorText(error) }
            // The list scrolls by itself, so the search and your choice of what to see stay in place.
            ScrollView { lists.padding(.horizontal, 10).padding(.bottom, 10) }.frame(height: 370).padding(.horizontal, -10)
        } foot: {
            HStack(spacing: 8) {
                Text(mine.isEmpty ? "Nothing selected" : "\(mine.count) selected").monospacedDigit().quiet().lineLimit(1)
                Spacer(minLength: 8)
                Buttons(action: "Save selection", busy: busy) { await save() }
            }.layoutPriority(1)
        }
        .onAppear { focus += 1 }.task { await github.follow("github/repos") }.task { await cloudflare.follow("cloudflare") }
    }
    private var lists: some View {
        let f = folders, r = repos, c = sites, on = Set(mine.map { Places.key($0) }), free = search.isEmpty
        let found = (shows("folder") ? f.count : 0) + (shows("repo") ? r.count : 0) + (shows("cloudflare") ? c.count : 0)
        return LazyVStack(alignment: .leading, spacing: 2) {
            if shows("folder"), free || !f.isEmpty { group("Folders on this computer", f, on, none: nil) { adder } }
            if shows("repo"), free || !r.isEmpty { group("GitHub repositories", r, on, none: github.data == nil || github.error != nil ? nil : "Your GitHub account has no repositories yet.") { githubNote } }
            if shows("cloudflare"), free || !c.isEmpty { group("Cloudflare", c, on, none: cloudflare.data?.connected.isTrue == true && cloudflare.error == nil ? "This account has nothing deployed yet." : nil) { cloudflareNote } }
            if !free, found == 0, !waits(github), !waits(cloudflare) { Text("Nothing matches “\(search)”.").quiet().frame(maxWidth: .infinity).padding(.vertical, 18) }
        }
    }
    @ViewBuilder private func group<Top: View>(_ title: String, _ rows: [PlaceRow], _ on: Set<String>, none: String?, @ViewBuilder top: () -> Top) -> some View {
        let left = rows.contains { !on.contains($0.id) }
        HStack(alignment: .firstTextBaseline) {
            Text(title).font(.system(size: 14, weight: .semibold)).accessibilityAddTraits(.isHeader); Spacer()
            if rows.count > 1 { Button(left ? "Select all \(rows.count)" : "Select none") { all(rows.map(\.p), left) }.buttonStyle(.wordy).accessibilityLabel(left ? "Select all \(rows.count), \(title)" : "Select none, \(title)") }
        }.padding(.horizontal, 10).padding(.top, 14).padding(.bottom, 4)
        top()
        if rows.isEmpty { if let none { Text(none).quiet().padding(.horizontal, 10).padding(.vertical, 4) } } else { ForEach(rows) { r in line(r, on.contains(r.id)) } }
    }
    private func line(_ r: PlaceRow, _ on: Bool) -> some View {
        Button { toggle(r.p) } label: {
            HStack(spacing: 11) {
                Image(systemName: on ? "checkmark.square.fill" : "square").font(.system(size: 16)).foregroundStyle(on ? Look.blue : Look.ink3)
                PlaceIcon(r.p, size: 19).foregroundStyle(Look.ink2)
                VStack(alignment: .leading, spacing: 1) {
                    HStack(alignment: .firstTextBaseline) { Text(r.p.name.str).fontWeight(.semibold).lineLimit(1); Spacer(minLength: 8); if r.at != nil { Clock(at: r.at) } }
                    if !r.sub.isEmpty { Text(r.sub).font(.system(size: 12.5)).quiet().lineLimit(1).truncationMode(r.p.kind.str == "folder" ? .middle : .tail) }
                }
            }.padding(.horizontal, 10).padding(.vertical, 7)
        }.buttonStyle(RowStyle(radius: 12)).accessibilityRepresentation { Toggle(isOn: Binding { on } set: { _ in toggle(r.p) }) { Text("\(r.p.name.str), \(r.sub)") } }
    }
    private var adder: some View {
        Button { addFolder() } label: { HStack(spacing: 11) { Image(systemName: "plus").font(.system(size: 13, weight: .medium)).frame(width: 18); Text("Add another folder").fontWeight(.medium); Spacer(minLength: 0) }.foregroundStyle(Look.blueText).padding(.horizontal, 10).padding(.vertical, 8) }.buttonStyle(RowStyle(radius: 12))
    }
    @ViewBuilder private var githubNote: some View {
        if let e = github.error { note(e, "Connect GitHub", "github") } else if waits(github) { Waiting(rows: 3).padding(10) }
    }
    @ViewBuilder private var cloudflareNote: some View {
        let d = cloudflare.data ?? .null, gaps = d.gaps.list.map(\.str)
        if let e = cloudflare.error { note(e, "Connect Cloudflare", "cloudflare") }
        else if waits(cloudflare) { Waiting(rows: 3).padding(10) }
        else if !d.connected.isTrue { note(d.error.has ? d.error.str : "Cloudflare isn’t connected.", "Connect Cloudflare", "cloudflare") }
        else if !gaps.isEmpty { Text("The token can’t list \(gaps.joined(separator: ", ")).").quiet().fixedSize(horizontal: false, vertical: true).padding(.horizontal, 10).padding(.vertical, 4) }
    }
    /// Why there's nothing to choose from, and the page where you can change that.
    private func note(_ text: String, _ link: String, _ pane: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) { Text(text).quiet().fixedSize(horizontal: false, vertical: true); Button(link) { dismiss(); store.go(.settings, pane) }.buttonStyle(.wordy).fixedSize() }.padding(.horizontal, 10).padding(.vertical, 4)
    }
}
