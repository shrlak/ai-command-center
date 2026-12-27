// Formulas in replies. The AIs write them in LaTeX, and the browser draws them as MathML.
import temml from '/lib/temml.js';

// \[ … \] and $$ … $$ stand on their own, \( … \) and $ … $ in the text. No formula goes on over an empty line.
const ALL = String.raw`(?:(?!\n[ \t]*\n)[\s\S])+?`, own = (s) => new RegExp(s);
const BLOCK = own(String.raw`^ {0,3}(?:\$\$(${ALL})\$\$|\\\[(${ALL})\\\]|(\\begin\{(equation|align|gather|alignat|multline)(\*?)\}${ALL}\\end\{\4\5\}))[ \t]*(?:\n|$)`);
const INLINE = own(String.raw`^(?:\$\$(${ALL})\$\$|\\\[(${ALL})\\\]|\\\((${ALL})\\\)|\$(?![\s$])((?:\\[^\n\x60]|[^\\$\n\x60])*?[^\s\\$\x60])\$(?![\w$])|\$([^$\n\x60]*\\[A-Za-z]{2,}[^$\n\x60]*)\$)`);
const at = (re) => (s) => { const i = s.search(re); return i < 0 ? undefined : i; };
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const hold = (tex, block) => `<span data-tex="${esc(tex.trim())}"${block ? ' data-block="true"' : ''}></span>`;
/** For marked: finds the formulas before anything in them is taken for emphasis or a line break. What's in code stays code. */
export const formulas = [
  { name: 'formulas', level: 'block', start: at(/(?:^|\n) {0,3}(?:\$\$|\\\[|\\begin\{(?:equation|align|gather|alignat|multline))/),
    tokenizer(src) { const m = BLOCK.exec(src); return m ? { type: 'formulas', raw: m[0], tex: m[1] ?? m[2] ?? m[3] } : undefined; }, renderer: (t) => `<p>${hold(t.tex, true)}</p>` },
  { name: 'formula', level: 'inline', start: at(/\$|\\[([]/),
    tokenizer(src) { const m = INLINE.exec(src); return m ? { type: 'formula', raw: m[0], tex: m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5], block: (m[1] ?? m[2]) != null } : undefined; }, renderer: (t) => hold(t.tex, t.block) },
];
// Numbers with units, and the numbers of heat transfer and flow, which aren't part of the language itself.
const UNITS = { meter: 'm', metre: 'm', gram: 'g', kilogram: 'kg', second: 's', newton: 'N', pascal: 'Pa', joule: 'J', watt: 'W', kelvin: 'K', celsius: '°C', degreeCelsius: '°C', degree: '°', volt: 'V', ampere: 'A', ohm: 'Ω', hertz: 'Hz', liter: 'L', litre: 'L', mole: 'mol', radian: 'rad', minute: 'min', hour: 'h', bar: 'bar', percent: '\\%', kilo: 'k', mega: 'M', giga: 'G', milli: 'm', micro: 'µ', nano: 'n', centi: 'c', per: '/' };
const unit = (s) => s.replace(/\\squared/g, '^2').replace(/\\cubed/g, '^3').replace(/\\([A-Za-z]+)\s*/g, (all, w) => UNITS[w] ?? all).replace(/~/g, '\\,');
export const known = (tex) => tex.replace(/\\(?:SI|qty)\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, n, u) => `${n}\\,\\mathrm{${unit(u)}}`).replace(/\\(?:si|unit)\s*\{([^{}]*)\}/g, (_, u) => `\\mathrm{${unit(u)}}`).replace(/\\num\s*\{([^{}]*)\}/g, '$1').replace(/\\(Re|Ra|Gr|Nu|Pr|Bi|Fo|Ma|We|Ca)(?![A-Za-z])/g, '\\mathrm{$1}');
/** Draws the formulas in `box`. One that can't be read stays there the way it was written. */
export function draw(box) {
  for (const e of box.querySelectorAll('[data-tex]')) {
    const tex = e.dataset.tex, block = e.dataset.block === 'true';
    // Some things are only allowed in a formula that stands on its own.
    const done = [block, true].some((displayMode) => { try { temml.render(known(tex), e, { displayMode, throwOnError: true, strict: false, annotate: true }); return true; } catch { return false; } });
    if (!done) { const c = document.createElement('code'); c.textContent = tex; e.replaceChildren(c); } else if (block) e.tabIndex = 0;
  }
}

// ---- In a line of a list, a formula is written out ----
const SIGNS = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω', times: '×', cdot: '·', div: '÷', pm: '±', approx: '≈', neq: '≠', ne: '≠', leq: '≤', le: '≤', geq: '≥', ge: '≥', to: '→', rightarrow: '→', Rightarrow: '⇒', infty: '∞', partial: '∂', nabla: '∇', int: '∫', sum: '∑', prod: '∏', sqrt: '√', degree: '°', circ: '°', angle: '∠', quad: ' ', qquad: ' ', ldots: '…', dots: '…', cdots: '…' };
const written = (tex) => {
  let s = tex.replace(/\\([A-Za-z]+)/g, (all, w) => SIGNS[w] ?? all).replace(/\\(?:begin|end)\{[^}]*\}(?:\{[^}]*\})?/g, ' ').replace(/\\[,;:! ]|&|~/g, ' ').replace(/\\\\/g, ', ');
  for (let i = 0, was; i < 6 && was !== s; i++) { was = s; s = s.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '$1/$2').replace(/\\(?:text|mathrm|mathbf|mathit|operatorname|boxed|textbf|vec|hat|bar|dot|ddot|overline|tilde)\s*\{([^{}]*)\}/g, '$1').replace(/([_^])\{([^{}]*)\}/g, (_, __, x) => x); }
  return s.replace(/\\([A-Za-z]+)/g, (_, w) => (/^(sin|cos|tan|log|ln|exp|lim|max|min|det)$/.test(w) ? w : '')).replace(/[{}\\_^]/g, '');
};
const ANY = new RegExp(String.raw`\$\$(${ALL})(?:\$\$|$)|\\\[(${ALL})(?:\\\]|$)|\\\((${ALL})(?:\\\)|$)|\$(?![\s$])((?:\\[^\n\x60]|[^\\$\n\x60])*?[^\s\\$\x60])\$(?![\w$])`, 'g');
export const inWords = (s) => s.replace(ANY, (_, a, b, c, d) => (a ?? b ? ` ${written(a ?? b)} ` : written(c ?? d).trim()));
