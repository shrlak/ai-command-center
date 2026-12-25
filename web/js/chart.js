import { useMemo, useRef, useState } from '/lib/preact.js';
import { AIS, NAME, dayTitle, short } from './data.js';
import { html } from './ui.js';

const nice = (max) => { if (!max) return 1000; const p = 10 ** Math.floor(Math.log10(max)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= max); };
const at = (day) => new Date(`${day}T12:00:00`).getTime();
const letter = new Intl.DateTimeFormat(undefined, { weekday: 'narrow' }), num = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

/** One bar per day, stacked by AI, the way Screen Time shows a week. */
export function DayChart({ days, height = 200, only }) {
  const [hover, setHover] = useState(null);
  const box = useRef();
  const ais = only ? [only] : AIS;
  const total = (d) => ais.reduce((s, a) => s + (d[a] || 0), 0);
  const top = useMemo(() => nice(Math.max(...days.map(total))), [days, only]);
  const any = days.some(total);
  const move = (e) => { const i = [...e.currentTarget.querySelectorAll('.day')].indexOf(document.activeElement); const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; e.preventDefault(); e.currentTarget.querySelectorAll('.day')[Math.max(0, Math.min(days.length - 1, i + d))].focus(); };
  if (!any) return html`<p class="quiet">No tokens counted in this period yet. The coding tools and group chats are counted as you use them.</p>`;
  const h = hover == null ? null : days[hover];
  return html`<figure class="chart" ref=${box}>
    <div class="plot" style=${`height:${height}px`} onKeyDown=${move} onPointerLeave=${() => setHover(null)}>
      ${[1, 0.5].map((f) => html`<span class="grid" key=${f} style=${`bottom:${f * 100}%`}><small class="num">${short(top * f)}</small></span>`)}
      <div class="days" role="list" aria-label="Tokens per day">${days.map((d, i) => html`<div role="listitem" class="day" key=${d.day} tabindex=${i === days.length - 1 ? 0 : -1} data-on=${hover === i} aria-label=${`${dayTitle(at(d.day))}: ${total(d) ? ais.filter((a) => d[a]).map((a) => `${NAME[a]} ${short(d[a])}`).join(', ') : 'nothing'}`} onPointerEnter=${() => setHover(i)} onFocus=${() => setHover(i)} onBlur=${() => setHover(null)}>
        <span class="stack" style=${`--i:${i}`}>${ais.filter((a) => d[a]).map((a) => html`<i key=${a} data-ai=${a} style=${`height:max(2px, ${(d[a] / top) * height - 2}px)`} />`)}</span></div>`)}</div>
      ${h && html`<div class="tip slab" role="presentation" style=${`left:${((hover + 0.5) / days.length) * 100}%`} data-side=${hover > days.length * 0.7 ? 'left' : hover < days.length * 0.3 ? 'right' : 'mid'}><b>${dayTitle(at(h.day))}</b>${ais.map((a) => html`<span key=${a}><i data-ai=${a} />${NAME[a]}<em class="num">${short(h[a] || 0)}</em></span>`)}</div>`}
    </div>
    <div class="axis" aria-hidden="true">${days.map((d, i) => html`<small key=${d.day}>${days.length <= 14 ? letter.format(at(d.day)) : i % 7 === 0 ? num.format(at(d.day)) : ''}</small>`)}</div>
    ${ais.length > 1 && html`<figcaption>${ais.map((a) => html`<span key=${a}><i data-ai=${a} />${NAME[a]}</span>`)}</figcaption>`}</figure>`;
}
export function DayTable({ days, only }) {
  const ais = only ? [only] : AIS;
  return html`<div class="scroll"><table class="table"><thead><tr><th scope="col">Day</th>${ais.map((a) => html`<th scope="col" class="r" key=${a}>${NAME[a]}</th>`)}${ais.length > 1 && html`<th scope="col" class="r">Total</th>`}</tr></thead>
    <tbody>${[...days].reverse().map((d) => html`<tr key=${d.day}><th scope="row">${num.format(at(d.day))}</th>${ais.map((a) => html`<td class="r num" key=${a}>${(d[a] || 0).toLocaleString()}</td>`)}${ais.length > 1 && html`<td class="r num">${ais.reduce((s, a) => s + (d[a] || 0), 0).toLocaleString()}</td>`}</tr>`)}</tbody></table></div>`;
}
