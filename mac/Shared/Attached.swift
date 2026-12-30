// The files that a message names at its end.
import Foundation

enum Attached {
    private static let head = "\n\nAttached files:\n"
    /// A message ends with the paths of its files, because that's what the AIs read. Here they're pictures and names.
    static func apart(_ text: String) -> (text: String, files: [String]) {
        guard let r = text.range(of: head, options: .backwards) else { return (text, []) }
        let rows = text[r.upperBound...].trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n").map { $0.wholeMatch(of: /- (.+?[\\\/]attachments[\\\/][0-9a-f]{8}[\\\/].+?)(?: \(only its text: .+\))?/).map { String($0.1) } }
        return rows.isEmpty || rows.contains(nil) ? (text, []) : (String(text[..<r.lowerBound]), rows.compactMap(\.self))
    }
    static func isPicture(_ p: String) -> Bool { ["png", "jpg", "jpeg", "gif", "webp"].contains((p as NSString).pathExtension.lowercased()) }
}
