// Answers that leave the app: tables for Numbers and Excel, code as a file, and whole chats on paper or as a PDF.
import AppKit
import SwiftUI
import UniformTypeIdentifiers

enum Save {
    /// Asks where to, writes it, and says so.
    static func file(_ name: String, _ data: Data) {
        let p = NSSavePanel(), type = UTType(filenameExtension: (name as NSString).pathExtension) ?? .plainText
        p.nameFieldStringValue = name; p.allowedContentTypes = type == .plainText ? [.plainText] : [type, .plainText]; p.allowsOtherFileTypes = true; p.isExtensionHidden = false
        p.begin { r in guard r == .OK, let u = p.url else { return }; Save.write(data, u) }
    }
    static func text(_ name: String, _ text: String) { file(name, Data(text.utf8)) }
    static func write(_ data: Data, _ to: URL) {
        do { try data.write(to: to, options: .atomic); Store.shared.toast("Saved as “\(to.lastPathComponent)”.", action: "Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([to]) } } catch { Store.shared.toast(error.localizedDescription) }
    }
    /// A name that every disk takes.
    static func name(_ title: String, _ end: String) -> String { let t = String(title.replacing(/[\/\\:*?"<>|\n\r]+/, with: " ").replacing(/\s+/, with: " ").trimmingCharacters(in: .whitespaces).prefix(80)); return (t.isEmpty ? "Answer" : t) + "." + end }
}

// ---- Code ----
nonisolated enum CodeName {
    private static let ends: [String: String] = ["python": "py", "py": "py", "python3": "py", "javascript": "js", "js": "js", "jsx": "jsx", "typescript": "ts", "ts": "ts", "tsx": "tsx", "swift": "swift", "matlab": "m", "octave": "m", "c": "c", "cpp": "cpp", "c++": "cpp", "csharp": "cs", "cs": "cs", "c#": "cs", "java": "java", "kotlin": "kt", "rust": "rs", "go": "go", "ruby": "rb", "php": "php", "bash": "sh", "sh": "sh", "zsh": "sh", "shell": "sh", "console": "txt", "json": "json", "yaml": "yaml", "yml": "yaml", "toml": "toml", "html": "html", "css": "css", "scss": "scss", "sql": "sql", "r": "r", "latex": "tex", "tex": "tex", "bibtex": "bib", "markdown": "md", "md": "md", "xml": "xml", "svg": "svg", "csv": "csv", "tsv": "tsv", "arduino": "ino", "ino": "ino", "vhdl": "vhd", "verilog": "v", "julia": "jl", "lua": "lua", "perl": "pl", "dart": "dart", "scala": "scala", "makefile": "mk", "cmake": "cmake", "dockerfile": "txt", "ini": "ini", "diff": "diff", "gcode": "gcode", "openscad": "scad", "scad": "scad"]
    /// The name for a piece of code. Many begin with a line that says which file it is.
    static func name(_ lang: String, _ code: String) -> String {
        let first = String(code.prefix(200).split(separator: "\n", omittingEmptySubsequences: true).first ?? "")
        if let m = first.firstMatch(of: /^\s*(?:#|\/\/|%|--|\/\*|<!--|;)\s*(?:[Ff]ile(?:name)?:?\s*)?((?:[\w\-.]+\/)*([\w\-]+(?:\.[\w\-]+)*\.[A-Za-z]\w{0,5}))\s*(?:\*\/|-->)?\s*$/) { return String(m.2) }
        return "code." + (ends[lang.lowercased()] ?? "txt")
    }
}

// ---- Tables ----
nonisolated enum Cells {
    /// A cell without the signs that only format it.
    static func bare(_ s: String) -> String {
        let t = s.replacing(/<br\s*\/?>/, with: "\n").replacing(Mark.inline) { Mark.written(Mark.tex($0)) }.replacing(/!?\[([^\]]*)\]\([^)\s]+[^)]*\)/) { String($0.1) }.replacing(/(\*\*|__|~~)(\S(?:.*?\S)?)\1/) { String($0.2) }.replacing(/(^|[\s(])[*_](\S(?:.*?\S)?)[*_](?=$|[\s).,;:])/) { "\($0.1)\($0.2)" }.replacing(/`([^`]*)`/) { String($0.1) }
        return t.replacing(/\\([|*_`\[\]])/) { String($0.1) }.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    static func csv(_ head: [String], _ rows: [[String]]) -> String {
        ([head] + rows).map { r in r.map { c -> String in let t = bare(c); return t.contains(where: { ",\"\n\r;".contains($0) }) ? "\"" + t.replacingOccurrences(of: "\"", with: "\"\"") + "\"" : t }.joined(separator: ",") }.joined(separator: "\r\n") + "\r\n"
    }
    static func tabs(_ head: [String], _ rows: [[String]]) -> String { ([head] + rows).map { r in r.map { bare($0).replacing(/[\t\r\n]+/, with: " ") }.joined(separator: "\t") }.joined(separator: "\n") }
    static func html(_ head: [String], _ rows: [[String]]) -> String {
        func safe(_ s: String) -> String { bare(s).replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\n", with: "<br>") }
        func row(_ r: [String], _ tag: String) -> String { "<tr>" + r.map { "<\(tag)>\(safe($0))</\(tag)>" }.joined() + "</tr>" }
        return "<meta charset=\"utf-8\"><table>" + row(head, "th") + rows.map { row($0, "td") }.joined() + "</table>"
    }
}
extension Save {
    /// Pasted into Numbers, Excel or Google Sheets, every cell lands in a cell of its own.
    static func copy(_ head: [String], _ rows: [[String]]) {
        let b = NSPasteboard.general, tabs = Cells.tabs(head, rows); b.clearContents(); b.setString(Cells.html(head, rows), forType: .html); b.setString(tabs, forType: .tabularText); b.setString(tabs, forType: .string)
        Store.shared.toast("Table copied. Paste it into Numbers, Excel or a document.")
    }
    /// The three bytes at the start tell Excel that it's UTF-8. Without them it garbles “µ” and “°”.
    static func csv(_ head: [String], _ rows: [[String]]) { file(name(Cells.bare(head.first ?? "").isEmpty ? "Table" : "Table \(Cells.bare(head.first ?? ""))", "csv"), Data([0xef, 0xbb, 0xbf]) + Data(Cells.csv(head, rows).utf8)) }
}

// ---- On paper ----
/// Turns Markdown into black text on white pages, with real letters that can be searched and copied.
enum Printed {
    private static let size: CGFloat = 11
    private static func font(_ size: CGFloat, bold: Bool = false, italic: Bool = false, code: Bool = false) -> NSFont {
        let f = code ? NSFont.monospacedSystemFont(ofSize: size * 0.9, weight: bold ? .semibold : .regular) : NSFont.systemFont(ofSize: size, weight: bold ? .semibold : .regular)
        return italic ? NSFontManager.shared.convert(f, toHaveTrait: .italicFontMask) : f
    }
    private static func style(before: CGFloat = 0, after: CGFloat = 6, indent: CGFloat = 0, first: CGFloat? = nil) -> NSMutableParagraphStyle {
        let p = NSMutableParagraphStyle(); p.lineSpacing = 2; p.paragraphSpacingBefore = before; p.paragraphSpacing = after; p.headIndent = indent; p.firstLineHeadIndent = first ?? indent; return p
    }
    /// The picture of a formula, once it's drawn. Until then, and if it can't be drawn, its letters.
    private static func formula(_ tex: String, _ block: Bool, _ size: CGFloat) -> NSAttributedString {
        guard let s = Formulas.shared.shape(tex, block) else { return NSAttributedString(string: Mark.written(tex), attributes: [.font: font(size, italic: true), .foregroundColor: NSColor.black]) }
        let k = size / 16, a = NSTextAttachment(), i = s.image.copy() as! NSImage; i.isTemplate = false; a.image = i
        a.bounds = CGRect(x: 0, y: -s.below * k, width: s.image.size.width * k, height: s.image.size.height * k); return NSAttributedString(attachment: a)
    }
    /// One paragraph: bold, italic, code, links and formulas in the line.
    private static func inline(_ s: String, _ size: CGFloat, bold: Bool = false) -> NSMutableAttributedString {
        var found: [String] = []
        let t = s.replacing(Mark.inline) { m in found.append(Mark.tex(m)); return "\u{E000}\(found.count - 1)\u{E001}" }.replacing(/<br\s*\/?>/, with: "\n")
        let a = (try? AttributedString(markdown: t, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible))) ?? AttributedString(t)
        let out = NSMutableAttributedString()
        for r in a.runs {
            let how = r.inlinePresentationIntent ?? [], words = String(a[r.range].characters)
            var look: [NSAttributedString.Key: Any] = [.font: font(size, bold: bold || how.contains(.stronglyEmphasized), italic: how.contains(.emphasized), code: how.contains(.code)), .foregroundColor: NSColor.black]
            if let l = r.link { look[.link] = l; look[.foregroundColor] = NSColor(srgbRed: 0, green: 0.38, blue: 0.8, alpha: 1); look[.underlineStyle] = NSUnderlineStyle.single.rawValue }
            if how.contains(.strikethrough) { look[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
            out.append(NSAttributedString(string: words, attributes: look))
        }
        while let m = out.string.firstMatch(of: /\x{E000}(\d+)\x{E001}/) { out.replaceCharacters(in: NSRange(m.range, in: out.string), with: Int(m.1).flatMap { found.indices.contains($0) ? formula(found[$0], false, size) : nil } ?? NSAttributedString(string: "")) }
        return out
    }
    private static func add(_ out: NSMutableAttributedString, _ t: NSMutableAttributedString, _ p: NSParagraphStyle) { t.append(NSAttributedString(string: "\n", attributes: [.font: font(size)])); t.addAttribute(.paragraphStyle, value: p, range: NSRange(location: 0, length: t.length)); out.append(t) }
    private static func table(_ out: NSMutableAttributedString, _ head: [String], _ rows: [[String]], _ sides: [Int]) {
        let t = NSTextTable(); t.numberOfColumns = max(1, head.count); t.collapsesBorders = true; t.setContentWidth(100, type: .percentageValueType)
        for (y, r) in ([head] + rows).enumerated() { for (x, c) in r.enumerated() {
            let b = NSTextTableBlock(table: t, startingRow: y, rowSpan: 1, startingColumn: x, columnSpan: 1), p = style(after: 0)
            b.setWidth(0.5, type: .absoluteValueType, for: .border); b.setBorderColor(NSColor(white: 0.75, alpha: 1)); b.setWidth(5, type: .absoluteValueType, for: .padding); if y == 0 { b.backgroundColor = NSColor(white: 0.95, alpha: 1) }
            p.textBlocks = [b]; p.alignment = sides.indices.contains(x) ? (sides[x] == 2 ? .right : sides[x] == 1 ? .center : .left) : .left
            add(out, inline(c, size - 1, bold: y == 0), p)
        } }
        add(out, NSMutableAttributedString(string: ""), style(after: 2))
    }
    private static func put(_ blocks: [Block], _ out: NSMutableAttributedString, _ indent: CGFloat) {
        for b in blocks {
            switch b {
            case .heading(let n, let t): add(out, inline(t, size + [6, 4, 2, 1, 0, 0][min(max(n, 1), 6) - 1], bold: true), style(before: 8, after: 4, indent: indent))
            case .text(let t): add(out, inline(t, size), style(indent: indent))
            case .code(_, let t):
                let box = NSTextBlock(), p = style(after: 0); box.backgroundColor = NSColor(white: 0.955, alpha: 1); box.setWidth(7, type: .absoluteValueType, for: .padding); if indent > 0 { box.setWidth(indent, type: .absoluteValueType, for: .margin, edge: .minX) }
                p.textBlocks = [box]; p.lineBreakMode = .byCharWrapping; add(out, NSMutableAttributedString(string: t, attributes: [.font: font(size - 1, code: true), .foregroundColor: NSColor.black]), p); add(out, NSMutableAttributedString(string: ""), style(after: 0))
            case .quote(let q):
                let from = out.length; put(q, out, indent + 14); out.addAttribute(.foregroundColor, value: NSColor(white: 0.35, alpha: 1), range: NSRange(location: from, length: out.length - from))
            case .rule: add(out, NSMutableAttributedString(string: "―――", attributes: [.font: font(size), .foregroundColor: NSColor(white: 0.7, alpha: 1)]), style(indent: indent))
            case .formula(let f): add(out, NSMutableAttributedString(attributedString: formula(f, true, size)), style(before: 2, indent: indent + 14))
            case .table(let h, let r, let s): table(out, h, r, s)
            case .list(let items):
                for i in items {
                    let mark = i.done.map { $0 ? "☑" : "☐" } ?? i.mark, wide = indent + 20
                    var rest = i.blocks, line = NSMutableAttributedString(); if case .text(let t)? = rest.first { line = inline(t, size); rest.removeFirst() }
                    let p = style(after: 3, indent: wide, first: indent + 4); p.tabStops = [NSTextTab(textAlignment: .left, location: wide)]
                    line.insert(NSAttributedString(string: mark + "\t", attributes: [.font: font(size), .foregroundColor: NSColor.black]), at: 0); add(out, line, p); put(rest, out, wide)
                }
            }
        }
    }
    static func text(_ md: String) -> NSAttributedString { let out = NSMutableAttributedString(); put(Mark.parse(md), out, 0); return out }

    /// Formulas are drawn one after the other the first time. Six seconds is enough for hundreds.
    private static func ready(_ md: String) async -> NSAttributedString {
        var t = text(md); let has = md.contains(Mark.inline) || md.contains("$$") || md.contains("\\[") || md.contains("\\begin{"); guard has else { return t }
        let end = Date.now.addingTimeInterval(6); while Formulas.shared.waiting, end > .now { try? await Task.sleep(for: .milliseconds(120)) }
        t = text(md); return t
    }
    private static func job(_ t: NSAttributedString, _ title: String, _ info: NSPrintInfo) -> NSPrintOperation {
        info.topMargin = 54; info.bottomMargin = 54; info.leftMargin = 54; info.rightMargin = 54; info.isHorizontallyCentered = false; info.isVerticallyCentered = false; info.horizontalPagination = .fit; info.verticalPagination = .automatic
        let wide = info.paperSize.width - 108, v = NSTextView(frame: NSRect(x: 0, y: 0, width: wide, height: 100))
        v.appearance = NSAppearance(named: .aqua); v.textContainerInset = .zero; v.textContainer?.lineFragmentPadding = 0; v.isVerticallyResizable = true; v.isHorizontallyResizable = false; v.textStorage?.setAttributedString(t)
        if let l = v.layoutManager, let c = v.textContainer { l.ensureLayout(for: c); v.setFrameSize(NSSize(width: wide, height: ceil(l.usedRect(for: c).height) + 4)) }
        let o = NSPrintOperation(view: v, printInfo: info); o.jobTitle = title; return o
    }
    /// Writes the PDF. false: it didn't work.
    static func pdf(_ md: String, _ title: String, to: URL) async -> Bool {
        let info = NSPrintInfo(dictionary: [.jobSavingURL: to]); info.paperSize = NSPrintInfo.shared.paperSize; info.jobDisposition = .save
        let o = job(await ready(md), title, info); o.showsPrintPanel = false; o.showsProgressPanel = false; return o.run() && FileManager.default.fileExists(atPath: to.path)
    }
    static func save(_ md: String, _ title: String) {
        let p = NSSavePanel(); p.nameFieldStringValue = Save.name(title, "pdf"); p.allowedContentTypes = [.pdf]; p.isExtensionHidden = false
        p.begin { r in guard r == .OK, let u = p.url else { return }; Task { if await pdf(md, title, to: u) { Store.shared.toast("Saved as “\(u.lastPathComponent)”.", action: "Open") { NSWorkspace.shared.open(u) } } else { Store.shared.toast("The PDF couldn’t be written there.") } } }
    }
    static func print(_ md: String, _ title: String) { Task { let o = job(await ready(md), title, NSPrintInfo.shared.copy() as! NSPrintInfo); if let w = NSApp.keyWindow ?? NSApp.mainWindow { o.runModal(for: w, delegate: nil, didRun: nil, contextInfo: nil) } else { o.run() } } }
}
