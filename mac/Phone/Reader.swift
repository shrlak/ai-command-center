// What the AIs write, for a small screen: headings, lists, quotes, code and tables, with the text size you chose for your iPhone.
import SwiftUI
import UIKit

nonisolated enum Piece: Hashable, Sendable {
    case text(String), heading(Int, String), item(Int, String, String), quote(String), code(String), table([[String]]), rule

    /// Reads the text line by line. What it doesn't know stays as it was written.
    static func read(_ source: String) -> [Piece] {
        let lines = source.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\t", with: "    ").components(separatedBy: "\n")
        var out: [Piece] = [], words: [String] = [], quoted: [String] = [], i = 0
        func flush() {
            let t = words.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines), q = quoted.joined(separator: "\n")
            if !t.isEmpty { out.append(.text(t)) }
            if !q.isEmpty { out.append(.quote(q)) }
            words = []; quoted = []
        }
        while i < lines.count {
            let line = lines[i], t = line.trimmingCharacters(in: .whitespaces)
            // Most lines are plain words. Only one that begins with a sign is looked at closely.
            let sign = t.first.map { "#-*+_>|`~".contains($0) || $0.isNumber } ?? false
            i += 1
            if t.hasPrefix("```") || t.hasPrefix("~~~") {
                flush()
                let fence = String(t.prefix(3)), pad = line.prefix { $0 == " " }.count
                var body: [String] = []
                while i < lines.count, !lines[i].trimmingCharacters(in: .whitespaces).hasPrefix(fence) { body.append(String(lines[i].dropFirst(min(pad, lines[i].prefix { $0 == " " }.count)))); i += 1 }
                i += 1
                out.append(.code(body.joined(separator: "\n")))
            } else if t.isEmpty { flush() } else if sign, let h = t.wholeMatch(of: /(#{1,6})\s+(.+?)\s*#*/) {
                flush(); out.append(.heading(h.1.count, String(h.2)))
            } else if sign, t.wholeMatch(of: /(-\s*){3,}|(\*\s*){3,}|(_\s*){3,}/) != nil {
                flush(); out.append(.rule)
            } else if t.hasPrefix(">") {
                if !words.isEmpty { flush() }
                quoted.append(t.dropFirst().trimmingCharacters(in: .whitespaces))
            } else if t.hasPrefix("|"), i < lines.count, lines[i].trimmingCharacters(in: .whitespaces).wholeMatch(of: /[|:\-\s]*-[|:\-\s]*/) != nil {
                flush()
                var rows = [cells(t)]
                i += 1
                while i < lines.count, lines[i].trimmingCharacters(in: .whitespaces).hasPrefix("|") { rows.append(cells(lines[i])); i += 1 }
                let wide = rows[0].count
                out.append(.table(rows.map { r in (0..<wide).map { $0 < r.count ? r[$0] : "" } }))
            } else if sign, let m = line.wholeMatch(of: /( *)([-*+]|\d{1,4}[.)])\s+(.*)/) {
                flush()
                let mark = String(m.2)
                out.append(.item(min(4, m.1.count / 2), mark.count > 1 ? mark : "•", box(String(m.3))))
            } else if words.isEmpty, line.hasPrefix("  "), case .item(let deep, let mark, let said)? = out.last, !lines[i - 2].trimmingCharacters(in: .whitespaces).isEmpty {
                // The next line of the same item
                out[out.count - 1] = .item(deep, mark, said + "\n" + t)
            } else {
                if !quoted.isEmpty { flush() }
                words.append(line)
            }
        }
        flush()
        return out
    }
    private static func box(_ s: String) -> String { s.hasPrefix("[ ] ") ? "☐ " + s.dropFirst(4) : s.lowercased().hasPrefix("[x] ") ? "☑ " + s.dropFirst(4) : s }
    private static func cells(_ line: String) -> [String] {
        var t = line.trimmingCharacters(in: .whitespaces)
        if t.hasPrefix("|") { t.removeFirst() }
        if t.hasSuffix("|") { t.removeLast() }
        return t.replacingOccurrences(of: "\\|", with: "\u{1}").components(separatedBy: "|").map { $0.replacingOccurrences(of: "\u{1}", with: "|").trimmingCharacters(in: .whitespaces) }
    }
    /// For lists and VoiceOver: only the words, on one line.
    static func plain(_ s: String) -> String {
        s.replacing(/```[\s\S]*?(```|$)/, with: " ").replacing(Tex.inline) { Tex.written(Tex.body($0)) }.replacing(Tex.open) { Tex.written(String($0.1)) }.replacing(/!?\[([^\]]*)\]\([^)]*\)/) { String($0.1) }.replacing(/[*_`#>|]+/, with: "").replacing(/\s+/, with: " ").trimmingCharacters(in: .whitespaces)
    }
}

struct Reader: View {
    let text: String
    private final class Kept { let pieces: [Piece]; init(_ p: [Piece]) { pieces = p } }
    private static let cache: NSCache<NSString, Kept> = { let c = NSCache<NSString, Kept>(); c.countLimit = 300; return c }()
    private static func pieces(_ s: String) -> [Piece] {
        if let k = cache.object(forKey: s as NSString) { return k.pieces }
        // Formulas come in letters, and signs in them mean nothing else.
        let p = Piece.read(Tex.out(s) { $0.replacing(/[\\`*_\[\]<>#~|]/) { "\\\($0.0)" } })
        cache.setObject(Kept(p), forKey: s as NSString)
        return p
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            ForEach(Array(Reader.pieces(text).enumerated()), id: \.offset) { _, p in PieceView(piece: p) }
        }
    }
}
private struct PieceView: View {
    let piece: Piece
    var body: some View {
        switch piece {
        case .text(let t): Paragraph(t)
        case .heading(let n, let t): Paragraph(t).font(n < 2 ? .title3 : .headline).fontWeight(.semibold).padding(.top, 4).accessibilityAddTraits(.isHeader)
        case .item(let deep, let sign, let t):
            HStack(alignment: .firstTextBaseline, spacing: 8) { Text(sign).monospacedDigit().foregroundStyle(.secondary); Paragraph(t) }.padding(.leading, CGFloat(deep) * 16).accessibilityElement(children: .combine)
        case .quote(let t): Paragraph(t).foregroundStyle(.secondary).padding(.leading, 12).overlay(alignment: .leading) { Capsule().fill(Color(uiColor: .separator)).frame(width: 3) }
        case .code(let t): Code(text: t)
        case .table(let rows): TableView(rows: rows)
        case .rule: Divider()
        }
    }
}
/// A paragraph with bold, italic, code and links in it.
private struct Paragraph: View {
    let text: AttributedString
    init(_ s: String) {
        let how = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible)
        var a = (try? AttributedString(markdown: s, options: how)) ?? AttributedString(s)
        for r in a.runs where r.link != nil { a[r.range].underlineStyle = Text.LineStyle.single }
        text = a
    }
    var body: some View { Text(text).fixedSize(horizontal: false, vertical: true) }
}
private struct Code: View {
    let text: String
    @State private var copied = false
    var body: some View {
        VStack(alignment: .trailing, spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) { Text(text).font(.system(.footnote, design: .monospaced)).fixedSize().padding(.horizontal, 12).padding(.top, 10) }.frame(maxWidth: .infinity, alignment: .leading)
            Button { UIPasteboard.general.string = text; copied = true } label: { Label(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc").font(.caption).padding(.horizontal, 12).frame(minHeight: 36).contentShape(Rectangle()) }.buttonStyle(.plain).foregroundStyle(.secondary)
        }
        .background(Look.fill, in: RoundedRectangle(cornerRadius: 12))
        .task(id: copied) { if copied { try? await Task.sleep(for: .seconds(1.6)); copied = false } }
    }
}
private struct TableView: View {
    let rows: [[String]]
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            Grid(alignment: .topLeading, horizontalSpacing: 16, verticalSpacing: 7) {
                ForEach(Array(rows.enumerated()), id: \.offset) { n, row in
                    GridRow { ForEach(Array(row.enumerated()), id: \.offset) { _, cell in Paragraph(cell).fontWeight(n == 0 ? .semibold : .regular).frame(maxWidth: 220, alignment: .leading) } }
                    if n < rows.count - 1 { Divider() }
                }
            }
            .font(.subheadline).padding(12)
        }
        .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(Color(uiColor: .separator), lineWidth: 0.5) }
    }
}
