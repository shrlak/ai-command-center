import { html, useEffect, useErrorBoundary, useLayoutEffect, useRef, useState } from '/lib/preact.js';
import DOMPurify from '/lib/purify.js';
import { marked } from '/lib/marked.js';
import { draw, formulas, inWords } from './math.js';
import { NAME, call, dropAnswers, refresh } from './data.js';
export { html };

const PATHS = {
  home: 'M4 11.2 12 4.5l8 6.7M6 9.7V19a.8.8 0 0 0 .8.8h3.4v-5h3.6v5h3.4a.8.8 0 0 0 .8-.8V9.7',
  groups: 'M9.2 4.5c3.6 0 6.2 2.2 6.2 5s-2.6 5-6.2 5c-.8 0-1.6-.1-2.3-.3-.8.6-1.900 1-3 1 .5-.5.8-1.200.8-1.800A4.700 4.700 0 0 1 3 9.500c0-2.800 2.600-5 6.200-5ZM17.600 9.300c2 .7 3.400 2.300 3.400 4.300 0 1.300-.6 2.500-1.600 3.300 0 .6.300 1.200.8 1.700-1.100 0-2.100-.4-2.900-1-.6.2-1.300.3-2 .3-1.700 0-3.200-.6-4.200-1.500',
  chats: 'M12 4.800c4.900 0 8.500 3 8.500 6.900s-3.600 6.900-8.500 6.900c-1.100 0-2.200-.2-3.200-.5-1 .8-2.600 1.300-4.100 1.300.7-.7 1.100-1.600 1.100-2.500-1.400-1.300-2.300-3.100-2.300-5.200 0-3.900 3.600-6.900 8.500-6.900Z',
  update: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 8v7.500M8.800 12.300l3.200 3.200 3.200-3.200',
  usage: 'M5 20v-6.500M12 20V4.500M19 20v-10',
  projects: 'M3.500 7.300c0-1 .8-1.800 1.800-1.800h3.900c.5 0 1 .2 1.300.6l1.200 1.400h7c1 0 1.800.8 1.800 1.800v8c0 1-.8 1.800-1.800 1.800H5.300c-1 0-1.800-.8-1.800-1.800Z',
  settings: 'M4 7.500h9.500M17.500 7.500H20M4 16.500h2.500M10.500 16.500H20M15.500 5.500a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM8.500 14.500a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
  compose: 'M12.500 5H6.300A1.800 1.800 0 0 0 4.500 6.800v10.900c0 1 .8 1.800 1.800 1.800h10.900c1 0 1.800-.8 1.800-1.800v-6.200M17.800 4.300a1.350 1.350 0 0 1 1.900 1.900l-7.700 7.700-2.700.8.8-2.700Z',
  search: 'M10.800 4.800a6 6 0 1 0 0 12 6 6 0 0 0 0-12ZM15.200 15.200l4.300 4.300', up: 'M12 19V5.500M6 11.300l6-6 6 6', fall: 'M12 5v13.500M6 12.700l6 6 6-6', chip: 'M7.500 5.500h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM10 10h4v4h-4ZM9.500 5.500V3M14.500 5.500V3M9.500 21v-2.500M14.500 21v-2.500M5.500 9.500H3M5.500 14.500H3M21 9.500h-2.500M21 14.500h-2.500', sync: 'M19.500 11A7.600 7.600 0 0 0 6 7.200L4.500 8.700M4.500 5v3.700h3.700M4.500 13A7.600 7.600 0 0 0 18 16.800l1.500-1.500M19.500 19v-3.700h-3.700', laptop: 'M6 5.500h12c.8 0 1.500.7 1.500 1.500v8.500h-15V7c0-.8.700-1.500 1.500-1.500ZM2.500 18.500h19', stop: 'M8 8h8v8H8Z', check: 'M5 12.800l4.500 4.500L19 7.500', close: 'M6.500 6.500l11 11M17.500 6.500l-11 11',
  right: 'M9.500 6l6 6-6 6', left: 'M14.500 6l-6 6 6 6', down: 'M6 9.500l6 6 6-6', copy: 'M9 9V6.300c0-1 .8-1.800 1.800-1.800h6.900c1 0 1.800.8 1.800 1.800v6.900c0 1-.8 1.800-1.800 1.800H15M6.300 9h6.900c1 0 1.800.8 1.800 1.800v6.900c0 1-.8 1.800-1.800 1.800H6.300c-1 0-1.800-.8-1.800-1.800v-6.900c0-1 .8-1.800 1.800-1.800Z',
  info: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 11v5M12 8.200v.1', warn: 'M12 4.500 20.500 19h-17ZM12 10v4M12 16.500v.1', trash: 'M5 7h14M9.500 7V5h5v2M7 7l.8 12h8.400L17 7M10.500 10.500v5M13.500 10.500v5',
  out: 'M9 5H6.500C5.700 5 5 5.700 5 6.500v11c0 .8.7 1.500 1.500 1.500h11c.8 0 1.500-.7 1.500-1.500V15M13 5h6v6M19 5l-8.500 8.500', branch: 'M7 6.500v11M7 6.500a1.800 1.800 0 1 0 0-3.600 1.800 1.800 0 0 0 0 3.600ZM7 21a1.800 1.800 0 1 0 0-3.600A1.800 1.800 0 0 0 7 21ZM17 9.500a1.800 1.800 0 1 0 0-3.600 1.800 1.800 0 0 0 0 3.600ZM17 9.500c0 3.500-10 2-10 6',
  cloud: 'M7.500 18.500a4 4 0 0 1-.5-8 5.200 5.200 0 0 1 10-.8 4.400 4.400 0 0 1-.2 8.800Z', plus: 'M12 5v14M5 12h14', pin: 'M9 4.500h6l-.7 5.500 3 3H6.700l3-3ZM12 13v6.500', key: 'M14.500 4.500a5 5 0 1 0-3.300 8.700L12 14v2h2v2h2.500l1.500-1.500V14l-2.400-2.400a5 5 0 0 0-1.100-7.100ZM10 8v.1', archive: 'M4 7.500 5.800 5h12.400L20 7.500v10a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 17.500ZM4 7.500h16M12 10.500v5M9.500 13l2.500 2.500 2.500-2.500',
  clip: 'M16.5 8v7.600a4.500 4.500 0 0 1-9 0V7.200a3 3 0 0 1 6 0v8a1.500 1.500 0 0 1-3 0V8.500', file: 'M7.300 4.500h6L18 9.200v9a1.300 1.300 0 0 1-1.300 1.300H7.300A1.300 1.300 0 0 1 6 18.200V5.800a1.300 1.300 0 0 1 1.300-1.300ZM13.300 4.500v4.700H18', clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 7.800V12l2.800 1.900', bell: 'M12 4.200a5 5 0 0 0-5 5v3.100l-1.700 3a.8.8 0 0 0 .7 1.200h12a.8.8 0 0 0 .7-1.200l-1.700-3V9.200a5 5 0 0 0-5-5ZM10 19.300h4',
  hand: 'M4.500 12h11M11 7.500l4.500 4.500L11 16.500M19.500 5.500v13', save: 'M12 4.500v10M7.800 10.400l4.200 4.200 4.200-4.200M5 19h14', play: 'M8.500 6.300v11.400l9-5.700Z',
  skill: 'M12 4.500l1.900 4.900 4.900 1.900-4.900 1.900L12 18.100l-1.900-4.900-4.900-1.900 4.900-1.900ZM18.500 16v4M16.500 18h4',
  split: 'M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2ZM12 5v14', refresh: 'M19 6.500v4.200h-4.200M18.600 10.500A7 7 0 1 0 19 14', window: 'M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2ZM8 8.500h8a1.500 1.500 0 0 1 0 3H8a1.500 1.500 0 0 1 0-3Z', person: 'M12 4.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7ZM5 19.500c.6-3.400 3.400-5.500 7-5.500s6.400 2.100 7 5.500',
};
export const Icon = ({ name, size = 20, ...p }) => html`<svg class="icon" width=${size} height=${size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ...${p}><path d=${PATHS[name]} /></svg>`;

