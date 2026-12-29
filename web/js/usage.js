import { useState } from '/lib/preact.js';
import { AIS, NAME, SITE, SOURCE, ago, call, go, pace, plural, short, since, useApi, useSystem, when, windowTitle } from './data.js';
import { Avatar, Bar, Failed, Gauge, Icon, Num, Segments, html, toast } from './ui.js';
import { DayChart, DayTable } from './chart.js';
import { Mac } from './mac.js';
import { find, levelName, readable } from './pick.js';

const money = (n) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: n % 1 ? 2 : 0 }).format(n);
function renewal(day) { const d = new Date(); const at = (y, m) => new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate())); let r = at(d.getFullYear(), d.getMonth()); if (r < new Date(d.getFullYear(), d.getMonth(), d.getDate())) r = at(d.getFullYear(), d.getMonth() + 1); return new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric' }).format(r); }
const FROM = { ...SOURCE, app: 'Chats in this app', 'group-chat': 'Group chats' };

function Limits({ p, big, busy: working }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(null);
  const st = p.status.state;
  // Asking costs nothing. Only an old Claude Code can't answer, and then a tiny message finds out.
  const check = async (send) => {
    setBusy(true); setError(null);
    try { if (send === true) await call('limits/claude-now', {}); const s = await call('limits/check', { provider: p.id }); if (s.limitsError) setError(s.limitsError); else toast(`${p.name} checked.`); } catch (e) { setError(e.message); }
    setBusy(false);
  };
  const setup = { missing: `${p.tool} isn’t installed on this computer yet.`, 'signed-out': `${p.tool} isn’t signed in.`, outdated: `${p.tool} ${p.status.version} is too old for this app${p.status.updating ? ' and is being updated' : ''}.`, error: `${p.tool} didn’t start: ${p.status.detail}` }[st];
  const seen = p.limits[0], main = p.limits.find((l) => !l.expired && l.left != null), rest = p.limits.filter((l) => l !== main && (big || !l.key.startsWith('other:')));
  const title = (l) => (p.limits.length > 2 || l.label.length < 12 ? l.label : windowTitle(l.label));
  return html`<section class="slab limits" data-ai=${p.id}><header><${Gauge} ai=${p.id} left=${main?.left} size=${big ? 112 : 92} busy=${working} /><div><h2>${p.status.plan || p.settings?.name || p.plan}</h2>${main ? html`<p class="big"><${Num} value=${main.left} /><small>%</small></p><p>${title(main)}${main.resetsAt ? ` limit, until ${when(main.resetsAt)}` : ' limit'}</p>` : html`<p>${p.tool}</p>`}</div></header>${pace(main) && html`<p class="pace"><${Icon} name="clock" size=${15} /><span>${pace(main)}</span></p>`}
    ${setup ? html`<p>${setup}</p><a class="button" href=${st === 'outdated' ? '#/settings/updates' : '#/settings/ais'}>${st !== 'outdated' ? `Set up ${p.tool}` : p.status.updating ? 'See how it’s going' : 'Update it'}</a>` : html`${rest.map((l) => html`<div class="limit" key=${l.key}><p><b>${title(l)}</b><span class="num">${l.expired ? 'Reset since the last check' : l.left != null ? `${l.left}% left` : l.leftText}</span></p>${!l.expired && l.left != null && html`<${Bar} ai=${p.id} left=${l.left} />`}<small>${l.resetsAt && !l.expired ? `Resets ${when(l.resetsAt)}` : ''}</small>${!l.expired && pace(l) && html`<small class="pace">${pace(l)}</small>`}</div>`)}
        ${!p.limits.length && html`<p class="quiet">${st === 'checking' ? 'Checking.' : p.status.limitsError || 'No limits reported yet.'}</p>${p.id === 'claude' && st !== 'checking' && html`<button type="button" class="link" disabled=${busy} onClick=${() => check(true)}>Find out with one tiny message</button>`}`}
      <footer><small>${seen ? `Checked ${since(seen.checkedAt)}` : ''}</small><button type="button" class="link" disabled=${busy} onClick=${check}>${busy ? 'Checking' : 'Check now'}</button></footer>`}
    ${error && html`<p class="error-text" role="alert">${error}</p>`}</section>`;
}

/** Models under the names that their menus use. One that was noted with and without its date is one row. */
function byName(models, state) {
  const rows = new Map();
  for (const m of models) {
    const hit = find(state?.providers[m.provider]?.status.models || [], m.model), name = hit ? [hit.m.name, levelName(hit.level)].filter(Boolean).join(' ') : readable(m.model) || 'Usual model';
    const key = [m.provider, name, m.source].join(), row = rows.get(key) || { ...m, key, name, replies: 0, input: 0, cached: 0, output: 0 };
    for (const k of ['replies', 'input', 'cached', 'output']) row[k] += m[k] || 0;
    rows.set(key, row);
  }
  return [...rows.values()];
}

