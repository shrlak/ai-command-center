// Formulas. The AIs write them in LaTeX. WebKit draws each one once, as sharp as text, and from then on it's a picture that takes the color around it.
import SwiftUI
import WebKit

@Observable final class Formulas: NSObject, WKNavigationDelegate {
    static let shared = Formulas()
    /// Goes up when new formulas are drawn, so that the texts with them are drawn again.
    private(set) var drawn = 0
    struct Shape { let image: NSImage, below: CGFloat }
    @ObservationIgnored private var shapes: [String: Shape?] = [:]
    /// These can't be read as a formula. They stay the way they were written.
    @ObservationIgnored private(set) var odd: Set<String> = []
    @ObservationIgnored private var line: [(key: String, tex: String, block: Bool)] = []
    @ObservationIgnored private var web: WKWebView?
    @ObservationIgnored private var ready = false
    @ObservationIgnored private var busy = false

    func shape(_ tex: String, _ block: Bool) -> Shape? {
        let k = (block ? "b" : "i") + tex
        if let s = shapes[k] { return s }
        shapes[k] = .some(nil); line.append((k, tex, block)); DispatchQueue.main.async { self.work() }
        return nil
    }
    func inline(_ tex: String, _ size: CGFloat) -> Text {
        guard let s = shape(tex, false) else { return odd.contains("i" + tex) ? Text(tex).monospaced() : Text(Mark.written(tex)).italic() }
        let i = s.image.copy() as! NSImage, k = size / 16; i.size = NSSize(width: s.image.size.width * k, height: s.image.size.height * k); i.isTemplate = true
        return Text(Image(nsImage: i)).baselineOffset(-s.below * k).accessibilityLabel(Mark.written(tex))
    }
    private func work() {
        guard !busy, !line.isEmpty else { return }
        guard let web else {
            guard let file = Bundle.main.resourceURL?.appending(path: "engine/node_modules/temml/dist/temml.min.js"), let js = try? String(contentsOf: file, encoding: .utf8) else { return }
            let w = WKWebView(frame: NSRect(x: 0, y: 0, width: 900, height: 600)); w.navigationDelegate = self; self.web = w
            let rules = (try? String(contentsOf: Bundle.main.resourceURL!.appending(path: "engine/web/js/math.js"), encoding: .utf8)) ?? "", known = rules.split(separator: "\n").filter { $0.hasPrefix("const UNITS") || $0.hasPrefix("const unit") || $0.hasPrefix("export const known") }.joined(separator: "\n").replacingOccurrences(of: "export const", with: "const")
            w.loadHTMLString("<!doctype html><meta charset=utf-8><style>html,body{margin:0;background:transparent;color:#000}#f{position:absolute;left:0;top:0;padding:1px 2px;font-size:16px;white-space:nowrap}math{font-family:'STIX Two Math',math}</style><span id=f></span><script>\(js)</script><script>\(known)\nfunction show(tex,block){const f=document.getElementById('f');for(const d of block?[true]:[false,true]){try{temml.render(known(tex),f,{displayMode:d,throwOnError:true,strict:false});const m=document.createElement('span');m.style.cssText='display:inline-block;width:0;height:0';f.append(m);const r=f.getBoundingClientRect(),b=m.getBoundingClientRect().bottom;m.remove();return[Math.ceil(r.width),Math.ceil(r.height),Math.max(0,r.bottom-b)]}catch(e){}}return null}</script>", baseURL: nil)
            return
        }
        guard ready else { return }
        let (key, tex, block) = line.removeFirst(); busy = true
        Task {
            if let r = try? await web.callAsyncJavaScript("return show(tex, block)", arguments: ["tex": tex, "block": block], contentWorld: .page) as? [Double], r.count == 3, r[0] > 4 {
                let c = WKPDFConfiguration(); c.rect = CGRect(x: 0, y: 0, width: r[0], height: r[1])
                if let d = try? await web.pdf(configuration: c), let i = NSImage(data: d) { i.isTemplate = true; shapes[key] = Shape(image: i, below: r[2]) }
            } else { odd.insert(key) }
            busy = false; if line.isEmpty || line.count % 8 == 0 { drawn += 1 }; work()
        }
    }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) { ready = true; work() }
}
struct FormulaView: View {
    let tex: String, size: CGFloat
    var body: some View {
        let f = Formulas.shared; let _ = f.drawn
        if let s = f.shape(tex, true) { let k = size / 15; ScrollView(.horizontal, showsIndicators: false) { Image(nsImage: s.image).resizable().renderingMode(.template).frame(width: s.image.size.width * k, height: s.image.size.height * k) }.accessibilityLabel(Mark.written(tex)) }
        else if f.odd.contains("b" + tex) { Text(tex).font(.system(size: size * 0.93, design: .monospaced)) }
        else { Text(Mark.written(tex)).italic().font(.system(size: size)) }
    }
}