/** An official logo from web/logos, unchanged. The stylesheet picks the version made for light or dark. */
export const Logo = ({ name, size = 20, label }) => html`<span class="logo" data-logo=${name} style=${`--s:${size}px`} role=${label ? 'img' : null} aria-label=${label} aria-hidden=${label ? null : 'true'} />`;
const TOOL_LOGO = { claude: ['claude-code', 13, true], chatgpt: ['codex', 34, true], gemini: ['antigravity', 22], grok: ['grok', 18], duet: ['claude-code', 13, true] };
/** The name of one of the tools, as its company writes it. Two of the logos are the name itself. */
export const Tool = ({ ai, name }) => { const [logo, size, said] = TOOL_LOGO[ai]; return html`<span class="tool"><${Logo} name=${logo} size=${size} label=${said ? name : null} />${!said && name}</span>`; };
export const Avatar = ({ ai, size = 32 }) => html`<span class="avatar" data-ai=${ai} style=${`--s:${size}px`} aria-hidden="true" />`;

/** A project on a website shows whose it is, all others are folders. */
export const ProjectIcon = ({ p, big }) => (NAME[p.kind] ? html`<${Avatar} ai=${p.kind} size=${big ? 42 : 34} />` : html`<span class=${`tile${big ? ' big' : ''}`}><${Icon} name="projects" size=${big ? 24 : 20} /></span>`);

