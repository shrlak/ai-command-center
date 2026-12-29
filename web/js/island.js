// The small black widget that is on every screen: what is being worked on, and how much of each plan is left.
import { useEffect, useLayoutEffect, useRef, useState } from '/lib/preact.js';
import { AIS, LEVEL, NAME, ending, gb, onDay, pace, plural, speed, useApi, useSystem, when, windowTitle } from './data.js';
import { Avatar, Bar, Dots, Gauge, GroupAvatar, Icon, Num, Trace, html } from './ui.js';
import { Flow } from './mac.js';

const TOPICS = ['live', 'chats', 'limits', 'rooms', 'room', 'room-message', 'settings'];
export const useLive = () => useApi('live', TOPICS).data;

export const Face = ({ s, size }) => (s.kind === 'group' ? html`<${GroupAvatar} ais=${s.providers.length ? s.providers : AIS} size=${size} />` : html`<${Avatar} ai=${s.providers[0]} size=${size} />`);

/** The AIs whose limits are shown: the first three, and Grok once its limit is known. */
export const plansOf = (live) => Object.keys(live?.limits || {});
/** Is the week what will stop you first, or the only limit there is? Then its number stands for the plan. */
const isWeek = (l) => !!l.long && l.now.label === l.long.label;
/** What there is to show right now, in numbers and in one sentence for screen readers. */
export function useGlance(live, { hold, hideTitles } = {}) {
  const [turn, setTurn] = useState(0);
  const pc = useSystem(), mac = live?.ui.widgetMac !== false && pc.now?.memory ? pc.now : null;
  const usedShare = mac ? Math.round((mac.memory.used / mac.memory.total) * 100) : 0, level = mac?.memory.level;
  const sessions = live?.sessions || [], waiting = live?.waiting || 0;
  // One activity at a time, moving on every few seconds, as Live Activities do.
  useEffect(() => { if (sessions.length < 2 || hold) return; const t = setInterval(() => setTurn((n) => n + 1), 6000); return () => clearInterval(t); }, [sessions.length, hold]);
  const left = (ai) => live?.limits[ai]?.now;
  const title = (s) => (hideTitles ? (s.kind === 'group' ? 'Group chat' : `${NAME[s.providers[0]]} chat`) : s.title);
  const summary = !live ? 'Loading' : `${live.working ? `${live.working} working` : 'Nothing running'}, ${waiting ? plural(waiting, 'new reply', 'new replies') : 'nothing new'}. ${plansOf(live).map((a) => (left(a) ? `${NAME[a]} ${left(a).left}% left${isWeek(live.limits[a]) ? ' this week' : ''}` : `${NAME[a]} not known`)).join(', ')}.${mac ? ` Memory ${usedShare}% used${level && level !== 'normal' ? `, pressure ${LEVEL[level]}` : ''}.` : ''}`;
  return { sessions, waiting, current: sessions[turn % Math.max(1, sessions.length)], busy: new Set(sessions.flatMap((s) => s.providers)), left, title, mac, usedShare, level, summary, name: pc.name, history: pc.history };
}

/** Closes the opened card with Escape or a click somewhere else. */
export function useClose(open, box, close) {
  useLayoutEffect(() => {
    if (!open) return;
    const out = (e) => { if (!box.current?.contains(e.target)) close(); };
    const esc = (e) => { if (e.key === 'Escape') { close(); box.current?.querySelector('[aria-expanded]').focus(); } };
    addEventListener('pointerdown', out); addEventListener('keydown', esc);
    return () => { removeEventListener('pointerdown', out); removeEventListener('keydown', esc); };
  }, [open]);
}

