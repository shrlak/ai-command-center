// Which model answers next, and with how much thinking: the rules of the engine's pick.js, and the menu for it.
import SwiftUI

struct Now { var model: String?, level: String?, name = "", levelName = "", real: String?; var said: String { [name.isEmpty ? "Usual model" : name, levelName].filter { !$0.isEmpty }.joined(separator: " ") } }

enum Pick {
    static let levels = ["none": "Off", "minimal": "Minimal", "low": "Low", "medium": "Medium", "high": "High", "xhigh": "Extra high", "max": "Max", "ultra": "Ultra"]
    static func levelName(_ id: String?) -> String { guard let id, !id.isEmpty else { return "" }; return levels[id] ?? cap(id) }
    private static func cap(_ s: some StringProtocol) -> String { s.prefix(1).uppercased() + s.dropFirst() }
    private static func low(_ s: String?) -> String { (s ?? "").trimmingCharacters(in: .whitespaces).lowercased() }
    /// Without the day it came out and the mark for a longer memory.
    private static func bare(_ s: String?) -> String { low(s).replacing(/\[1m\]$/, with: "").replacing(/-\d{8}$/, with: "") }

    /// What a name stands for in a list: an id from it, an id with a level at its end, the full name that a chat notes, or the name you see.
    static func find(_ list: [JSON], _ name: String?) -> (m: JSON, level: String?)? {
        let n = low(name); guard !n.isEmpty else { return nil }
        if let m = list.first(where: { low($0["id"].string) == n }) { return (m, nil) }
        for m in list { if let l = m.levels.list.first(where: { low($0.use.string) == n && $0.use.has }) { return (m, l["id"].string) } }
        let short = n.replacing(/^(claude|gemini)\s/, with: "")
        return (list.first { low($0.real.string) == n } ?? list.first { bare($0.real.string ?? $0["id"].string) == bare(n) } ?? list.first { low($0.name.string) == n || low($0.name.string) == short }).map { ($0, nil) }
    }
    /// A name to read for a model that's on no list.
    static func readable(_ id: String?) -> String {
        let s = bare(id)
        func v(_ a: Substring, _ b: Substring?) -> String { b.map { "\(a).\($0)" } ?? String(a) }
        if let m = s.wholeMatch(of: /claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?/) { return "\(cap(m.1)) \(v(m.2, m.3))" }
        if let m = s.wholeMatch(of: /claude-(\d+)(?:-(\d{1,2}))?-([a-z]+)/) { return "\(cap(m.3)) \(v(m.1, m.2))" }
        if let m = s.wholeMatch(of: /gpt-(\d[a-z\d.]*)(?:-(\d{1,2}))?((?:-[a-z]+)*)/) { return (["GPT-\(v(m.1, m.2))"] + m.3.split(separator: "-").map { cap($0) }).joined(separator: " ") }
        if let m = s.wholeMatch(of: /gemini-(\d[\d.]*)-([a-z]+(?:-[a-z]+)*)/) { return m.2.split(separator: "-").map { levels[String($0)] ?? cap($0) }.joined(separator: " ") }
        if let m = s.wholeMatch(of: /grok-(\d.*)/) { return "Grok " + m.1.split(separator: "-").map { cap($0) }.joined(separator: " ") }
        return (id ?? "").trimmingCharacters(in: .whitespaces)
    }
    static func next(_ ai: String, _ list: [JSON], _ picked: JSON, _ noted: JSON) -> Now {
        let usual = list.first { $0.usual.isTrue } ?? (ai == "claude" ? nil : list.first), pm = picked.model.str, nm = noted.model.str
        let wish = find(list, pm), was = find(list, nm)
        func has(_ m: JSON?, _ level: String?) -> String? { guard let level, !level.isEmpty, m?.levels.list.contains(where: { $0["id"].str == level }) == true else { return nil }; return level }
        let lost = pm.isEmpty && !nm.isEmpty && was == nil && ai != "claude" && usual != nil
        let m = !pm.isEmpty ? wish?.m : was != nil ? was!.m : !nm.isEmpty && !lost ? nil : usual
        let other = m != nil ? nil : !pm.isEmpty ? pm : !nm.isEmpty ? nm : nil
        var level: String?
        if let m { level = has(m, picked.level.string) ?? (!pm.isEmpty ? has(m, wish?.level) : lost ? nil : has(m, was?.level) ?? has(m, noted.level.string)) ?? m.level.string }
        else { level = picked.level.has ? picked.level.string : pm.isEmpty ? noted.level.string : nil }
        return Now(model: m?["id"].string, level: level, name: m?.name.string ?? readable(other), levelName: levelName(level), real: m.map { $0.real.string ?? $0["id"].str } ?? other)
    }
}

struct Who: Identifiable { let ai: String; var picked = JSON.null, noted = JSON.null; var id: String { ai } }
extension Who { static func seats(_ seats: [JSON]) -> [Who] { seats.map { Who(ai: $0.provider.str, picked: .object(["model": $0.model, "level": $0.level])) } } }

