// What a chat or a group says when a plan's limit stopped it: who is out, and when it goes on.
import Foundation

enum Pause {
    private static func past(_ n: JSON) -> Bool { n.at.date.map { $0 <= .now } ?? false }
    /// For lists: one short line.
    static func line(_ n: JSON) -> String { n.held.isTrue || !n.auto.isTrue ? "Stopped at the limit" : n.at.date.map { $0 <= .now ? "Continues in a moment" : "Continues \(Words.atTime($0))" } ?? "Continues by itself" }
    static func why(_ n: JSON) -> String {
        let names = n.providers.list.map { Words.name($0.str) }
        if n.busy.isTrue { return "\(Words.list(names)) can’t be reached right now." }
        return names.count == 1 ? "\(names[0])’s limit \(n.offer.isTrue && past(n) ? "was" : "is") used up." : "The limits of \(Words.list(names)) are used up."
    }
    static func next(_ n: JSON) -> String {
        let at = n.at.date.map(Words.atTime)
        if n.offer.isTrue { return at == nil ? "This chat stopped there." : past(n) ? "This chat stopped there, and it has reset since." : "This chat stopped there. The limit resets \(at!)." }
        if n.held.isTrue { return "Trying again didn’t help, so it waits for you." }
        if !n.auto.isTrue { return at == nil ? "" : past(n) ? "It has probably reset by now." : "It resets \(at!)." }
        guard let at else { return "It continues by itself as soon as there’s something left." }
        return "It \(n.step.str == "apply" ? "goes on changing the files" : "continues by itself") \(past(n) ? "in a moment" : at)."
    }
}
