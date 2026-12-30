// What the AIs write, drawn with the system's own text: headings, lists, tables, code, quotes and formulas.
import SwiftUI

nonisolated enum Block: Hashable, Sendable {
    case heading(Int, String), text(String), code(String, String), list([Item]), quote([Block]), table([String], [[String]], [Int]), formula(String), rule
    struct Item: Hashable, Sendable { var mark: String, done: Bool?, blocks: [Block] }
}
nonisolated enum Mark {
    /// Signs that some exports leave behind, and that no font can draw.
    static func neat(_ s: String) -> String { var t = String.UnicodeScalarView(); for u in s.unicodeScalars { switch u.value { case 0xf0b7, 0xf0a7, 0xf02d: t.append("•"); case 0...8, 0xb, 0xc, 0xe...0x1f, 0x7f, 0xfffd...0xffff, 0xe000...0xf8fe: continue; default: t.append(u) } }; return String(t) }

    static func parse(_ s: String) -> [Block] { blocks(neat(s).replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\t", with: "    ").components(separatedBy: "\n")) }
    private static func indent(_ l: String) -> Int { l.prefix { $0 == " " }.count }
    private static func bullet(_ l: String) -> (indent: Int, mark: String, rest: String, width: Int)? {
        guard let m = l.wholeMatch(of: /( *)([-*+]|\d{1,9}[.)])( +(.*)|)/) else { return nil }
        let w = m.1.count + m.2.count + 1; return (m.1.count, String(m.2), m.4.map(String.init) ?? "", w)
    }
    private static func cells(_ l: String) -> [String] {
        var t = l.trimmingCharacters(in: .whitespaces); if t.hasPrefix("|") { t.removeFirst() }; if t.hasSuffix("|"), !t.hasSuffix("\\|") { t.removeLast() }
        var out = [""], code = false, esc = false
        for c in t { if esc { out[out.count - 1].append(c == "|" ? "|" : "\\\(c)"); esc = false } else if c == "\\" { esc = true } else if c == "|", !code { out.append("") } else { if c == "`" { code.toggle() }; out[out.count - 1].append(c) } }
        if esc { out[out.count - 1].append("\\") }
        return out.map { $0.trimmingCharacters(in: .whitespaces) }
    }
    private static func blocks(_ lines: [String]) -> [Block] {
        var out: [Block] = [], para: [String] = [], i = 0
        func flush() { let t = para.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines); if !t.isEmpty { out.append(.text(t)) }; para = [] }
        while i < lines.count {
            let l = lines[i], t = l.trimmingCharacters(in: .whitespaces)
            if t.isEmpty { flush(); i += 1; continue }
            if let f = t.firstMatch(of: /^(`{3,}|~{3,})\s*([\w+#.\-]*)[^`]*$/) {
                flush(); let fence = String(f.1), pad = indent(l); var body: [String] = []; i += 1
                while i < lines.count, !(lines[i].trimmingCharacters(in: .whitespaces).hasPrefix(fence) && lines[i].trimmingCharacters(in: .whitespaces).allSatisfy { $0 == fence.first }) { body.append(String(lines[i].dropFirst(min(pad, indent(lines[i]))))); i += 1 }
                i += 1; out.append(.code(String(f.2), body.joined(separator: "\n"))); continue
            }
            // A formula of its own goes on until it closes, but not over an empty line.
            if let open = ["$$", "\\["].first(where: t.hasPrefix) ?? (t.hasPrefix("\\begin{") ? "\\begin{" : nil) {
                let close = open == "$$" ? "$$" : open == "\\[" ? "\\]" : "\\end{"; var tex = [t], j = i
                func ends() -> Bool { let all = tex.joined(separator: "\n"); return open == "$$" ? all.count > 3 && all.hasSuffix("$$") : open == "\\[" ? all.hasSuffix(close) : all.contains(close) && all.hasSuffix("}") }
                while !ends(), j + 1 < lines.count, !lines[j + 1].trimmingCharacters(in: .whitespaces).isEmpty { j += 1; tex.append(lines[j].trimmingCharacters(in: .whitespaces)) }
                if ends() { flush(); var f = tex.joined(separator: "\n"); if open != "\\begin{" { f = String(f.dropFirst(2).dropLast(2)) }; out.append(.formula(f.trimmingCharacters(in: .whitespacesAndNewlines))); i = j + 1; continue }
            }
            if let h = t.wholeMatch(of: /(#{1,6})\s+(.+?)\s*#*/) { flush(); out.append(.heading(h.1.count, String(h.2))); i += 1; continue }
            if t.wholeMatch(of: /([-*_])( *\1){2,} */) != nil { flush(); out.append(.rule); i += 1; continue }
            if t.hasPrefix(">") {
                flush(); var q: [String] = []
                while i < lines.count, case let x = lines[i].trimmingCharacters(in: .whitespaces), !x.isEmpty { q.append(x.hasPrefix(">") ? String(x.dropFirst(x.hasPrefix("> ") ? 2 : 1)) : x); i += 1 }
                out.append(.quote(blocks(q))); continue
            }
            if t.contains("|"), i + 1 < lines.count, lines[i + 1].contains("-"), lines[i + 1].trimmingCharacters(in: .whitespaces).wholeMatch(of: /\|?( *:?-+:? *\|)* *:?-+:? *\|?/) != nil, cells(lines[i + 1]).count == cells(t).count {
                flush(); let head = cells(t), sides = cells(lines[i + 1]).map { $0.hasSuffix(":") ? $0.hasPrefix(":") ? 1 : 2 : 0 }; var rows: [[String]] = []; i += 2
                while i < lines.count, lines[i].contains("|"), !lines[i].trimmingCharacters(in: .whitespaces).isEmpty { let c = cells(lines[i]); rows.append((0..<head.count).map { $0 < c.count ? c[$0] : "" }); i += 1 }
                out.append(.table(head, rows, sides)); continue
            }
            if let b = bullet(l), para.isEmpty || !b.rest.isEmpty && (b.mark.count == 1 || b.mark.hasPrefix("1")) {
                flush(); var items: [Block.Item] = []; let base = b.indent, dot = b.mark.count > 1
                while i < lines.count, let n = bullet(lines[i]), n.indent <= base + 1, (n.mark.count > 1) == dot {
                    var body = [n.rest], done: Bool?; i += 1
                    if let c = n.rest.firstMatch(of: /^\[([ xX])\]\s/) { done = c.1 != " "; body[0] = String(n.rest.dropFirst(4)) }
                    while i < lines.count {
                        let x = lines[i]
                        if x.trimmingCharacters(in: .whitespaces).isEmpty { // an empty line stays in the item if something of it follows
                            guard let k = lines[(i + 1)...].firstIndex(where: { !$0.trimmingCharacters(in: .whitespaces).isEmpty }), indent(lines[k]) >= base + 2 else { break }
                            body.append(""); i += 1; continue
                        }
                        if indent(x) >= n.width || indent(x) >= base + 2 { body.append(String(x.dropFirst(min(n.width, indent(x))))); i += 1 } else if bullet(x) == nil, body.last?.isEmpty == false, x.first != "#", !x.hasPrefix("```"), !x.hasPrefix("|"), !x.hasPrefix(">") { body.append(x); i += 1 } else { break }
                    }
                    items.append(.init(mark: dot ? n.mark : "•", done: done, blocks: blocks(body)))
                    // Items may stand apart with an empty line between them.
                    if i < lines.count, lines[i].trimmingCharacters(in: .whitespaces).isEmpty, let k = lines[i...].firstIndex(where: { !$0.trimmingCharacters(in: .whitespaces).isEmpty }), let nx = bullet(lines[k]), nx.indent <= base + 1, (nx.mark.count > 1) == dot, k - i < 3 { i = k }
                }
                out.append(.list(items)); continue
            }
            para.append(l); i += 1
        }
        flush(); return out
    }

    // ---- Formulas in a line ----
    static let inline = /\$\$((?:(?!\n\s*\n)[\s\S])+?)\$\$|\\\[((?:(?!\n\s*\n)[\s\S])+?)\\\]|\\\(((?:(?!\n\s*\n)[\s\S])+?)\\\)|\$(?![\s$])((?:\\[^\n`]|[^\\$\n`])*?[^\s\\$`])\$(?![\w$])|\$([^$\n`]*\\[A-Za-z]{2,}[^$\n`]*)\$/
    /// One that goes on past the end, where a long text was cut.
    static let open = /(?:\$\$|\\\[|\\\()((?:(?!\n\s*\n)[\s\S])+)$/
    static let signs: [String: String] = ["alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "epsilon": "ε", "varepsilon": "ε", "zeta": "ζ", "eta": "η", "theta": "θ", "kappa": "κ", "lambda": "λ", "mu": "μ", "nu": "ν", "xi": "ξ", "pi": "π", "rho": "ρ", "sigma": "σ", "tau": "τ", "phi": "φ", "varphi": "φ", "chi": "χ", "psi": "ψ", "omega": "ω", "Gamma": "Γ", "Delta": "Δ", "Theta": "Θ", "Lambda": "Λ", "Pi": "Π", "Sigma": "Σ", "Phi": "Φ", "Psi": "Ψ", "Omega": "Ω", "times": "×", "cdot": "·", "div": "÷", "pm": "±", "approx": "≈", "neq": "≠", "ne": "≠", "leq": "≤", "le": "≤", "geq": "≥", "ge": "≥", "to": "→", "rightarrow": "→", "Rightarrow": "⇒", "infty": "∞", "partial": "∂", "nabla": "∇", "int": "∫", "sum": "∑", "prod": "∏", "sqrt": "√", "degree": "°", "circ": "°", "angle": "∠", "quad": " ", "qquad": " ", "ldots": "…", "dots": "…", "cdots": "…"]
    /// A formula written out in letters, for one line of a list and until the drawn one is ready.
    static func written(_ tex: String) -> String {
        var s = tex.replacing(/\\([A-Za-z]+)/) { signs[String($0.1)] ?? String($0.0) }.replacing(/\\(?:begin|end)\{[^}]*\}(?:\{[^}]*\})?/, with: " ").replacing(/\\[,;:! ]|&|~/, with: " ").replacingOccurrences(of: "\\\\", with: ", ")
        for _ in 0..<6 { let was = s; s = s.replacing(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/) { "\($0.1)/\($0.2)" }.replacing(/\\(?:text|mathrm|mathbf|mathit|operatorname|boxed|textbf|vec|hat|bar|dot|ddot|overline|tilde)\s*\{([^{}]*)\}/) { String($0.1) }.replacing(/[_^]\{([^{}]*)\}/) { String($0.1) }; if s == was { break } }
        return s.replacing(/\\([A-Za-z]+)/) { ["sin", "cos", "tan", "log", "ln", "exp", "lim", "max", "min", "det"].contains(String($0.1)) ? String($0.1) : "" }.replacing(/[{}\\_^]/, with: "")
    }
    static func tex(_ m: Regex<(Substring, Substring?, Substring?, Substring?, Substring?, Substring?)>.Match) -> String { String(m.1 ?? m.2 ?? m.3 ?? m.4 ?? m.5 ?? "") }
    /// One line of plain words, for lists.
    static func plain(_ s: String?) -> String { neat(String((s ?? "").prefix(2000))).replacing(/```[\s\S]*?(```|$)/, with: " ").replacing(inline) { written(tex($0)) }.replacing(open) { written(String($0.1)) }.replacing(/[#*`>_]/, with: "").replacing(/\s+/, with: " ").trimmingCharacters(in: .whitespaces) }
}

/// How big the words in chats are. ⌘+ and ⌘− change it, as in Messages.
@Observable final class TextSize {
    static let shared = TextSize()
    static let steps: [CGFloat] = [0.85, 0.92, 1, 1.1, 1.22, 1.35, 1.5]
    @ObservationIgnored private let test = Drive.on || Snapshot.folder != nil
    private(set) var at = 2
    var scale: CGFloat { TextSize.steps[at] }
    var most: Bool { at == TextSize.steps.count - 1 }
    private init() { if !test, let n = UserDefaults.standard.object(forKey: "textSize") as? Int, TextSize.steps.indices.contains(n) { at = n } }
    func set(_ n: Int) { at = min(max(n, 0), TextSize.steps.count - 1); if !test { UserDefaults.standard.set(at, forKey: "textSize") } }
}

struct Markdown: View {
    let text: String; var size: CGFloat = 14
    private final class Kept { let b: [Block]; init(_ b: [Block]) { self.b = b } }
    private static let cache: NSCache<NSString, Kept> = { let c = NSCache<NSString, Kept>(); c.countLimit = 600; return c }()
    static func parsed(_ s: String) -> [Block] { if let k = cache.object(forKey: s as NSString) { return k.b }; let b = Mark.parse(s); cache.setObject(Kept(b), forKey: s as NSString); return b }
    var body: some View { Blocks(blocks: Markdown.parsed(text), size: size * TextSize.shared.scale).textSelection(.enabled) }
}
private struct Blocks: View {
    let blocks: [Block], size: CGFloat
    var body: some View {
        VStack(alignment: .leading, spacing: size * 0.62) { ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in
            switch b {
            case .heading(let n, let t): Inline(t, size: size + CGFloat([5, 3, 1.5, 0, 0, 0][n - 1])).fontWeight(.semibold).padding(.top, 3)
            case .text(let t): Inline(t, size: size)
            case .code(let lang, let t): Code(lang: lang, text: t, size: size)
            case .quote(let q): Blocks(blocks: q, size: size).foregroundStyle(Look.ink2).padding(.leading, 12).overlay(alignment: .leading) { Capsule().fill(Look.fill2).frame(width: 3) }
            case .rule: Divider()
            case .formula(let f): FormulaView(tex: f, size: size)
            case .table(let h, let r, let a): Table(head: h, rows: r, sides: a, size: size)
            case .list(let items): VStack(alignment: .leading, spacing: size * 0.32) { ForEach(Array(items.enumerated()), id: \.offset) { _, i in
                HStack(alignment: .firstTextBaseline, spacing: 7) { Group { if let d = i.done { Image(systemName: d ? "checkmark.circle.fill" : "circle").font(.system(size: size - 1)).accessibilityLabel(d ? "Done" : "Open") } else { Text(i.mark).font(.system(size: size)).monospacedDigit() } }.foregroundStyle(Look.ink2).frame(minWidth: 13, alignment: .trailing); Blocks(blocks: i.blocks, size: size) }
            } }
            }
        } }
    }
}
/// One paragraph: bold, italic, code, links and formulas in the line.
struct Inline: View {
    let text: String, size: CGFloat
    init(_ t: String, size: CGFloat) { text = t; self.size = size }
    var body: some View {
        let f = Formulas.shared; let _ = f.drawn
        Inline.make(text, size).font(.system(size: size)).lineSpacing(size * 0.22).fixedSize(horizontal: false, vertical: true)
    }
    static func make(_ s: String, _ size: CGFloat) -> Text {
        var found: [String] = []
        // What's in code stays code.
        let parts = s.split(separator: /(`+)[^`][\s\S]*?\1/, omittingEmptySubsequences: false), codes = s.matches(of: /(`+)[^`][\s\S]*?\1/).map { String($0.0) }
        var t = ""
        for (i, p) in parts.enumerated() { t += p.replacing(Mark.inline) { m in found.append(Mark.tex(m)); return "\u{E000}\(found.count - 1)\u{E001}" }; if i < codes.count { t += codes[i] } }
        t = t.replacing(/!\[([^\]]*)\]\((https:[^)\s]+)[^)]*\)/) { "[\($0.1.isEmpty ? "Image" : "Image: \($0.1)")](\($0.2))" }.replacing(/<br\s*\/?>/, with: "\n")
        var a = (try? AttributedString(markdown: t, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible))) ?? AttributedString(t)
        for r in a.runs { if r.inlinePresentationIntent?.contains(.code) == true { a[r.range].font = .system(size: size * 0.92, design: .monospaced); a[r.range].backgroundColor = Look.fill }; if r.link != nil { a[r.range].foregroundColor = Look.blueText; a[r.range].underlineStyle = .single } }
        guard !found.isEmpty else { return Text(a) }
        var out = Text(verbatim: ""), rest = a[a.startIndex...]
        while let x = rest.characters.firstIndex(of: "\u{E000}"), let y = rest[x...].characters.firstIndex(of: "\u{E001}") {
            out = out + Text(AttributedString(rest[rest.startIndex..<x]))
            if let n = Int(String(rest[rest.characters.index(after: x)..<y].characters)), found.indices.contains(n) { out = out + Formulas.shared.inline(found[n], size) }
            rest = rest[rest.characters.index(after: y)...]
        }
        return out + Text(AttributedString(rest))
    }
}
private struct Code: View {
    let lang: String, text: String, size: CGFloat
    @State private var copied = false
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 14) { Text(lang).font(.system(size: 11, weight: .medium)).quiet(); Spacer(minLength: 20)
                Button { Save.text(CodeName.name(lang, text), text.hasSuffix("\n") ? text : text + "\n") } label: { Label("Save", systemImage: "square.and.arrow.down").font(.system(size: 11, weight: .medium)) }.buttonStyle(.plain).foregroundStyle(Look.ink2).help("Save as “\(CodeName.name(lang, text))”").accessibilityLabel("Save code as a file")
                Button { Store.shared.copy(text); copied = true; Task { try? await Task.sleep(for: .seconds(1.6)); copied = false } } label: { Label(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc").font(.system(size: 11, weight: .medium)) }.buttonStyle(.plain).foregroundStyle(Look.ink2).accessibilityLabel("Copy code") }
                .padding(.horizontal, 12).padding(.top, 8)
            ScrollView(.horizontal, showsIndicators: false) { Text(text).font(.system(size: size * 0.9, design: .monospaced)).lineSpacing(2).fixedSize().padding(.horizontal, 12).padding(.vertical, 9) }
        }.background(Look.fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous)).overlay { RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Look.line, lineWidth: 0.5) }
    }
}
private struct Table: View {
    let head: [String], rows: [[String]], sides: [Int], size: CGFloat
    @State private var over = false
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            ScrollView(.horizontal, showsIndicators: false) { Grid(alignment: .topLeading, horizontalSpacing: 0, verticalSpacing: 0) {
                row(head).fontWeight(.semibold)
                ForEach(Array(rows.enumerated()), id: \.offset) { _, r in Divider(); row(r) }
            }.padding(.vertical, 2).padding(.horizontal, 4).overlay { RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Look.line, lineWidth: 0.75) } }
            // Its place is always kept, so nothing moves when the pointer comes.
            HStack(spacing: 14) {
                Button { Save.copy(head, rows) } label: { Label("Copy table", systemImage: "doc.on.doc") }.help("Copies it for Numbers, Excel or a document")
                Button { Save.csv(head, rows) } label: { Label("Save as CSV", systemImage: "square.and.arrow.down") }.help("Saves it as a file that Numbers and Excel open")
            }.font(.system(size: 11, weight: .medium)).buttonStyle(.plain).foregroundStyle(Look.ink2).padding(.leading, 6).opacity(over ? 1 : 0.55)
        }.contentShape(Rectangle()).onHover { h in withAnimation(.easeOut(duration: 0.15)) { over = h } }
    }
    private func row(_ r: [String]) -> some View { GridRow { ForEach(Array(r.enumerated()), id: \.offset) { i, c in Inline.make(c, size - 1).font(.system(size: size - 1)).fixedSize(horizontal: c.count < 46, vertical: true).frame(maxWidth: 340, alignment: .leading).padding(.horizontal, 10).padding(.vertical, 7).gridColumnAlignment(sides[i] == 2 ? .trailing : sides[i] == 1 ? .center : .leading) } } }
}
