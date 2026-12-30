// Your messages that are still on their way, and how they find their place in a chat.
import Foundation

/// A message you send from here shows at once, and arrives a second time through the tool's own session file.
/// This decides which of a turn's texts are in the chat already, so nothing appears twice or gets lost. The engine's turns.js has the same rules.
enum Turns {
    /// row: the message as the engine sent it, with its star and what others think of it.
    struct Item: Identifiable, Equatable { let id: String; var role = "", text = "", ts: Date?, seq: Int?, turn = JSON.null, row = JSON.null, sent = false, begun = false; fileprivate var at = 0.0 }
    private static func bare(_ s: String) -> String { s.filter { !$0.isWhitespace } }
    struct Placed { let you: JSON?, replies: [JSON], echo: [JSON], left: [String], at: Double }
    static func place(_ turn: JSON, _ messages: [JSON]) -> Placed {
        let from = turn.afterSeq.double ?? 0, after = messages.filter { ($0.seq.double ?? 0) > from }
        // While a turn runs, nobody else writes to the chat. Once it has ended, a later message may come from another window. exact: that can happen at any time.
        let state = turn.state.str, over = state == "failed" || state == "stopped"
        let i = after.firstIndex { $0.role.str == "user" && (!(over || turn.exact.isTrue) || bare($0.text.str) == bare(turn.text.str)) }
        let rest = i.map { Array(after[($0 + 1)...]) } ?? (over ? [] : after)
        let said = rest.firstIndex { $0.role.str == "user" }.map { Array(rest[..<$0]) } ?? rest
        let told = { (m: JSON) in over && turn.error.has && bare(m.text.str) == bare(turn.error.str) }
        // A question or a plan the AI wrote through a tool is in the chat, but it isn't one of the texts the turn has heard.
        let replies = said.filter { !told($0) && $0.mid.str.firstMatch(of: /^s\d*:/) == nil }
        return Placed(you: i.map { after[$0] }, replies: replies, echo: said.filter(told), left: state == "done" && !replies.isEmpty ? [] : turn.parts.list.dropFirst(replies.count).map(\.str), at: (said.last ?? i.map { after[$0] })?.seq.double ?? from)
    }
    /// Everything the page draws, in order: the chat, plus what your turns add to it for now.
    /// keys: kept by the page. A text keeps its key when it moves from the turn into the chat, so it stays where it is instead of being drawn again.
    static func compose(_ messages: [JSON], _ turns: [JSON], _ keys: inout [Int: String]) -> [Item] {
        var out: [Item] = [], hidden: Set<Int> = []; let first = messages.first?.seq.double ?? 0
        for t in turns {
            let p = place(t, messages), id = t.id, working = t.state.str == "working", end = working ? Double.infinity : p.at, from = t.afterSeq.double ?? 0
            if p.you == nil, from < first - 1 { continue } // further up than what's loaded
            if let y = p.you { keys[y.seq.int] = "y\(id)" }
            for (i, m) in p.replies.enumerated() { keys[m.seq.int] = "t\(id)-\(i)" }
            for m in p.echo { hidden.insert(m.seq.int) }
            if p.you == nil { out.append(Item(id: "y\(id)", role: "user", text: t.text.str, ts: t.at.date, at: working ? end : from)) }
            for (i, text) in p.left.enumerated() { out.append(Item(id: "t\(id)-\(p.replies.count + i)", role: "assistant", text: text, at: end)) }
            if t.state.str != "done" { out.append(Item(id: "n\(id)", turn: t, sent: p.you != nil, begun: !p.replies.isEmpty, at: end)) }
        }
        let chat = messages.filter { !hidden.contains($0.seq.int) }.map { m in Item(id: keys[m.seq.int] ?? "m\(m.seq.int)", role: m.role.str, text: m.text.str, ts: m.ts.date, seq: m.seq.int, row: m, at: m.seq.double ?? 0) }
        // Equals keep their order, so a turn's own texts follow the message they belong to.
        return (chat + out).enumerated().sorted { $0.element.at == $1.element.at ? $0.offset < $1.offset : $0.element.at < $1.element.at }.map(\.element)
    }
}
