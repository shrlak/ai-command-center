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

    /// Some are still to be drawn.
    var waiting: Bool { busy || !line.isEmpty }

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
            guard let dir = Bundle.main.resourceURL?.appending(path: "engine/node_modules/temml/dist"), let js = try? String(contentsOf: dir.appending(path: "temml.min.js"), encoding: .utf8) else { return }
            // Its own style sheet puts bars, hats and dots where they belong in WebKit.
            let css = (try? String(contentsOf: dir.appending(path: "Temml-STIX2.css"), encoding: .utf8)) ?? ""
            let w = WKWebView(frame: NSRect(x: 0, y: 0, width: 900, height: 600)); w.navigationDelegate = self; self.web = w
            w.loadHTMLString("<!doctype html><meta charset=utf-8><style>\(css)</style><style>html,body{margin:0;background:transparent;color:#000}#f{position:absolute;left:0;top:0;padding:1px 2px;font-size:16px;white-space:nowrap}math{font-family:'STIX Two Math',math}math.tml-display{width:auto}</style><span id=f></span><script>\(js)</script><script>\(Formulas.units)\nfunction show(tex,block){const f=document.getElementById('f');if(!block)tex=tex.replace(/\\\\tag\\{([^{}]*)\\}/g,'\\\\quad($1)');for(const d of block?[true]:[false,true]){try{temml.render(known(tex),f,{displayMode:d,throwOnError:true,strict:false});if(d){const r=f.getBoundingClientRect();return[Math.ceil(r.width),Math.ceil(r.height),block?0:Math.max(0,r.height/2-5)]}const m=document.createElement('span');m.style.cssText='display:inline-block;width:0;height:0';f.append(m);const r=f.getBoundingClientRect(),b=m.getBoundingClientRect().bottom;m.remove();return[Math.ceil(r.width),Math.ceil(r.height),Math.max(0,r.bottom-b)]}catch(e){}}return null}</script>", baseURL: nil)
            return
        }
        guard ready else { return }
        let (key, tex, block) = line.removeFirst(); busy = true
        Task {
            // Without its process the page is gone, too. The next formula then gets a new one.
            var r: [Double]?; do { r = try await web.callAsyncJavaScript("return show(tex, block)", arguments: ["tex": tex, "block": block], contentWorld: .page) as? [Double] } catch { if (error as? WKError)?.code == .webContentProcessTerminated { ended() } }
            if let r, r.count == 3, r[0] > 4 {
                let c = WKPDFConfiguration(); c.rect = CGRect(x: 0, y: 0, width: r[0], height: r[1])
                if let d = try? await web.pdf(configuration: c), let i = Formulas.ink(d, r[0], r[1]) { shapes[key] = Shape(image: i, below: r[2]) }
            } else { odd.insert(key) }
            busy = false; if line.isEmpty || line.count % 8 == 0 { drawn += 1 }; work()
        }
    }
    /// Numbers with units, and the numbers of heat transfer and flow, which aren't part of the language itself.
    private static let units = #"""
        const UNITS = { meter: 'm', metre: 'm', gram: 'g', kilogram: 'kg', second: 's', newton: 'N', pascal: 'Pa', joule: 'J', watt: 'W', kelvin: 'K', celsius: '°C', degreeCelsius: '°C', degree: '°', volt: 'V', ampere: 'A', ohm: 'Ω', hertz: 'Hz', liter: 'L', litre: 'L', mole: 'mol', radian: 'rad', minute: 'min', hour: 'h', bar: 'bar', percent: '\\%', kilo: 'k', mega: 'M', giga: 'G', milli: 'm', micro: 'µ', nano: 'n', centi: 'c', per: '/' };
        const unit = (s) => s.replace(/\\squared/g, '^2').replace(/\\cubed/g, '^3').replace(/\\([A-Za-z]+)\s*/g, (all, w) => UNITS[w] ?? all).replace(/~/g, '\\,');
        const known = (tex) => tex.replace(/\\(?:SI|qty)\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, n, u) => `${n}\\,\\mathrm{${unit(u)}}`).replace(/\\(?:si|unit)\s*\{([^{}]*)\}/g, (_, u) => `\\mathrm{${unit(u)}}`).replace(/\\num\s*\{([^{}]*)\}/g, '$1').replace(/\\(Re|Ra|Gr|Nu|Pr|Bi|Fo|Ma|We|Ca)(?![A-Za-z])/g, '\\mathrm{$1}');
        """#
    /// The page behind the formula is white. What's dark on it becomes the picture, and the darker, the less see-through.
    private static func ink(_ pdf: Data, _ width: Double, _ height: Double) -> NSImage? {
        let k = 4.0, w = Int((width * k).rounded(.up)), h = Int((height * k).rounded(.up))
        guard w > 0, h > 0, w < 20_000, let p = CGDataProvider(data: pdf as CFData).flatMap(CGPDFDocument.init)?.page(at: 1),
              let g = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue), let from = g.data?.assumingMemoryBound(to: UInt8.self),
              let out = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue), let to = out.data?.assumingMemoryBound(to: UInt8.self) else { return nil }
        let box = p.getBoxRect(.mediaBox)
        g.setFillColor(gray: 1, alpha: 1); g.fill(CGRect(x: 0, y: 0, width: w, height: h)); g.scaleBy(x: k, y: k); g.translateBy(x: -box.minX, y: -box.minY); g.drawPDFPage(p)
        for i in 0..<(w * h) { to[i * 4] = 0; to[i * 4 + 1] = 0; to[i * 4 + 2] = 0; to[i * 4 + 3] = 255 - from[i] }
        guard let image = out.makeImage() else { return nil }
        let i = NSImage(cgImage: image, size: NSSize(width: width, height: height)); i.isTemplate = true; return i
    }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) { ready = true; work() }
    /// macOS can end the page's process at any time, for example when memory runs short.
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { if w === web { ended() }; work() }
    private func ended() { web = nil; ready = false }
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
