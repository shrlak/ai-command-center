// Words for numbers, times and names, the same on every screen.
import Foundation

enum Words {
    nonisolated static let names = ["claude": "Claude", "chatgpt": "ChatGPT", "gemini": "Gemini", "grok": "Grok", "duet": "Duet", "you": "You"]
    /// The AIs with a plan of their own, always in this order.
    nonisolated static let order = ["claude", "chatgpt", "gemini", "grok"]
    static func name(_ ai: String) -> String { names[ai] ?? ai }
    /// The first two letters, as the sign of an AI. Empty for anything else.
    static func sign(_ ai: String) -> String { ai == "you" ? "" : names[ai].map { String($0.prefix(2)) } ?? "" }
    nonisolated static let sources = ["claude-code": "Claude Code", "claude-cloud": "Claude Code in the cloud", "cowork": "Claude Cowork", "codex": "Codex", "antigravity": "Antigravity", "grok": "Grok Build", "chatgpt-export": "ChatGPT", "claude-export": "Claude", "gemini-export": "Gemini", "grok-export": "Grok", "claude-live": "Claude", "chatgpt-live": "ChatGPT", "gemini-live": "Gemini", "grok-live": "Grok", "duet-live": "Claude Duet", "app": "AI Command Center"]
    static let sites = ["claude": "https://claude.ai", "chatgpt": "https://chatgpt.com", "gemini": "https://gemini.google.com", "grok": "https://grok.com"]
    static let may = [("read", "Only read"), ("edit", "Edit files"), ("run", "Edit files and run commands"), ("all", "Everything, without asking")]
    static let levels = ["normal": "normal", "warning": "high", "critical": "critical"]

    static func list(_ items: [String]) -> String { items.count < 2 ? items.joined() : "\(items.dropLast().joined(separator: ", ")) and \(items.last!)" }
    static func plural(_ n: Int, _ one: String, _ many: String? = nil) -> String { "\(n) \(n == 1 ? one : many ?? one + "s")" }
    static func short(_ n: Double) -> String { n >= 1e6 ? String(format: n >= 1e7 ? "%.0fM" : "%.1fM", n / 1e6) : n >= 1000 ? "\(Int((n / 1000).rounded()))K" : String(Int(n)) }

    // ---- Times ----
    private static func format(_ f: String) -> DateFormatter { let d = DateFormatter(); d.setLocalizedDateFormatFromTemplate(f); return d }
    private static let time = format("jmm"), weekday = format("EEE"), longWeekday = format("EEEE"), date = format("MMMd"), longDay = format("EEEEMMMMd")
    static func clock(_ t: Date) -> String { time.string(from: t) }
    static func dayTitle(_ t: Date) -> String { longDay.string(from: t) }
    static func days(_ t: Date) -> Int { let c = Calendar.current; return c.dateComponents([.day], from: c.startOfDay(for: .now), to: c.startOfDay(for: t)).day ?? 0 }
    /// "6:10 PM", "tomorrow, 9:00 AM", "Sun, 9:00 AM", "Jan 4"
    static func when(_ t: Date) -> String { let d = days(t); return d == 0 ? clock(t) : d == 1 ? "tomorrow, \(clock(t))" : d > 1 && d < 7 ? "\(weekday.string(from: t)), \(clock(t))" : date.string(from: t) }
    /// The same when the day is enough: "6:10 PM", "tomorrow", "Sunday", "Jan 4"
    static func onDay(_ t: Date) -> String { let d = days(t); return d == 0 ? clock(t) : d == 1 ? "tomorrow" : d > 1 && d < 7 ? longWeekday.string(from: t) : date.string(from: t) }
    static func ago(_ t: Date?) -> String {
        guard let t else { return "" }
        let m = Int((Date.now.timeIntervalSince(t) / 60).rounded()), d = -days(t)
        return m < 1 ? "now" : m < 60 ? "\(m) min" : d == 0 ? clock(t) : d == 1 ? "Yesterday" : d < 7 ? weekday.string(from: t) : date.string(from: t)
    }
    /// "just now", "4 min ago", "at 5:55 PM", "yesterday", "on Mon"
    static func since(_ t: Date?) -> String { guard let t else { return "not yet" }; let a = ago(t), d = -days(t); return a == "now" ? "just now" : a.hasSuffix(" min") ? "\(a) ago" : d == 0 ? "at \(a)" : d == 1 ? "yesterday" : "on \(a)" }
    static func stamp(_ t: Date) -> String { let d = -days(t); return "\(d == 0 ? "Today" : d == 1 ? "Yesterday" : d < 7 ? weekday.string(from: t) : date.string(from: t)), \(clock(t))" }
    /// "at 2:40 AM", "tomorrow at 2:40 AM", "on Sunday at 9:00 AM"
    static func atTime(_ t: Date) -> String { let d = days(t); return d == 0 ? "at \(clock(t))" : d == 1 ? "tomorrow at \(clock(t))" : "on \(onDay(t)) at \(clock(t))" }