/** The opened card: every session, what waits for you, each plan, and this computer. */
export function Details({ live, g, hideTitles, pick, most = Infinity }) {
  const { sessions, waiting, busy, title, mac, level, name, history } = g, more = sessions.length - most;
  return html`<h2>${sessions.length ? 'Working now' : waiting ? 'Waiting for you' : 'All caught up'}</h2>
      ${sessions.slice(0, most).map((s) => html`<button type="button" class="island-row" key=${s.id} onClick=${() => pick(s.kind === 'group' ? `#/groups/${s.id}` : `#/chats/${encodeURIComponent(s.id)}`)}>
        <${Face} s=${s} size=${34} /><span class="island-text"><b>${title(s)}</b><small>${s.tasks ? `${s.tasks.done} of ${s.tasks.total} steps done` : s.kind === 'group' ? s.detail : s.detail && !hideTitles ? `In ${s.detail}` : 'Working'}</small>${s.tasks && html`<${Bar} ai=${s.providers[0]} left=${(s.tasks.done / s.tasks.total) * 100} />`}</span>
        ${!s.tasks && html`<${Dots} ai=${s.providers[0] || 'claude'} />`}</button>`)}
      ${more > 0 && html`<button type="button" class="island-row" onClick=${() => pick('#/chats?show=working')}><span class="island-badge num" data-quiet="true">${more}</span><span class="island-text"><b>More working right now</b></span><${Icon} name="right" size=${16} /></button>`}
      ${waiting > 0 && html`<button type="button" class="island-row" onClick=${() => pick('#/chats?show=waiting')}><span class="island-badge num">${waiting}</span><span class="island-text"><b>${waiting === 1 ? 'New reply' : 'New replies'}</b></span><${Icon} name="right" size=${16} /></button>`}
      <div class="island-plans" data-n=${plansOf(live).length}>${plansOf(live).map((a) => { const l = live.limits[a]; return html`<button type="button" key=${a} onClick=${() => pick(`#/usage/${a}`)}>
        <${Gauge} ai=${a} left=${l.now?.left} size=${62} busy=${busy.has(a)} /><b>${NAME[a]}</b>
        ${l.now ? html`<span class="island-num"><${Num} value=${l.now.left} /><small>%</small></span><small>${l.now.resetsAt ? `until ${(isWeek(l) ? onDay : when)(l.now.resetsAt)}` : 'left'}</small>${l.short && l.long && html`<small class="num">${isWeek(l) ? `${windowTitle(l.short.label)} ${l.short.left}%` : `Week ${l.long.left}%`}</small>`}` : html`<small>Not known yet</small>`}</button>`; })}</div>
      ${plansOf(live).filter((a) => ending(live.limits[a])).slice(0, 2).map((a) => { const w = ending(live.limits[a]); return html`<button type="button" class="island-row island-pace" key=${`pace-${a}`} onClick=${() => pick(`#/usage/${a}`)}><${Icon} name="clock" size=${17} /><span class="island-text"><small>${NAME[a]}, ${windowTitle(w.label) === 'Weekly' ? 'week' : windowTitle(w.label)}: ${pace(w).replace(/^At/, 'at')}</small></span></button>`; })}
      ${mac && html`<button type="button" class="island-row island-pc" data-ai="mac" data-level=${level} onClick=${() => pick('#/usage/mac')}><span class="island-text"><b>${name}</b><small class="num">${gb(mac.memory.used)} of ${Math.round(mac.memory.total / 2 ** 30)} GB used</small><${Flow} n=${mac.network} size=${13} /></span><span class="island-pressure"><${Trace} points=${history.map((p) => ({ at: p.at, v: p.pressure }))} height=${40} />${level && html`<small>Pressure ${LEVEL[level]}</small>`}</span></button>`}`;
}

/** The capsule in the corner of every tab. */
export function Island({ live, onOpen, hideTitles }) {
  const [open, setOpen] = useState(false), [size, setSize] = useState(null);
  const box = useRef(), small = useRef(), large = useRef();
  const g = useGlance(live, { hold: open, hideTitles }), { current, waiting, mac, level, left } = g;
  useLayoutEffect(() => {
    const measure = () => { const el = open ? large.current : small.current; if (el) setSize({ width: el.offsetWidth, height: el.offsetHeight }); };
    measure();
    const o = new ResizeObserver(measure); o.observe(small.current); if (large.current) o.observe(large.current);
    return () => o.disconnect();
  }, [open, !!live, !!mac]);
  useClose(open, box, () => setOpen(false));
  return html`<div class="island slab" ref=${box} data-open=${open} style=${size ? `width:${size.width}px;height:${size.height}px` : ''}>
    <button type="button" class="island-small" ref=${small} aria-expanded=${open} tabindex=${open ? -1 : 0} onClick=${() => setOpen(true)}>
      <span class="sr">Status: ${g.summary}</span>${live && html`<span class="island-now" aria-hidden="true" key=${current ? `${current.id}${current.title}` : waiting ? 'waiting' : 'idle'}>
        ${current ? html`<${Face} s=${current} size=${24} /><span class="island-title">${g.title(current)}</span>${current.tasks ? html`<span class="island-count num">${current.tasks.done}/${current.tasks.total}</span>` : html`<${Dots} ai=${current.providers[0] || 'claude'} />`}`
          : waiting ? html`<span class="island-dot" /><span class="island-title">${plural(waiting, 'new reply', 'new replies')}</span>`
          : html`<${Icon} name="check" size=${16} /><span class="island-title">All caught up</span>`}</span>
      <span class="island-left" aria-hidden="true">${plansOf(live).map((a) => html`<span key=${a}><${Gauge} ai=${a} left=${left(a)?.left} size=${25} stroke=${2.7} busy=${g.busy.has(a)} /><b class="num">${left(a) ? html`<${Num} value=${`${left(a).left}%`} />` : '–'}</b></span>`)}</span>
      ${mac && html`<span class="island-mac" aria-hidden="true" data-ai="mac" data-level=${level}><${Icon} name=${level && level !== 'normal' ? 'warn' : 'chip'} size=${17} /><b class="num">${g.usedShare}%</b><${Icon} name="fall" size=${12} stroke-width="2.6" /><b class="num island-speed">${speed(mac.network?.down)}</b></span>`}`}
    </button>
    ${live && html`<div class="island-large" ref=${large} inert=${!open} role="group" aria-label="Status"><${Details} live=${live} g=${g} hideTitles=${hideTitles} pick=${(to) => { setOpen(false); onOpen(to); }} /></div>`}
  </div>`;
}