/// The button that says which model answers next, and its menu. For a group, every AI has a part of its own.
struct ModelMenu: View {
    let who: [Who]; var field = false, running = false; let pick: (String, [String: String]) -> Void
    @Environment(Store.self) private var store
    private func list(_ ai: String) -> [JSON] { store.ai(ai).status.models.list }
    var body: some View {
        let one = who.first, now = one.map { Pick.next($0.ai, list($0.ai), $0.picked, $0.noted) }
        if who.count > 1 {
            Menu { ForEach(who) { w in Menu { rows(w) } label: { Text(Words.name(w.ai)); Text(Pick.next(w.ai, list(w.ai), w.picked, w.noted).said) } } } label: {
                HStack(spacing: 6) { HStack(spacing: -6) { ForEach(who) { Avatar(ai: $0.ai, size: 20) } }; Text("Models"); chevron }.accessibilityElement(children: .ignore).accessibilityLabel("Models: \(Words.list(who.map { "\(Words.name($0.ai)) with \(Pick.next($0.ai, list($0.ai), $0.picked, $0.noted).said)" }))")
            }.modifier(Plain(field: field))
        } else if let one, let now, field || !list(one.ai).isEmpty {
            Menu { rows(one) } label: { HStack(spacing: 5) { Text(now.name.isEmpty ? "Usual model" : now.name); if !now.levelName.isEmpty { Text(now.levelName).foregroundStyle(Look.ink3) }; chevron }.accessibilityElement(children: .ignore).accessibilityLabel("Model of \(Words.name(one.ai)): \(now.said)") }
                .modifier(Plain(field: field)).disabled(list(one.ai).isEmpty)
        }
    }
    private var chevron: some View { Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold)).foregroundStyle(Look.ink3) }
    private struct Plain: ViewModifier { let field: Bool; func body(content: Content) -> some View { content.menuStyle(.button).buttonStyle(Pill(small: !field)).menuIndicator(.hidden).fixedSize() } }

    @ViewBuilder private func rows(_ w: Who) -> some View {
        let all = list(w.ai), now = Pick.next(w.ai, all, w.picked, w.noted), cur = all.first { $0["id"].string == now.model }, own = cur != nil && now.level != cur!.level.string ? now.level : nil
        let older = all.contains { !$0.more.isTrue } ? all.filter { $0.more.isTrue } : [], main = all.filter { m in !older.contains(m) }, levels = cur?.levels.list ?? []
        let used = store.ai(w.ai).limits.list.filter { $0.left.double == 0 && !$0.expired.isTrue && $0.label.str.hasPrefix("Weekly, ") }
        let row = { (m: JSON) in
            let out = used.first { m.name.str.lowercased().hasPrefix($0.label.str.dropFirst(8).lowercased()) }
            return Toggle(isOn: .init { m["id"].string == now.model } set: { _ in pick(w.ai, ["model": m["id"].str, "level": m.levels.list.contains { $0["id"].string == own } ? own ?? "" : ""]) }) {
                Text(m.name.str); if let out { Text("Limit used up" + (out.resetsAt.date.map { " until \(Words.when($0))" } ?? "")) } else if m.text.has { Text(m.text.str) }
            }
        }
        if all.isEmpty { Text("\(Words.name(w.ai))’s models show up here once it’s set up") }
        ForEach(main) { row($0) }
        // Claude Code goes on with any model that a chat was written with, so that one has a row too.
        if let lone = now.model == nil ? now.real : w.ai == "claude" && w.noted.model.has && Pick.find(all, w.noted.model.string) == nil ? w.noted.model.string : nil, !all.isEmpty {
            Toggle(isOn: .init { now.model == nil } set: { _ in pick(w.ai, ["model": w.noted.model.string == lone ? "" : lone, "level": ""]) }) { Text(Pick.readable(lone)); Text("Not on \(Words.name(w.ai))’s list right now") }
        }
        if !levels.isEmpty || !older.isEmpty { Divider() }
        if !levels.isEmpty {
            Menu {
                ForEach(levels) { v in Toggle(isOn: .init { v["id"].string == now.level } set: { _ in pick(w.ai, ["model": w.picked.model.str, "level": v["id"].str]) }) { Text(v.name.str + (v["id"].string == cur?.level.string ? " (default)" : "")); if v.text.has { Text(v.text.str) } } }
                if w.ai == "claude" { Divider(); Text("Higher effort is more thorough, but reaches your limits faster.") }
            } label: { Text(["chatgpt": "Thinking", "gemini": "Thinking level"][w.ai] ?? "Effort"); if !now.levelName.isEmpty { Text(now.levelName) } }
        }
        if !older.isEmpty { Menu("More models") { ForEach(older) { row($0) } } }
        if running { Divider(); Text("Counts from the next reply.") }
    }
}