/** Several AIs in one round picture, like a group in Messages. */
export const GroupAvatar = ({ ais, size = 44 }) => (ais.length === 1 ? html`<${Avatar} ai=${ais[0]} size=${size} />` : html`<span class="group-avatar" data-n=${Math.min(4, ais.length)} style=${`--s:${size}px`} aria-hidden="true">${ais.slice(0, 4).map((a) => html`<${Avatar} ai=${a} size=${size} key=${a} />`)}</span>`);

/** A light tube bent into a ring: it gets shorter as the plan is used, and light runs around it while that AI works. */
export function Gauge({ ai, left, size = 76, stroke, label, busy, steady, children }) {
  const w = stroke ?? Math.max(2.5, size * 0.082), W = (w / size) * 100, r = 50 - W / 2, c = 2 * Math.PI * r;
  const tube = useRef(), was = useRef(left);
  // A change flares up for a moment, so you notice what moved. What changes all the time stays steady.
  useEffect(() => { if (was.current != null && left != null && was.current !== left && !steady && !calm()) tube.current?.animate([{ opacity: 1 }, { opacity: 0.35, offset: 0.12 }, { opacity: 1 }], { duration: 700, easing: 'ease-out' }); was.current = left; }, [left]);
  // Round ends reach half a stroke past the line, so the line itself is that much shorter. A full ring has no ends.
  const full = left >= 100, line = full ? c : Math.max(0.01, (left / 100) * c - W);
  const lit = left != null && { 'stroke-dasharray': `${line.toFixed(2)} ${c.toFixed(2)}`, 'stroke-dashoffset': full ? 0 : (-W / 2).toFixed(2), style: `--c:${c}` };
  const ring = (cls, width, more) => html`<circle class=${cls} cx="50" cy="50" r=${r} stroke-width=${width} ...${more} />`;
  return html`<span class="gauge" data-ai=${ai} style=${`--s:${size}px`} role=${label ? 'img' : null} aria-label=${label} aria-hidden=${label ? null : 'true'}>
    <svg viewBox="0 0 100 100">${ring('cut', W + 1.4)}${ring('groove', W)}
      ${lit && html`<g class="tube" data-out=${left <= 0} ref=${tube}>${size > 40 && html`${ring('far', W * 3.6, lit)}${ring('near', W * 2, lit)}`}${ring('', W, lit)}${ring('warm', W * 0.62, lit)}${ring('core', W * 0.26, lit)}</g>`}</svg>
    ${busy && html`<span class="orbit" style=${`--w:${w}px`} />`}
    ${children || html`<span class="gauge-in" />`}</span>`;
}
export const Bar = ({ ai, left }) => html`<span class="bar" data-ai=${ai} aria-hidden="true"><i style=${`width:${left == null ? 0 : Math.max(left, 1.5)}%`} /></span>`;
/** A number whose digits roll when they change. */
export const Num = ({ value }) => html`<span class="roll">${[...String(value)].map((ch, i, all) => html`<span key=${`${all.length - i}${ch}`}>${ch}</span>`)}</span>`;