    // ---- Places ----
    /// A worktree that Claude Code made belongs to its project.
    nonisolated static func folder(_ p: String) -> String { p.replacing(/\/\.claude\/worktrees\/.*$/, with: "").split(separator: "/").last.map(String.init) ?? "" }
    /// Where a chat is at home, in a word: its folder, its project on the website, or its repository.
    nonisolated static func home(_ c: JSON) -> String { let f = folder(c.cwd.str); return !f.isEmpty ? f : c.project.string ?? c.repo.string?.split(separator: "/").last.map(String.init) ?? "" }
    /// Whose picture a chat shows. Duet's chats run on your Claude account, but Duet is who you talked to.
    static func face(_ c: JSON) -> String { c.source.str.hasPrefix("duet-") ? "duet" : c.provider.str }
    static func readable(_ model: String) -> String { model.replacing(/^claude-/, with: "").replacingOccurrences(of: "-", with: " ").capitalized }

    // ---- Limits ----
    static func gb(_ n: Double?) -> String { n.map { String(format: "%.1f", $0 / 1_073_741_824) } ?? "–" }
    static func speed(_ n: Double?) -> String { guard let n else { return "–" }; return n < 999_500 ? "\(Int((n / 1000).rounded())) KB/s" : String(format: n < 9.95e6 ? "%.1f MB/s" : "%.0f MB/s", n / 1e6) }
    /// What a chat or a group at work is doing. Without titles it doesn't say where either, because somebody else may be looking.
    static func doing(_ s: JSON, titles: Bool = true) -> String {
        if titles, s.doing.has { return s.doing.str }
        if s.kind.str == "group", s.detail.has { return s.detail.str }
        return titles && s.detail.has ? "In \(s.detail.str)" : "Working"
    }
    static func windowTitle(_ label: String) -> String { if let m = label.firstMatch(of: /[\w-]*(hour|minute)|[Dd]aily/) { return String(m.0) }; return label.lowercased().contains("week") ? "Weekly" : label }
    static func windows(_ limits: JSON) -> (short: JSON?, long: JSON?) {
        let now = limits.list.filter { !$0.expired.isTrue && $0.left.double != nil }
        return (now.first { $0.label.str.contains(/hour|minute|daily/.ignoresCase()) }, now.first { $0.label.str.contains(/week|month/.ignoresCase()) })
    }
    private static func roughly(_ t: Date) -> String { let d = days(t), at = clock(Date(timeIntervalSince1970: (t.timeIntervalSince1970 / 600).rounded() * 600)); return d == 0 ? "around \(at)" : d == 1 ? "tomorrow around \(at)" : "on \(longWeekday.string(from: t))" }
    /// For a limit that won't last until its reset if it goes on like this.
    static func pace(_ l: JSON) -> String? { guard let t = l.runsOutAt.date, t > .now, l.left.int > 0 else { return nil }; return "At this pace it runs out \(roughly(t))" }
    /// Of a plan's two limits, the one that ends first at this pace.
    static func ending(_ l: JSON) -> JSON? { [l.short, l.long].filter { pace($0) != nil }.min { $0.runsOutAt.double! < $1.runsOutAt.double! } }
    /// The plan with the most left, if it's worth changing over to. Of its two limits the lower one counts.
    static func roomiest(_ limits: JSON, not: String? = nil) -> (ai: String, left: Int)? {
        var best: (ai: String, left: Int)?
        for ai in order where ai != not {
            let l = limits[ai]; guard l.now.has else { continue }
            let left = [l.short, l.long].filter { $0.has }.map { $0.left.int }.min() ?? 0
            if left >= 30, left > best?.left ?? 0 { best = (ai, left) }
        }
        return best
    }
}
