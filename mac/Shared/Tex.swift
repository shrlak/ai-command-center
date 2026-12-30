// Formulas written out in letters: for lists, for the screen reader, for the iPhone, and on the Mac until the drawn one is ready.
import Foundation

nonisolated enum Tex {
    /// In a line or on its own: $…$, $$…$$, \(…\) and \[…\]. Not what only looks like it, such as "$5 and $6".
    static let inline = /\$\$((?:(?!\n\s*\n)[\s\S]){1,1500}?)\$\$|\\\[((?:(?!\n\s*\n)[\s\S]){1,1500}?)\\\]|\\\(((?:(?!\n\s*\n)[\s\S]){1,1500}?)\\\)|\$(?![\s$])((?:\\[^\n`]|[^\\$\n`])*?[^\s\\$`])\$(?![\w$])|\$([^$\n`]*\\[A-Za-z]{2,}[^$\n`]*)\$/
    /// One that goes on past the end, where a long text was cut.
    static let open = /(?:\$\$|\\\[|\\\()((?:(?!\n\s*\n)[\s\S])+)$/
    static func body(_ m: Regex<(Substring, Substring?, Substring?, Substring?, Substring?, Substring?)>.Match) -> String { String(m.1 ?? m.2 ?? m.3 ?? m.4 ?? m.5 ?? "") }

    private static let signs: [String: String] = [
        "alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "epsilon": "ε", "varepsilon": "ε", "zeta": "ζ", "eta": "η", "theta": "θ", "vartheta": "ϑ", "iota": "ι", "kappa": "κ", "lambda": "λ", "mu": "μ", "nu": "ν", "xi": "ξ", "pi": "π", "rho": "ρ", "sigma": "σ", "tau": "τ", "upsilon": "υ", "phi": "φ", "varphi": "φ", "chi": "χ", "psi": "ψ", "omega": "ω",
        "Gamma": "Γ", "Delta": "Δ", "Theta": "Θ", "Lambda": "Λ", "Xi": "Ξ", "Pi": "Π", "Sigma": "Σ", "Phi": "Φ", "Psi": "Ψ", "Omega": "Ω", "hbar": "ħ", "ell": "ℓ", "Re": "Re", "Im": "Im",
        "times": "×", "cdot": "·", "cdotp": "·", "ast": "∗", "div": "÷", "pm": "±", "mp": "∓", "approx": "≈", "sim": "∼", "simeq": "≃", "cong": "≅", "equiv": "≡", "propto": "∝", "neq": "≠", "ne": "≠", "leq": "≤", "le": "≤", "leqslant": "≤", "geq": "≥", "ge": "≥", "geqslant": "≥", "ll": "≪", "gg": "≫", "lt": "<", "gt": ">",
        "to": "→", "rightarrow": "→", "longrightarrow": "→", "leftarrow": "←", "leftrightarrow": "↔", "Rightarrow": "⇒", "implies": "⇒", "Leftrightarrow": "⇔", "iff": "⇔", "mapsto": "↦", "uparrow": "↑", "downarrow": "↓",
        "infty": "∞", "partial": "∂", "nabla": "∇", "int": "∫", "iint": "∬", "iiint": "∭", "oint": "∮", "sum": "∑", "prod": "∏", "degree": "°", "circ": "°", "angle": "∠", "perp": "⊥", "parallel": "∥", "prime": "′",
        "in": "∈", "notin": "∉", "subset": "⊂", "subseteq": "⊆", "cup": "∪", "cap": "∩", "setminus": "∖", "emptyset": "∅", "varnothing": "∅", "forall": "∀", "exists": "∃", "neg": "¬", "land": "∧", "wedge": "∧", "lor": "∨", "vee": "∨", "oplus": "⊕", "otimes": "⊗",
        "langle": "⟨", "rangle": "⟩", "lvert": "|", "rvert": "|", "vert": "|", "mid": "|", "lVert": "‖", "rVert": "‖", "Vert": "‖", "lfloor": "⌊", "rfloor": "⌋", "lceil": "⌈", "rceil": "⌉",
        "quad": " ", "qquad": " ", "ldots": "…", "dots": "…", "cdots": "…", "vdots": "…",
    ]
    private static let words: Set<String> = ["sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "log", "ln", "exp", "lim", "max", "min", "sup", "inf", "det", "dim", "ker", "gcd", "arg", "deg"]
    private static let above = Dictionary(uniqueKeysWithValues: zip("0123456789+-−=()abcdefghijklmnoprstuvwxyzT°′*", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁼⁽⁾ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻᵀ°′*"))
    private static let below = Dictionary(uniqueKeysWithValues: zip("0123456789+-−=()aehijklmnoprstuvxβγρφχ", "₀₁₂₃₄₅₆₇₈₉₊₋₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓᵦᵧᵨᵩᵪ"))
    private static let hats: [String: Character] = ["bar": "\u{304}", "overline": "\u{304}", "hat": "\u{302}", "widehat": "\u{302}", "tilde": "\u{303}", "widetilde": "\u{303}", "dot": "\u{307}", "ddot": "\u{308}", "vec": "\u{20D7}"]

    /// L^3 becomes L³. What has no small letter keeps its sign: F_AB, x^(1/2). Until the end that's a mark, so nothing reads it a second time.
    private static func small(_ s: Substring, _ sign: String, _ table: [Character: Character]) -> String {
        let t = s.filter { !$0.isWhitespace }, done = t.compactMap { table[$0] }
        if done.count == t.count { return String(done) }
        return sign + (t.allSatisfy { $0.isLetter || $0.isNumber } || t.count == 1 ? String(t) : "(\(t))")
    }
    /// One number, letter or word, with what stands above and below it. A product isn't: F/(3EI) isn't F/3EI.
    private static func single(_ s: String) -> Bool { s.wholeMatch(of: /(?:\d+(?:[.,]\d+)?|√?[d∂Δ]?\p{L}\p{M}*(?:\([^()]*\))?|\([^()]*\)|√\([^()]*\))(?:[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ᵃ-ᵿʰ-ˣⁱⁿ₀-ₜᵀ′°]|\u{E002}\w+|\u{E003}\w+)*/) != nil }
    private static func over(_ a: Substring, _ b: Substring) -> String {
        let a = a.trimmingCharacters(in: .whitespaces), b = b.trimmingCharacters(in: .whitespaces)
        return (single(a) || a.firstMatch(of: /[+\-−±=,\/]/) == nil ? a : "(\(a))") + "/" + (single(b) || b.isEmpty ? b : "(\(b))")
    }

    private static let kept: NSCache<NSString, NSString> = { let c = NSCache<NSString, NSString>(); c.countLimit = 2000; return c }()
    static func written(_ tex: String) -> String {
        if let k = kept.object(forKey: tex as NSString) { return k as String }
        let s = write(tex); kept.setObject(s as NSString, forKey: tex as NSString); return s
    }
    private static func write(_ tex: String) -> String {
        // First the signs, then from the inside out: what stands in the innermost braces has none itself.
        var s = tex.replacing(/\\(?:begin|end)\s*\{[^}]*\}(?:\{[^}]*\})?/, with: " ").replacing(/\\(?:left|right|big|Big|bigg|Bigg|bigl|bigr|displaystyle|limits|nolimits)(?![A-Za-z])\.?/, with: "")
            .replacing(/\\([A-Za-z]+)/) { signs[String($0.1)] ?? String($0.0) }.replacing(/\\\\(?:\[[^\]]*\])?/, with: ", ").replacing(/\\([%$#])/) { String($0.1) }.replacing(/\\[,;:! ]|&|~/, with: " ").replacing(/'/, with: "′").replacing(/([∂Δ∇])\s+(?=\p{L})/) { String($0.1) }
        // Where a long text was cut, the braces at its end are missing.
        s += String(repeating: "}", count: min(20, max(0, s.count { $0 == "{" } - s.count { $0 == "}" })))
        for _ in 0..<12 {
            let was = s
            s = s.replacing(/\^\{([^{}]*)\}|\^([^\s{}\\^_])/) { small($0.1 ?? $0.2 ?? "", "\u{E002}", above) }
                .replacing(/_\{([^{}]*)\}|_([^\s{}\\^_])(?!\w*\})/) { small($0.1 ?? $0.2 ?? "", "\u{E003}", below) }
                .replacing(/\\(text\w*|mathrm|mathbf|mathit|mathsf|mathcal|mathbb|boldsymbol|bm|operatorname\*?|boxed|mbox|underline|underbrace|overbrace)\s*\{([^{}]*)\}/) { String($0.2) }
                .replacing(/\\(bar|overline|hat|widehat|tilde|widetilde|dot|ddot|vec)\s*(?:\{([^{}]*)\}|([^\s{}\\]))/) { m in let t = String(m.2 ?? m.3 ?? ""); return t.count == 1 ? t + String(hats[String(m.1)] ?? "\u{304}") : t }
                .replacing(/\\sqrt\s*(?:\[([^\]{}]*)\])?\s*(?:\{([^{}]*)\}|([^\s{}\\]))/) { m in let t = String(m.2 ?? m.3 ?? "").trimmingCharacters(in: .whitespaces); return (m.1.map { small($0, "", above) } ?? "") + "√" + (single(t) ? t : "(\(t))") }
                .replacing(/\\[dtc]?frac\s*(?:\{([^{}]*)\}|(\d))\s*(?:\{([^{}]*)\}|(\w))/) { over($0.1 ?? $0.2 ?? "", $0.3 ?? $0.4 ?? "") }
            if s == was { break }
        }
        return s.replacing(/\\([A-Za-z]+)/) { words.contains(String($0.1)) ? String($0.1) : "" }.replacing(/[{}\\]/, with: "").replacingOccurrences(of: "\u{E002}", with: "^").replacingOccurrences(of: "\u{E003}", with: "_").replacing(/\s+/, with: " ").trimmingCharacters(in: .whitespaces)
    }

    /// A text with its formulas written out. What's in code stays as it is.
    static func out(_ s: String, _ ready: (String) -> String = { $0 }) -> String {
        guard s.contains("$") || s.contains("\\(") || s.contains("\\[") else { return s }
        // One that opens and never closes would be looked for to the very end, each time again.
        func part(_ p: Substring) -> String {
            guard p.contains("\\)") || p.contains("\\]") || p.count(where: { $0 == "$" }) > 1 else { return String(p) }
            return String(p).replacing(inline) { ready(written(body($0))) }
        }
        var r = "", from = s.startIndex
        for m in s.matches(of: /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|(?:`+)[^`\n]+`+/) { r += part(s[from..<m.range.lowerBound]) + s[m.range]; from = m.range.upperBound }
        return r + part(s[from...])
    }
}
