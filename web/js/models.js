// The menu with an AI's models, right where you write, as in the apps of Claude, ChatGPT and Gemini:
// the models with a line on what each is good for, how much it thinks, and the older ones one step further.
import { useLayoutEffect, useRef, useState } from '/lib/preact.js';
import { NAME, aiOf, list as words, when } from './data.js';
import { Avatar, Icon, Segments, calm, html, spring } from './ui.js';
import { find, next, readable } from './pick.js';

const THINKING = { claude: 'Effort', chatgpt: 'Thinking', gemini: 'Thinking level', grok: 'Effort', muse: 'Effort' };
const HINT = { claude: 'Higher effort is more thorough, but reaches your limits faster.' };
const GAP = 8, BESIDE = 252; // what a list beside the menu needs
const said = (now) => [now.name || 'Usual model', now.levelName].filter(Boolean).join(' ');
const soon = (fn) => setTimeout(fn, calm() ? 0 : 190); // long enough to see the check mark arrive

/** Everything one AI's menu shows. on: what answers next. pick: what a row stands for. */
function rowsOf({ ai, list, limits, picked, noted, now }) {
  const cur = list.find((m) => m.id === now.model), levels = cur?.levels || [];
  // A level other than the recommended one was a choice, so another model starts with it too, if it has it.
  const own = cur && now.level !== cur.level ? now.level : null;
  const empty = limits.filter((l) => l.left === 0 && !l.expired && l.label.startsWith('Weekly, '));
  const row = (m) => {
    const out = empty.find((l) => m.name.toLowerCase().startsWith(l.label.slice(8).toLowerCase()));
    return { key: m.id, name: m.name, text: out ? `Limit used up${out.resetsAt ? ` until ${when(out.resetsAt)}` : ''}` : m.text, warn: !!out, on: m === cur, pick: { model: m.id, level: m.levels?.some((l) => l.id === own) ? own : '' } };
  };
  const older = list.some((m) => !m.more) ? list.filter((m) => m.more) : [], main = list.filter((m) => !older.includes(m)).map(row);
  // Claude Code goes on with any model that a chat was written with, so that one has a row too.
  const lone = !now.model ? now.real : ai === 'claude' && noted?.model && !find(list, noted.model) ? noted.model : null;
  if (lone && list.length) main.push({ key: lone, name: readable(lone), text: `Not on ${NAME[ai]}’s list right now`, on: !now.model, pick: { model: noted?.model === lone ? '' : lone, level: '' } });
  return {
    main,
    steps: [levels.length > 0 && { key: 'level', side: 'level', name: THINKING[ai], value: now.levelName }, older.length > 0 && { key: 'more', side: 'more', name: 'More models', value: cur?.more ? cur.name : '' }].filter(Boolean),
    level: levels.map((l) => ({ key: l.id, name: l.name, text: l.text, tag: l.id === cur.level && 'Default', on: l.id === now.level, pick: { model: picked?.model || '', level: l.id } })),
    more: older.map(row),
  };
}