/** Moves things from one place to another at a steady speed, a pixel at a time. The browser would draw 60 or 120 pictures a second for that, all day long.
 *  moves: [[element, from, to]] as CSS transforms, pixels: how far the longest way is. Returns what stops it. */
function creep(moves, ms, pixels) {
  const steps = Math.max(1, Math.min(Math.round(ms / 33), Math.ceil(pixels * devicePixelRatio)));
  const all = moves.map(([el, from, to]) => { const a = el.animate([{ transform: from }, { transform: to }], { duration: ms }); a.pause(); return a; });
  let n = 0;
  const stop = () => { clearInterval(t); for (const a of all) a.cancel(); };
  const t = setInterval(() => { n += 1; if (n < steps) for (const a of all) a.currentTime = (ms * n) / steps; else stop(); }, ms / steps);
  return stop;
}

/** A line that is being written while you watch. points: [{ at, v }], newest last. It flows to the left at the pace the readings arrive. */
export function Trace({ points, max = 100, span = 300_000, height = 54, flip }) {
  const flow = useRef(), tip = useRef(), was = useRef(null), stop = useRef();
  const seen = points.filter((p) => p.v != null), last = seen.at(-1), end = last?.at || 0;
  const shown = seen.filter((p) => p.at > end - span * 1.05);
  const x = (p) => 100 - ((end - p.at) / span) * 100, y = (v) => { const f = Math.min(1, v / max) * 0.9; return (flip ? f + 0.05 : 0.95 - f) * 100; };
  useLayoutEffect(() => {
    const before = was.current, el = flow.current; was.current = last;
    if (before?.at === end) return;
    stop.current?.();
    // In a closed card it would move for nobody.
    if (!before || !last || !el || before.at > end || calm() || document.hidden || !el.checkVisibility({ visibilityProperty: true })) return;
    const back = ((end - before.at) / span) * 100, [from, to] = [before, last].map((p) => y(p.v));
    stop.current = creep([[el, `translateX(${back}%)`, 'none'], [tip.current, `translateY(${from}%)`, `translateY(${to}%)`]], Math.min(4000, end - before.at), Math.max(back * el.offsetWidth, Math.abs(to - from) * height) / 100);
  }, [end]);
  useEffect(() => () => stop.current?.(), []);
  const d = shown.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(2)} ${y(p.v).toFixed(2)}`).join(''), floor = flip ? 0 : 100;
  return html`<span class="trace" style=${`height:${height}px`} aria-hidden="true">${shown.length > 1 && html`<span class="trace-clip"><span ref=${flow}><svg viewBox="0 0 100 100" preserveAspectRatio="none">
    <path class="area" d=${`${d}L100 ${floor}L${x(shown[0]).toFixed(2)} ${floor}Z`} /><path class="halo" d=${d} /><path class="line" d=${d} /></svg></span></span><i class="trace-tip" ref=${tip} style=${`transform:translateY(${y(last.v)}%)`} />`}</span>`;
}
/** A line in a list that lights up for a moment when its value changes. */
export function LitLine({ value, class: more = '', children }) {
  const ref = useRef();
  useLit(ref, value);
  return html`<div class=${`line ${more}`} ref=${ref}>${children}</div>`;
}
export const Live = ({ state = 'live', words = { live: 'Live', connecting: 'Connecting', error: 'Problem', missing: 'Not found', off: 'Off' } }) => html`<span class="state" data-state=${{ live: 'success', error: 'failure' }[state] || state}>${state === 'live' ? html`<i class="pulse" />` : state === 'error' ? html`<${Icon} name="warn" size=${15} stroke-width="2.2" />` : ''}${words[state]}</span>`;
export const Dots = ({ ai, ais }) => html`<span class="dots" data-ai=${ai} aria-hidden="true">${(ais || [ai, ai, ai]).map((a, i) => html`<i data-ai=${a} key=${i} />`)}</span>`;

marked.setOptions({ gfm: true, breaks: true });
marked.use({ extensions: formulas, renderer: {
  // Pictures aren't loaded from other sites. Their name stays, and leads there unless it's part of a link already.
  image: ({ href, text }) => `<span data-image="${encodeURI(href || '')}">${esc(text || 'Image')}</span>`,
} });
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** Without signs that no font has. A bullet that was pasted from a PDF becomes a real one. */
export const neat = (s) => (s || '').replace(/[\uf0b7\uf0a7\uf02d]/g, '•').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffd\ufffe\uffff\ue000-\uf8fe]/g, '');
DOMPurify.addHook('afterSanitizeAttributes', (n) => { if (n.tagName === 'A') { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener noreferrer'); } });
export function Markdown({ text }) {
  const clean = DOMPurify.sanitize(marked.parse(neat(text)), { FORBID_TAGS: ['img', 'style', 'form', 'input', 'button', 'svg', 'video', 'audio', 'iframe'], FORBID_ATTR: ['style', 'class', 'id'] });
  const ref = useRef();
  useLayoutEffect(() => {
    draw(ref.current);
    for (const i of ref.current.querySelectorAll('[data-image]')) {
      const to = i.dataset.image;
      if (i.closest('a') || !/^https:\/\//.test(to)) { i.replaceWith(i.closest('a') ? i.textContent : `Image: ${i.textContent}`); continue; }
      const a = Object.assign(document.createElement('a'), { href: to, target: '_blank', rel: 'noopener noreferrer', textContent: i.textContent === 'Image' ? 'Image' : `Image: ${i.textContent}` }); i.replaceWith(a);
    }
    for (const pre of ref.current.querySelectorAll('pre')) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'copy-code'; b.textContent = 'Copy';
      b.setAttribute('aria-label', 'Copy code');
      b.onclick = async () => { await copy(pre.querySelector('code')?.textContent || ''); b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1600); };
      const box = document.createElement('div'); box.className = 'code'; pre.tabIndex = 0;
      pre.replaceWith(box); box.append(pre, b);
    }
    for (const t of ref.current.querySelectorAll('table')) { const box = document.createElement('div'); box.className = 'scroll'; box.tabIndex = 0; t.replaceWith(box); box.append(t); }
  }, [clean]);
  return html`<div class="md" ref=${ref} key=${clean} dangerouslySetInnerHTML=${{ __html: clean }} />`;
}
export const plain = (s) => inWords(neat(s).replace(/```[\s\S]*?(```|$)/g, ' ')).replace(/[#*`>_]/g, '').replace(/\s+/g, ' ').trim();
export async function copy(text) {
  try { await navigator.clipboard.writeText(text); } catch { const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select(); document.execCommand('copy'); t.remove(); }
}

