// Checks that formulas written out in letters still say the same: swiftc -swift-version 5 -enable-bare-slash-regex mac/check/tex/main.swift mac/Shared/Tex.swift -o tex && ./tex
import Foundation

let cases: [(String, String)] = [
  (#"\sigma = \frac{F}{A}"#, "σ = F/A"), (#"\delta = \frac{F L^3}{3 E I}, \quad I = \frac{b h^3}{12}"#, "δ = F L³/(3 E I), I = b h³/12"),
  (#"\bar{x} \pm t \cdot \frac{s}{\sqrt{n}}"#, "x̄ ± t · s/√n"), (#"n - 1"#, "n - 1"), (#"\frac{1}{8}"#, "1/8"), (#"\frac{a+b}{2}"#, "(a+b)/2"),
  (#"\frac{dy}{dx}"#, "dy/dx"), (#"\frac{\partial u}{\partial t} = \alpha \nabla^2 u"#, "∂u/∂t = α ∇² u"), (#"e^{-t/\tau}"#, "e^(-t/τ)"), (#"x_{max}"#, "xₘₐₓ"), (#"F_{AB}"#, "F_AB"),
  (#"\sum_{i=1}^{n} x_i^2"#, "∑ᵢ₌₁ⁿ xᵢ²"), (#"\int_0^1 x\,dx"#, "∫₀¹ x dx"), (#"\sqrt{x^2 + y^2}"#, "√(x² + y²)"), (#"\sqrt[3]{x}"#, "³√x"), (#"\left(\frac{a}{b}\right)^2"#, "(a/b)²"),
  (#"Re = \frac{\rho v D}{\mu}"#, "Re = ρ v D/μ"), (#"90^\circ"#, "90°"), (#"f'(x)"#, "f′(x)"), (#"\dot{Q} = \dot{m} c_p \Delta T"#, "Q̇ = ṁ cₚ ΔT"), (#"\text{if } x > 0"#, "if x > 0"),
  (#"\frac{F}{A"#, "F/A"), (#"\frac{F}{"#, "F/"), (#"x^{2"#, "x²"), (#"\Delta x_{12}"#, "Δx₁₂"), (#"\frac{\Delta y}{\Delta x}"#, "Δy/Δx"), (#"\hat{y}_i"#, "ŷᵢ"), (#"\sigma_{xy}^2"#, "σ_xy²"), (#"\frac{F}{\sigma_{xy}}"#, "F/σ_xy"), (#"x \in \mathbb{R}"#, "x ∈ R"), (#"P(A|B) = \frac{P(B|A)P(A)}{P(B)}"#, "P(A|B) = P(B|A)P(A)/P(B)"), (#"\log_{10} x"#, "log₁₀ x"), (#"\lim_{x \to 0} f"#, "lim_(x→0) f"), (#"H_2O"#, "H₂O"), (#"\mu m"#, "μ m"), (#"a_{i,j}"#, "a_(i,j)"), (#"\begin{bmatrix} a & b \\ c & d \end{bmatrix}"#, "a b , c d"), (#"\sin\theta \leq 1"#, "sinθ ≤ 1"), (#"50\%"#, "50%"), (#"\tfrac12"#, "1/2"), (#"A^T A"#, "Aᵀ A"),
  (#"\frac{\frac{a}{b}}{c}"#, "(a/b)/c"), (#"10^{-3}"#, "10⁻³"), (#"\mathbb{R}^n"#, "Rⁿ"), (#"x^{1/2}"#, "x^(1/2)"), (#"\sigma_{xy}"#, "σ_xy"), (#"k_B T"#, "k_B T"), (#"\frac{V^2}{R}"#, "V²/R"), (#"\frac{1}{2}mv^2"#, "1/2mv²"), (#"\unknown{x}"#, "x"), ("", ""), ("{", ""), (#"\"#, ""),
]
var wrong = 0
func same(_ got: String, _ want: String, _ of: String) { if got != want { wrong += 1; print("FAIL \(of): “\(got)” instead of “\(want)”") } }
for (tex, want) in cases { same(Tex.written(tex), want, tex) }
for odd in ["^^__{{", "}}}{{{", "\\frac", "\\sqrt[", "^", "_{^{_{^", String(repeating: "{", count: 3000), String(repeating: "\\frac{a^{b_{c}}}{\\sqrt{d}} ", count: 60)] { _ = Tex.written(odd) } /* None of these may stop the app. */
same(Tex.out("The stress is $\\sigma = \\frac{F}{A}$, costs $5 and $6, code `\\(x^2\\)`:\n\n```\n$x^2$\n```\n\\[\nx^2\n+ y_1\n\\]\nand \\(a_1\\).") { "«\($0)»" }, "The stress is «σ = F/A», costs $5 and $6, code `\\(x^2\\)`:\n\n```\n$x^2$\n```\n«x² + y₁»\nand «a₁».", "a text")
print("\(cases.count + 1) formulas, \(wrong) wrong"); exit(wrong == 0 ? 0 : 1)
