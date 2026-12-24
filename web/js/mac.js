// This computer's memory and network: a dial on Home, a page under Usage.
import { LEVEL, gb, speed, useSystem } from './data.js';
import { Icon, Trace, html } from './ui.js';

const SPAN = 5 * 60_000;
const series = (history, key) => history.map((p) => ({ at: p.at, v: p[key] }));
const Level = ({ level, words = 'Pressure ' }) => html`<span class="level" data-level=${level}>${level && level !== 'normal' && html`<${Icon} name="warn" size=${15} />`}${level ? `${words}${LEVEL[level]}` : ''}</span>`;
export const Flow = ({ n, size = 14 }) => html`<span class="flow num"><span><${Icon} name="fall" size=${size} stroke-width="2.2" /><span class="sr">Download </span>${speed(n?.down)}</span><span><${Icon} name="up" size=${size} stroke-width="2.2" /><span class="sr">Upload </span>${speed(n?.up)}</span></span>`;

export function MacDial() {
  const { now, history, name } = useSystem(), m = now?.memory, n = now?.network;
  return html`<a class="dial mac" data-ai="mac" data-level=${m?.level} href="#/usage/mac">
    <span class="spread"><b>${name}</b><${Level} level=${m?.level} /></span>
    <${Trace} points=${series(history, 'pressure')} span=${SPAN} height=${58} />
    <span class="dial-foot"><span class="spread"><span>Memory</span><span class="num">${m ? `${gb(m.used)} of ${Math.round(m.total / 2 ** 30)} GB used` : ''}</span></span><${Flow} n=${n} /></span></a>`;
}

const PARTS = [['app', 'Apps'], ['wired', 'System'], ['compressed', 'Compressed'], ['cached', 'Cached files']];
const MEANS = { normal: 'Your Mac has room for what you’re doing.', warning: 'Your Mac is making room by compressing memory. Closing apps you don’t need helps.', critical: 'Your Mac is short on memory. Close something big, or things will slow down.' };

export function Mac() {
  const { now, history, name } = useSystem(), m = now?.memory, n = now?.network;
  const parts = m && m.app != null ? PARTS.map(([k, label]) => [k, label, m[k] || 0]) : m ? [['app', 'Used', m.used], ['cached', 'Cached files', m.cached || 0]] : [];
  const free = m ? Math.max(0, m.total - parts.reduce((s, [, , v]) => s + v, 0)) : 0;
  const top = Math.max(1e6, ...history.map((p) => Math.max(p.down || 0, p.up || 0)));
  if (!m && !n) return html`<section class="slab pc"><p class="quiet">Reading memory and network.</p></section>`;
  return html`<section class="slab pc" data-ai="mac" data-level=${m?.level} aria-label=${`${name}: memory and network`}>
    <div class="pc-half"><header class="pc-head"><h2>Memory pressure</h2><p class="big pc-state">${m?.level ? LEVEL[m.level].replace(/^./, (c) => c.toUpperCase()) : '–'}</p><p>${MEANS[m?.level] || ''}</p></header>
      <${Trace} points=${series(history, 'pressure')} span=${SPAN} height=${120} /><p class="spread ends"><span>5 minutes ago</span><span>Now</span></p>
      <h3>${m ? `${gb(m.used)} of ${Math.round(m.total / 2 ** 30)} GB used` : ''}</h3>
      <div class="parts" aria-hidden="true">${parts.map(([k, , v]) => html`<i key=${k} data-part=${k} style=${`flex-grow:${v / m.total}`} />`)}<i data-part="free" style=${`flex-grow:${free / (m?.total || 1)}`} /></div>
      <dl class="part-list">${[...parts, ['free', 'Free', free]].map(([k, label, v]) => html`<div key=${k}><dt><i data-part=${k} />${label}</dt><dd class="num">${gb(v)} GB</dd></div>`)}${m?.swap != null && html`<div><dt><i />Moved to disk (swap)</dt><dd class="num">${gb(m.swap)} GB</dd></div>`}</dl></div>
    <div class="pc-half"><header class="pc-head"><h2>Network</h2><p class="pc-net"><span><${Icon} name="fall" size=${19} stroke-width="2" /><span class="sr">Download</span><span class="big">${speed(n?.down).split(' ')[0]}<small>${speed(n?.down).split(' ')[1]}</small></span></span><span><${Icon} name="up" size=${19} stroke-width="2" /><span class="sr">Upload</span><span class="big">${speed(n?.up).split(' ')[0]}<small>${speed(n?.up).split(' ')[1]}</small></span></span></p><p>What this computer receives and sends right now, not the most your connection can do.</p></header>
      <div class="mirror" aria-hidden="true"><${Trace} points=${series(history, 'down')} max=${top} span=${SPAN} height=${176} /><${Trace} points=${series(history, 'up')} max=${top} span=${SPAN} height=${112} flip /><small>Down</small><small>Up</small></div><p class="spread ends"><span>5 minutes ago</span><span>Now</span></p></div></section>`;
}
