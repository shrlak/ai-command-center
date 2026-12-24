// The floating widget: a tiny strip of black glass at the edge of the screen, only logos and numbers. Clicking it opens the card towards the middle.
import { useEffect, useLayoutEffect, useRef, useState } from '/lib/preact.js';
import { AIS } from './data.js';
import { Details, useClose, useGlance } from './island.js';
import { Gauge, Icon, Num, html } from './ui.js';

const RIM = 6, MOST = 3, LOW = 15;
/** How far the open card has to move up or down from the middle of the strip to stay on the screen. */
export function shiftFor(height, { y, top, bottom }) {
  const room = height / 2 + RIM;
  return Math.round(Math.max(top + room, Math.min(y, bottom - room)) - y);
}

const Mark = ({ ai }) => html`<span class="strip-logo" data-ai=${ai} />`;
/** A logo with its number. When it needs attention, the number stands in a filled field, so it doesn't take colour to see it. */
const Item = ({ value, alert, children }) => html`<span class="strip-item" data-alert=${alert || null}>${children}<b class="num">${value == null ? '–' : html`<${Num} value=${value} />`}</b></span>`;

/** The session in progress: its logo in a ring that fills with the steps, or with light running around it. */
function Now({ s, waiting }) {
  const ais = s?.kind === 'group' && s.providers.length !== 1 ? (s.providers.length ? s.providers : AIS).slice(0, 3) : null;
  if (s) return html`<span class="strip-now" key=${s.id}><${Gauge} ai="steps" left=${s.tasks ? (s.tasks.done / s.tasks.total) * 100 : null} size=${20} stroke=${1.75} busy=${!s.tasks}>
    ${ais ? html`<span class="strip-dots" data-n=${ais.length}>${ais.map((a) => html`<i key=${a} data-ai=${a} />`)}</span>` : html`<${Mark} ai=${s.providers[0]} />`}<//></span>`;
  if (waiting) return html`<span class="strip-now" key="waiting"><b class="strip-badge num" data-long=${waiting > 99}>${waiting > 99 ? '99+' : waiting}</b></span>`;
  return html`<span class="strip-now" key="idle"><${Icon} name="check" size=${16} stroke-width="2.600" /></span>`;
}

export function Strip({ live, onOpen, onSize, place }) {
  const [open, setOpen] = useState(false), [size, setSize] = useState(null);
  const [below, setBelow] = useState(false); // is there more further down in the card?
  const box = useRef(), small = useRef(), card = useRef(), since = useRef(0);
  const look = () => { const c = card.current; setBelow(c.scrollHeight - c.clientHeight - c.scrollTop > 4); };
  const hideTitles = !live.ui.widgetTitles;
  const g = useGlance(live, { hold: open, hideTitles }), { mac, level } = g;
  useLayoutEffect(() => {
    const measure = () => {
      const a = small.current, b = card.current;
      onSize?.({ width: a.offsetWidth, height: a.offsetHeight });
      setSize({ small: [a.offsetWidth, a.offsetHeight], card: [b.offsetWidth, b.offsetHeight + (b.offsetHeight % 2)] }); // even, so that half of it is a whole pixel
    };
    measure();
    const o = new ResizeObserver(measure); o.observe(small.current); o.observe(card.current);
    return () => o.disconnect();
  }, []);
  useLayoutEffect(look);
  useClose(open, box, () => setOpen(false));
  useEffect(() => {
    // It closes a moment after the pointer has gone. A pointer that rests beside a small card doesn't count as gone.
    if (!open) return;
    let t = null;
    const go = () => { t ??= setTimeout(() => setOpen(false), 700); }, move = (e) => { if (box.current.contains(e.target)) { clearTimeout(t); t = null; } else go(); };
    document.addEventListener('pointermove', move); document.addEventListener('pointerleave', go);
    return () => { clearTimeout(t); document.removeEventListener('pointermove', move); document.removeEventListener('pointerleave', go); };
  }, [open]);
  const [w, h] = size?.[open ? 'card' : 'small'] || [0, 0], shift = open ? shiftFor(h, place) : 0;
  const high = level && level !== 'normal';
  // The second half of a double click lands on the card, and nobody meant to press what appeared there.
  const pick = (to) => { if (Date.now() - since.current < 450) return; setOpen(false); onOpen(to); };
  const show = () => { since.current = Date.now(); setOpen(true); };
  // The strip is small, so a little room around it counts as well.
  return html`${!open && html`<div class="strip-near" style=${`left:${place.x}px;top:${place.y}px;width:${w + 12}px;height:${h + 12}px`} onClick=${show} />`}<div class="strip slab" ref=${box} data-open=${open} data-side=${place.side} style=${`--x:${place.x}px;--y:${place.y}px;--shift:${shift}px;width:${w}px;height:${h}px`}>
    <button type="button" class="strip-small" ref=${small} aria-expanded=${open} tabindex=${open ? -1 : 0} onClick=${show}>
      <span class="sr">Status: ${g.summary}</span><span class="strip-items" aria-hidden="true"><${Now} s=${g.current} waiting=${g.waiting} />
      ${AIS.map((a) => { const v = g.left(a)?.left; return html`<${Item} key=${a} value=${v} alert=${v < LOW && 'low'}><${Mark} ai=${a} /><//>`; })}
      ${mac && html`<${Item} value=${g.usedShare} alert=${high && level}><${Icon} name=${high ? 'warn' : 'chip'} size=${high ? 14 : 15} stroke-width=${high ? 2.2 : 1.9} /><//>`}</span>
    </button>
    <div class="strip-card" ref=${card} inert=${!open} role="group" aria-label="Status" data-below=${below} onScroll=${look} style=${`max-height:${place.bottom - place.top - RIM * 2}px`}><${Details} live=${live} g=${g} most=${MOST} hideTitles=${hideTitles} pick=${pick} /></div>
  </div>`;
}