// ---- Short messages at the bottom ----
let show;
export const toast = (text, action) => show?.({ text, action, id: Date.now() });
export function Toasts() {
  const [t, set] = useState(null);
  const timer = useRef();
  const hold = () => clearTimeout(timer.current);
  const release = () => { hold(); timer.current = setTimeout(() => set(null), 10_000); };
  show = (x) => { set(x); release(); };
  return html`<div class="toasts" role="status" aria-live="polite">${t && html`<div class="toast slab" key=${t.id} onMouseEnter=${hold} onMouseLeave=${release} onFocusCapture=${hold} onBlurCapture=${release}>
    <span>${t.text}</span>${t.action && html`<button type="button" onClick=${() => { t.action.run(); set(null); }}>${t.action.label}</button>`}
    <button type="button" class="icon-button" aria-label="Dismiss" onClick=${() => set(null)}><${Icon} name="close" size=${16} /></button></div>`}</div>`;
}
/** Runs an action and says what went wrong if it fails. */
export const attempt = async (fn, done) => { try { const r = await fn(); if (done) toast(done); return r; } catch (e) { toast(e.message); return null; } };

export function Sheet({ title, onClose, children, wide, footer }) {
  const ref = useRef();
  useLayoutEffect(() => { const d = ref.current; d.showModal(); return () => d.close(); }, []);
  return html`<dialog ref=${ref} class=${`sheet${wide ? ' wide' : ''}`} aria-labelledby="sheet-title" onCancel=${(e) => { e.preventDefault(); onClose(); }}>
    <header><h2 id="sheet-title">${title}</h2><button type="button" class="icon-button" aria-label="Close" onClick=${onClose}><${Icon} name="close" size=${18} /></button></header>
    <div class="sheet-body">${children}</div>${footer && html`<footer>${footer}</footer>`}</dialog>`;
}
export function Confirm({ title, text, action, cancel = 'Cancel', onConfirm, onClose }) {
  const ref = useRef();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useLayoutEffect(() => { const d = ref.current; d.showModal(); return () => d.close(); }, []);
  return html`<dialog ref=${ref} class="alert" role="alertdialog" aria-labelledby="alert-title" aria-describedby="alert-text" onCancel=${(e) => { e.preventDefault(); if (!busy) onClose(); }}>
    <h2 id="alert-title">${title}</h2><p id="alert-text">${text}</p>${error && html`<p class="error-text" role="alert">${error}</p>`}
    <div class="alert-buttons"><button type="button" class="button" autofocus disabled=${busy} onClick=${onClose}>${cancel}</button>
    <button type="button" class="button danger" disabled=${busy} onClick=${async () => { setBusy(true); try { await onConfirm(); onClose(); } catch (e) { setError(e.message); setBusy(false); } }}>${action}</button></div></dialog>`;
}