export function Usage({ state, id, live }) {
  const only = AIS.includes(id) ? id : null, mac = id === 'mac';
  const machine = useSystem().name;
  const busyNow = new Set((live?.sessions || []).flatMap((x) => x.providers));
  const [days, setDays] = useState(14), [table, setTable] = useState(false);
  const usage = useApi(`usage?days=${days}`, ['chats', 'room-message']);
  const providers = (only ? [only] : AIS).map((a) => state && { ...state.providers[a], settings: state.settings.plans[a] });
  const models = usage.data ? byName(usage.data.models.filter((m) => !only || m.provider === only), state) : [];
  const total = (d) => (only ? [only] : AIS).reduce((t, a) => t + (d[a] || 0), 0);
  const sum = usage.data ? usage.data.days.reduce((s, d) => s + total(d), 0) : 0;
  const today = usage.data?.days.at(-1), todaySum = today ? total(today) : 0;
  const plan = only && state?.settings.plans[only];
  const head = html`<header class="page-head row-head"><h1>Usage</h1><${Segments} tabs label="Usage of" value=${mac ? 'mac' : only || 'all'} onChange=${(v) => go(v === 'all' ? '#/usage' : `#/usage/${v}`)} options=${[{ value: 'all', label: 'All AIs' }, ...AIS.map((a) => ({ value: a, label: NAME[a], ai: a })), { value: 'mac', label: machine, icon: 'laptop' }]} /></header>`;
  if (mac) return html`<div class="page">${head}<${Mac} /><p class="quiet">Memory in use counts apps, system and compressed memory, as Activity Monitor does. Cached files give way when an app needs the space.</p></div>`;
  return html`<div class="page">${head}
    <div class="usage-grid" data-one=${!!only} data-n=${providers.length}>${providers.map((p, i) => (p ? html`<${Limits} key=${p.id} p=${p} big=${!!only} busy=${busyNow.has(p.id)} />` : html`<div class="slab limits loading" key=${i} />`))}
      ${only && state && html`<section class="widget facts"><h2>Plan</h2><dl><dt>Plan</dt><dd>${state.providers[only].status.plan || plan.name}</dd>
        <dt>Price</dt><dd>${plan.price != null ? `${money(plan.price)} a month` : html`<a href="#/settings/ais">Add price</a>`}</dd><dt>Renews</dt><dd>${plan.renewsOn ? renewal(plan.renewsOn) : html`<a href="#/settings/ais">Add date</a>`}</dd>
        <dt>Signed in as</dt><dd>${state.providers[only].status.account || (state.providers[only].status.state === 'ready' ? 'Not reported' : 'Not signed in')}</dd><dt>Runs through</dt><dd>${state.providers[only].tool} ${state.providers[only].status.version || ''}</dd></dl>
        <p class="quiet">${{ claude: 'This limit covers claude.ai, the Claude apps and Claude Code together.', chatgpt: 'This is the Codex limit of your plan. OpenAI doesn’t publish how many messages are left on chatgpt.com.', gemini: 'This is the Antigravity limit of your plan. Google doesn’t publish how much is left in the Gemini app.', grok: 'This limit covers grok.com, the Grok apps and Grok Build together.' }[only]}</p>
        <a class="button" href=${SITE[only]} target="_blank" rel="noopener noreferrer"><${Icon} name="out" size=${17} />Open ${NAME[only]}</a></section>`}</div>
    <section class="widget"><header class="widget-head"><div><h2>Tokens per day</h2><p class="total num">${usage.data ? short(sum) : ''}<small>${usage.data ? `in ${days} days, ${short(todaySum)} today` : ''}</small></p></div>
      <div class="widget-tools"><${Segments} label="Period" value=${days} onChange=${setDays} options=${[7, 14, 30].map((d) => ({ value: d, label: `${d} days` }))} /><button type="button" class="link" aria-pressed=${table} onClick=${() => setTable(!table)}>${table ? 'Show chart' : 'Show table'}</button></div></header>
      ${usage.error ? html`<${Failed} error=${usage.error} retry=${usage.reload} />` : !usage.data ? html`<div class="chart-ghost" />` : table ? html`<${DayTable} days=${usage.data.days} only=${only} />` : html`<${DayChart} days=${usage.data.days} only=${only} height=${210} />`}</section>
    ${models.length > 0 && html`<section class="widget"><h2>By model</h2><div class="scroll"><table class="table"><thead><tr><th scope="col">Model</th><th scope="col" class="hide-s">Used in</th><th scope="col" class="r">Replies</th><th scope="col" class="r hide-s">Read</th><th scope="col" class="r hide-s">Reread from cache</th><th scope="col" class="r">Written</th></tr></thead>
      <tbody>${models.map((m) => html`<tr key=${m.key}><th scope="row"><span class="cell"><${Avatar} ai=${m.provider} size=${22} />${m.name}</span></th><td class="hide-s">${FROM[m.source] || m.source}</td><td class="r num">${m.replies.toLocaleString()}</td><td class="r num hide-s">${short(m.input)}</td><td class="r num hide-s">${short(m.cached)}</td><td class="r num">${short(m.output)}</td></tr>`)}</tbody></table></div>
      <p class="quiet">Counted on this computer, from the coding tools and the chats in this app. Chats on the websites aren’t included.</p></section>`}</div>`;
}