/** One list of choices. The light behind the rows follows the pointer and the arrow keys. reach: the row that gets the focus right away. */
function Menu({ label, rows, steps = [], hint, side, back, way, reach, onRow, onHover }) {
  const box = useRef(), glow = useRef(), typed = useRef({ text: '', at: 0 }).current;
  const all = [...rows, ...steps], start = rows.find((r) => r.on) || steps.find((r) => r.side === 'more' && r.value) || all[0];
  const at = (key) => box.current.querySelector(`[data-key="${CSS.escape(key)}"]`);
  useLayoutEffect(() => { if (reach) (at(reach === true ? start?.key || '' : reach) || box.current).focus({ preventScroll: true }); }, []);
  const light = (el) => {
    const g = glow.current, dark = g?.style.opacity !== '1';
    if (!g) return; // the menu is on its way out
    if (!el) { g.style.opacity = '0'; return; }
    if (dark) g.style.transition = 'none';
    g.style.transform = `translateY(${el.offsetTop}px)`; g.style.height = `${el.offsetHeight}px`;
    if (dark) { g.getBoundingClientRect(); g.style.transition = ''; }
    g.style.opacity = '1';
  };
  const key = (e) => {
    const els = [...box.current.querySelectorAll('[role^="menuitem"]')], i = els.indexOf(document.activeElement), n = els.length;
    const row = all.find((r) => r.key === els[i]?.dataset.key), to = { ArrowDown: (i + 1) % n, ArrowUp: (Math.max(i, 0) - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
    if (to != null) { e.preventDefault(); els[to]?.focus(); } else if (e.key === 'ArrowRight' && row?.side) { e.preventDefault(); onRow(row, true); } else if (e.key === 'ArrowLeft' && back) { e.preventDefault(); back(); } else if (e.key.length === 1 && e.key !== ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      typed.text = (e.timeStamp - typed.at < 600 ? typed.text : '') + e.key.toLowerCase(); typed.at = e.timeStamp;
      const from = typed.text.length > 1 ? Math.max(i, 0) : i + 1;
      [...els.slice(from), ...els.slice(0, from)].find((x) => x.textContent.trim().toLowerCase().startsWith(typed.text))?.focus();
    }
  };
  const over = (e, el, row) => { if (e.pointerType !== 'mouse') return; if (document.activeElement !== el) el.focus({ preventScroll: true }); onHover?.(e, row); };
  const draw = (r) => html`<button type="button" key=${r.key} data-key=${r.key} role=${r.side ? 'menuitem' : 'menuitemradio'} aria-checked=${r.side ? null : !!r.on} aria-haspopup=${r.side ? 'menu' : null} aria-expanded=${r.side ? side === r.side : null} tabindex=${r === start ? 0 : -1} onPointerMove=${(e) => over(e, e.currentTarget, r)} onClick=${(e) => onRow(r, e.detail === 0)}>
    <span class="choice"><b>${r.name}</b>${r.tag && html` <em>${r.tag}</em>`}${r.text && html` <small data-warn=${!!r.warn}>${r.text}</small>`}</span>${r.side ? html`<span class="choice-value">${r.value}</span><${Icon} name="right" size=${15} />` : r.on && html`<svg class="tick" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path pathLength="1" d="M5 12.800l4.600 4.500L19 7.500" /></svg>`}</button>`;
  return html`<div class="menu" role="menu" aria-label=${label} tabindex="-1" ref=${box} data-way=${way} onKeyDown=${key} onFocusCapture=${(e) => light(e.target.closest('[role^="menuitem"]'))} onBlurCapture=${() => light(null)} onPointerLeave=${() => { if (box.current.contains(document.activeElement)) box.current.focus({ preventScroll: true }); }}>
    <i class="menu-glow" ref=${glow} />
    ${way === 'in' && html`<button type="button" class="menu-back" role="menuitem" tabindex="-1" onPointerMove=${(e) => over(e, e.currentTarget, {})} onClick=${back}><${Icon} name="left" size=${15} /><b>${label}</b></button>`}
    ${rows.map(draw)}${rows.length > 0 && steps.length > 0 && html`<hr />`}${steps.map(draw)}
    ${hint && html`<p class="menu-hint" role="presentation">${hint}</p>`}</div>`;
}

let lastAi = null; // In a group, the menu opens with the AI you changed last.

/** The open menu. It springs from its button, on top of everything, and closes with Escape or a click elsewhere. */
function Open({ button, all, onPick, running, byKey, shut, onGone }) {
  const el = useRef(), card = useRef(), beside = useRef(), gone = useRef(false), was = useRef({ height: 0, side: null }).current, hover = useRef({ x: 0, timer: 0 }).current;
  const [ai, setAi] = useState(lastAi), [where, setWhere] = useState(null), [side, setSide] = useState(null);
  const many = all.length > 1, one = all.find((x) => x.ai === ai) || all[0], lists = rowsOf(one);
  const place = () => {
    const r = button.current?.getBoundingClientRect(), w = el.current?.offsetWidth;
    if (!r || !w) return;
    const above = r.top - 2 * GAP, below = innerHeight - r.bottom - 2 * GAP, left = Math.max(GAP, Math.min(r.right - w, innerWidth - w - GAP));
    setWhere((x) => { const up = x ? x.up : below < 380 && above > below; return { up, left, right: left + w, y: up ? innerHeight - r.top + GAP : r.bottom + GAP, max: up ? above : below, from: r.right - left - 26 }; });
  };
  /** back: the focus returns, to the text if you use the mouse, or to the button if you use the keys. */
  const close = (back) => {
    if (gone.current || !el.current) return;
    gone.current = true; clearTimeout(hover.timer);
    if (back) ((!byKey.current && button.current.closest('.composer')?.querySelector('textarea')) || button.current).focus({ preventScroll: true });
    el.current.inert = true; // so that Tab goes on behind it
    if (calm()) onGone(); else for (const c of [beside.current, card.current]) c && (c.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.97)' }], { duration: 120, easing: 'ease-in', fill: 'forwards' }).onfinish = c === card.current ? onGone : null);
  };
  shut.current = close;
  useLayoutEffect(() => {
    el.current.showPopover?.(); place();
    const out = (e) => { if (!el.current?.contains(e.target) && !button.current?.contains(e.target)) shut.current(); };
    const move = (e) => { if (e.type === 'resize' || !el.current?.contains(e.target)) place(); };
    addEventListener('pointerdown', out, true); addEventListener('resize', move); addEventListener('scroll', move, true);
    return () => { clearTimeout(hover.timer); removeEventListener('pointerdown', out, true); removeEventListener('resize', move); removeEventListener('scroll', move, true); };
  }, []);
  useLayoutEffect(() => {
    if (!where) return;
    // The card itself, not what's around it: otherwise the blur behind it would only start once it stands still.
    if (!calm()) card.current.animate([{ transform: 'scale(.88)', opacity: 0 }, { opacity: 1, offset: 0.3 }, { transform: 'none', opacity: 1 }], { duration: 440, easing: spring('soft') });
    (card.current.querySelector('.menu [tabindex="0"]') || card.current.querySelector('button'))?.focus({ preventScroll: true });
  }, [!!where]);

  // Where there's no room beside the menu, the other list takes its place, with a way back.
  const inside = side?.at === 'over' && lists[side.name].length ? side.name : null, aside = side && side.at !== 'over' && lists[side.name].length ? side.name : null;
  useLayoutEffect(() => {
    const c = card.current, h = c.offsetHeight;
    if (was.height && Math.abs(was.height - h) > 1 && !calm()) c.animate([{ height: `${was.height}px`, overflow: 'hidden' }, { height: `${h}px`, overflow: 'hidden' }], { duration: 380, easing: spring('soft') });
    was.height = h;
  }, [!!where, one.ai, inside, lists.main.length, lists.steps.length]);
  useLayoutEffect(() => {
    const b = beside.current;
    if (!b || where.up) return;
    const from = card.current.querySelector(`[data-key="${aside}"]`).getBoundingClientRect().top - el.current.getBoundingClientRect().top - 6;
    b.style.top = `${Math.max(0, Math.min(from, innerHeight - where.y - b.offsetHeight - GAP))}px`;
  }, [aside, one.ai]);

  const room = () => (innerWidth - where.right >= BESIDE + GAP ? 'right' : where.left >= BESIDE + GAP ? 'left' : 'over');
  const enter = (name, into) => { clearTimeout(hover.timer); if (side?.name === name && beside.current) { if (into) beside.current.querySelector('[tabindex="0"]')?.focus({ preventScroll: true }); } else setSide({ name, at: room(), into }); };
  const leave = () => { clearTimeout(hover.timer); was.side = side.name; if (aside) card.current.querySelector(`[data-key="${aside}"]`)?.focus({ preventScroll: true }); setSide(null); };
  const choose = (r, byKeys) => {
    if (r.side) { enter(r.side, byKeys); return; }
    if (!r.on) { lastAi = one.ai; onPick(one.ai, r.pick); }
    if (!many) soon(() => close(true)); else if (inside) soon(leave);
  };
  // On the way to the list beside it, the pointer may cross other rows without closing it.
  const drift = (e, r) => {
    const dx = e.clientX - hover.x, name = r.side || null; hover.x = e.clientX;
    clearTimeout(hover.timer);
    if (name === (aside || null) || (!aside && room() === 'over')) return;
    hover.timer = setTimeout(() => (name ? enter(name) : setSide(null)), aside && (side.at === 'right' ? dx > 0 : dx < 0) ? 320 : 110);
  };
  const key = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (inside || beside.current?.contains(document.activeElement)) leave(); else close(true); }
    if (e.key === 'Tab' && document.activeElement?.closest('.menu') && !(many && e.shiftKey)) { byKey.current = true; close(true); }
  };
  const menu = (name, more) => html`<${Menu} key=${`${one.ai}-${name}`} label=${name === 'level' ? THINKING[one.ai] : 'More models'} rows=${lists[name]} hint=${name === 'level' && HINT[one.ai]} back=${leave} onRow=${choose} ...${more} />`;
  return html`<div class="model-pop" popover="manual" ref=${el} data-ai=${one.ai} role=${many ? 'dialog' : null} aria-label=${many ? 'Models' : null} data-up=${where?.up} style=${where ? `left:${where.left}px;${where.up ? 'bottom' : 'top'}:${where.y}px;--max:${where.max}px;--at:${where.from}px ${where.up ? '100%' : '0'}` : 'visibility:hidden'}
    onKeyDown=${key} onBlurCapture=${(e) => { const t = e.relatedTarget; if (t && !el.current.contains(t) && !button.current.contains(t)) close(); }}>
    <div class="menu-card" ref=${card} onPointerLeave=${() => clearTimeout(hover.timer)}>
      ${many && html`<${Segments} label="Whose model" value=${one.ai} onChange=${(v) => { lastAi = v; was.side = null; setSide(null); setAi(v); }} options=${all.map((x) => ({ value: x.ai, label: NAME[x.ai], ai: x.ai }))} />`}
      ${inside ? menu(inside, { way: 'in', reach: true }) : one.list.length ? html`<${Menu} key=${`${one.ai}-main`} label=${`Model of ${NAME[one.ai]}`} rows=${lists.main} steps=${lists.steps} side=${aside} way=${was.side && !aside ? 'back' : null} reach=${!aside && was.side} hint=${running && 'Counts from the next reply.'} onRow=${choose} onHover=${drift} />`
        : html`<p class="menu-hint">${NAME[one.ai]}’s models show up here once it’s set up. <a class="link" href="#/settings/ais">Open settings</a></p>`}</div>
    ${aside && html`<div class="menu-card menu-beside" data-at=${side.at} ref=${beside} onPointerEnter=${() => clearTimeout(hover.timer)}>${menu(aside, { reach: side.into })}</div>`}</div>`;
}