/** Where a row of choices is wider than the screen, the chosen one comes into view. */
export const center = (box, el) => { if (box && el) box.scrollLeft = el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2; };

/** One choice out of a few, with the sliding highlight. Works as tabs or as a plain choice. */
export function Segments({ options, value, onChange, label, tabs }) {
  const ref = useRef();
  const [box, setBox] = useState(null);
  const i = options.findIndex((o) => o.value === value);
  useLayoutEffect(() => {
    const place = () => { const b = ref.current?.children[i + 1]; if (b) setBox({ left: b.offsetLeft, width: b.offsetWidth }); };
    place(); center(ref.current, ref.current.children[i + 1]);
    const o = new ResizeObserver(place); o.observe(ref.current);
    return () => o.disconnect();
  }, [i, options.length, options.map((o) => o.label + (o.count ?? '')).join()]);
  const key = (e) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const n = d ? (i + d + options.length) % options.length : e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 : null;
    if (n === null) return;
    e.preventDefault(); onChange(options[n].value); ref.current.children[n + 1].focus();
  };
  return html`<div class="segments" role=${tabs ? 'tablist' : 'radiogroup'} aria-label=${label} ref=${ref} onKeyDown=${key}>
    <span class="segment-thumb" style=${box ? `transform:translateX(${box.left}px);width:${box.width}px` : 'opacity:0'} />
    ${options.map((o) => html`<button type="button" key=${o.value} role=${tabs ? 'tab' : 'radio'} aria-selected=${tabs ? o.value === value : null} aria-checked=${tabs ? null : o.value === value} tabindex=${o.value === value ? 0 : -1} onClick=${() => onChange(o.value)}>${o.ai && html`<${Avatar} ai=${o.ai} size=${18} />`}${o.icon && html`<${Icon} name=${o.icon} size=${17} />`}${o.label}${o.count ? html`<span class="count">${o.count}</span>` : null}</button>`)}</div>`;
}
export const Switch = ({ on, onChange, label, id }) => html`<button type="button" role="switch" id=${id} class="switch" aria-checked=${on} aria-label=${label} onClick=${() => onChange(!on)}><i /></button>`;
export const Empty = ({ icon, title, text, children }) => html`<div class="empty">${icon && html`<${Icon} name=${icon} size=${34} />`}<h2>${title}</h2>${text && html`<p>${text}</p>`}${children && html`<div class="empty-actions">${children}</div>`}</div>`;
export const Failed = ({ error, retry }) => html`<div class="failed" role="alert"><${Icon} name="warn" size=${18} /><span>${error}</span><button type="button" class="link" onClick=${retry}>Try again</button></div>`;
/** If one part of the app breaks, the others go on. It tries again by itself with new data or on another page. */
export function Safe({ when = [], quiet, children }) {
  const [error, retry] = useErrorBoundary((e) => console.error(e));
  const again = () => { if (!quiet) dropAnswers(); retry(); };
  useEffect(() => { if (error) again(); }, when);
  // The box goes away as a whole. Without it, Preact leaves the broken part standing.
  if (!error) return html`<div class="safe">${children}</div>`;
  return quiet ? null : html`<${Empty} icon="warn" title="This page can’t be shown right now" text=${`The rest of the app still works. What went wrong: ${error.message}`}><button type="button" class="button primary" onClick=${() => { refresh(); again(); }}>Try again</button><//>`;
}
export const Skeleton = ({ rows = 5, kind = 'row' }) => html`<div class=${`skeleton ${kind}`} aria-hidden="true">${Array.from({ length: rows }, (_, i) => html`<i key=${i} style=${`--i:${i}`} />`)}</div>`;

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const root = getComputedStyle(document.documentElement);
export const spring = (kind) => root.getPropertyValue(`--spring-${kind}`).trim() || 'ease-out';
/** Animates a list so that rows glide to their new place when the order changes. */
export function useGlide(ref, keys) {
  const old = useRef(new Map()), was = useRef(keys);
  // Where everything stands is noted every time, because rows also grow and shrink.
  useLayoutEffect(() => {
    const rows = ref.current?.querySelectorAll(':scope > [data-key]') || [], next = new Map(), moved = was.current !== keys;
    was.current = keys;
    // A list this long is only drawn where you look, so nothing in it glides.
    if (rows.length <= 200) for (const el of rows) {
      const top = el.offsetTop, from = old.current.get(el.dataset.key);
      next.set(el.dataset.key, top);
      if (moved && from !== undefined && from !== top && !calm()) el.animate([{ transform: `translateY(${from - top}px)` }, { transform: 'none' }], { duration: 520, easing: spring('soft') });
    }
    old.current = next;
  });
}
/** Lights a row up for a moment when something new arrives in it. */
export function useLit(ref, value) {
  const was = useRef(value);
  useEffect(() => {
    if (was.current === value) return;
    was.current = value;
    const el = ref.current;
    if (!el || calm() || el.getAttribute('aria-current')) return;
    const glow = getComputedStyle(el).getPropertyValue('--ai').trim() || '#1c70e6';
    el.animate([{ backgroundColor: `color-mix(in srgb, ${glow} 26%, transparent)` }, { backgroundColor: 'transparent' }], { duration: 1800, easing: 'ease-out' });
  }, [value]);
}
export const label = (ai) => NAME[ai];
export { call };