/**
 * The button that says which model answers next, and its menu.
 * who: one AI, or everybody in a group, each { ai, picked, noted }. onPick(ai, { model, level }).
 * field: as one of the fields of a form. face: with the AI's logo.
 */
export function Models({ who, state, onPick, field, face, running }) {
  const button = useRef(), shut = useRef(null), byKey = useRef(false), old = useRef({}).current;
  const [open, setOpen] = useState(false);
  const all = who.map((w) => { const p = aiOf(state, w.ai), list = p?.status.models || []; return { ...w, list, limits: p?.limits || [], now: next(w.ai, list, w.picked, w.noted) }; });
  const [one] = all, many = all.length > 1, label = many ? 'Models' : said(one.now);
  if (old.label !== label) { old.fresh = !!old.label; old.label = label; }
  // The button grows and shrinks along with its text.
  useLayoutEffect(() => {
    const b = button.current, w = b?.offsetWidth;
    if (old.fresh && old.width && w && old.width !== w && !calm()) b.animate([{ width: `${old.width}px` }, { width: `${w}px` }], { duration: 420, easing: spring('soft') });
    old.width = w;
  }, [label]);
  if (!many && !one.list.length && !field) return null;
  const about = many ? `Models: ${words(all.map((x) => `${NAME[x.ai]} with ${said(x.now)}`))}` : `Model of ${NAME[one.ai]}: ${label}`;
  const flip = (keys) => { byKey.current = keys; if (open) shut.current?.(true); else setOpen(true); };
  return html`<button type="button" class=${`model-button${field ? ' field' : ''}`} ref=${button} disabled=${!many && !one.list.length} aria-haspopup=${many ? 'dialog' : 'menu'} aria-expanded=${open} aria-label=${about} title=${about} onClick=${(e) => flip(e.detail === 0)} onKeyDown=${(e) => { if (!open && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); flip(true); } }}>
      ${(many || face) && html`<span class="faces">${all.map((x) => html`<${Avatar} key=${x.ai} ai=${x.ai} size=${many ? 20 : 22} />`)}</span>`}
      <span class="model-label" key=${label} data-fresh=${old.fresh}>${many ? label : html`${one.now.name || 'Usual model'}${one.now.levelName && html` <em>${one.now.levelName}</em>`}`}</span>${!field && html`<${Icon} name="down" size=${14} stroke-width="2" />`}</button>
    ${open && html`<${Open} button=${button} all=${all} onPick=${onPick} running=${running} byKey=${byKey} shut=${shut} onGone=${() => setOpen(false)} />`}`;
}
