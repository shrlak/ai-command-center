// Settings, Updates: this app and the AI tools, what version each one has and whether something new is waiting.
import { useEffect, useRef, useState } from '/lib/preact.js';
import { AIS, call, desktop, go, list, since, useApi } from './data.js';
import { Icon, Markdown, Skeleton, Switch, Tool, attempt, copy, html, toast } from './ui.js';

const today = (at) => at && new Date(at).toDateString() === new Date().toDateString();
const Good = ({ children }) => html`<span class="state" data-state="success"><${Icon} name="check" size=${15} stroke-width="2.2" />${children}</span>`;
const Busy = ({ children }) => html`<span class="state"><i class="spin" aria-hidden="true" />${children}</span>`;
const Bad = ({ children }) => html`<span class="state" data-state="failure"><${Icon} name="warn" size=${15} stroke-width="2.2" />${children}</span>`;
const Command = ({ text }) => html`<span class="command"><code>${text}</code><button type="button" class="link" onClick=${async () => { await copy(text); toast('Command copied. Paste it into Terminal.'); }}>Copy</button></span>`;

/** What a check by hand found out, in one sentence. */
function found({ app, tools }, name) {
  const v = app.next?.version, later = AIS.filter((a) => tools[a].state === 'waiting').map(name), bad = AIS.filter((a) => tools[a].state === 'failed').map(name), fresh = AIS.filter((a) => today(tools[a].changedAt) && Date.now() - tools[a].changedAt < 30 * 60_000).map(name);
  if (app.state === 'ready') return `Version ${v} is ready to install.`;
  if (app.state === 'available') return `Version ${v} is available.`;
  if (app.state === 'failed' || app.state === 'missing') return app.error;
  if (bad.length) return `This app is up to date. ${list(bad)} couldn’t be updated.`;
  if (later.length) return `This app is up to date. ${list(later)} ${later.length > 1 ? 'are busy right now and follow by themselves' : 'is busy right now and follows by itself'}.`;
  return `${fresh.length ? `Updated ${list(fresh)}. ` : ''}You have the newest version of everything.`;
}

export function Updates({ state, query }) {
  const d = useApi('updates', ['updates', 'limits', 'settings'], { every: 30_000 }).data;
  const busy = !!d && (d.app.checking || AIS.some((a) => d.tools[a].state === 'updating')); // one that waits for its reply doesn't keep you waiting too
  // Asked by hand: the time, then 'running' as soon as the check is seen, and once it's over there's an answer.
  const asked = useRef(null), name = (a) => state.providers[a].tool;
  const check = async () => { asked.current = Date.now(); if (await attempt(() => call('updates/check', {})) === null) asked.current = null; };
  useEffect(() => { if (query?.check) { history.replaceState(null, '', '#/settings/updates'); check(); } }, [query]); // a new object with every click in the menu
  useEffect(() => { if (asked.current && busy) asked.current = 'running'; else if (asked.current && d && (asked.current === 'running' || d.app.checkedAt >= asked.current)) { asked.current = null; toast(found(d, name)); } }, [busy, d]);
  if (!d) return html`<${Skeleton} rows=${4} />`;
  const { app, tools } = d, last = Math.max(app.checkedAt || 0, ...AIS.map((a) => tools[a].at || 0));
  return html`<section class="inset"><div><${App} app=${app} />
      <div class="line tall"><span><b>Check for updates</b><small role="status">${busy ? 'Checking this app and the AI tools' : last ? `Last checked ${since(last)}` : 'Not checked yet'}</small></span><button type="button" class="button" disabled=${busy} onClick=${check}>${busy ? html`<i class="spin" aria-hidden="true" />Checking` : 'Check now'}</button></div>
      <div class="line tall"><span><b>Update automatically</b><small>${app.self ? 'Updates the AI tools about once a day, and this app while you’re away from the Mac' : 'Updates the AI tools about once a day, and tells you about new versions of this app'}</small></span><${Switch} label="Update automatically" on=${d.auto} onChange=${(auto) => attempt(() => call('settings', { updates: { auto } }))} /></div></div>
      ${app.repo && !app.missing && html`<p>New versions of this app come from the releases of ${app.repo} on GitHub.</p>`}</section>
    <section class="inset"><h2>AI tools</h2><div>${AIS.map((a) => html`<${ToolLine} key=${a} ai=${a} name=${state.providers[a].tool} t=${tools[a]} />`)}</div>
      <p>Each one is updated with its own official command, never while it’s writing a reply here.</p></section>`;
}

function App({ app }) {
  const { next } = app, [sent, setSent] = useState(false);
  const restart = async (on) => { setSent(on); if (await attempt(() => call('updates/restart', { on })) === null) setSent(false); };
  const face = (title, hint, end) => html`<div class="line tall"><span class="with-face"><img class="app-face" src="/icon.png" alt="" width="44" height="44" /><span><b>${title}</b><small>${hint}</small></span></span>${end}</div>`;
  const mine = `Version ${app.version}`;
  const news = next?.notes && html`<div class="news"><h2>What’s new in ${next.version}</h2><${Markdown} text=${next.notes} /></div>`;
  if (app.state === 'ready') return html`${face(`Version ${next.version} is ready`, app.restarting ? 'Restarts as soon as the reply that’s being written is done' : app.error ? `You still have ${app.version}` : `You have ${app.version}${app.alone ? '. It goes in by itself while you’re away.' : app.onQuit ? '. It’s also installed when you quit.' : ''}`, app.restarting ? html`<button type="button" class="button" onClick=${() => restart(false)}>Not now</button>` : html`<button type="button" class="button primary" disabled=${sent && !app.error} onClick=${() => restart(true)}>${app.error ? 'Try again' : 'Restart to update'}</button>`)}
    ${app.error && html`<p class="line error-text" role="alert">${app.error}</p>`}${news}`;
  if (app.state === 'available') return html`${face(`Version ${next.version} is available`, `You have ${app.version}`, app.self ? html`<button type="button" class="button primary" onClick=${() => attempt(() => call('updates/download', {}))}>Download</button>` : html`<a class="out" href=${next.url} target="_blank" rel="noopener noreferrer">Open on GitHub<${Icon} name="out" size=${15} /></a>`)}
    ${app.command && html`<div class="setup">Get it in Terminal, then start the app again:<${Command} text=${app.command} /></div>`}${news}`;
  if (app.state === 'downloading' || app.state === 'preparing') return face('AI Command Center', mine, html`<${Busy}>${app.state === 'preparing' ? `Preparing ${next.version}` : `Downloading ${next.version}`}<//>`);
  if (app.state === 'checking') return face('AI Command Center', mine, html`<${Busy}>Checking<//>`);
  if (app.state === 'missing') return html`${face('AI Command Center', mine, app.missing === 'github' ? html`<button type="button" class="button" onClick=${() => go('#/settings/github')}>Connect GitHub</button>` : app.missing === 'place' && html`<button type="button" class="button" onClick=${() => desktop?.moveHome()}>Move to Applications…</button>`)}<p class="line quiet">${app.error}</p>`;
  if (app.state === 'failed') return html`${face('AI Command Center', mine, html`<${Bad}>Not updated<//>`)}<p class="line quiet">${app.error} It’s tried again later.</p>`;
  return face('AI Command Center', mine, app.state === 'current' && html`<${Good}>${today(app.updatedAt) ? 'Updated today' : 'Up to date'}<//>`);
}

function ToolLine({ ai, name, t }) {
  const end = { updating: html`<${Busy}>Updating<//>`, waiting: html`<${Busy}>After this reply<//>`, missing: html`<button type="button" class="button" onClick=${() => go('#/settings/ais')}>Set up</button>`, failed: html`<${Bad}>Not updated<//>`, manual: html`<span class="state">By hand</span>`, current: html`<${Good}>${today(t.changedAt) ? 'Updated today' : 'Up to date'}<//>`, unknown: html`<span class="state">Not checked yet</span>` }[t.state];
  const hint = t.state === 'missing' ? 'Not installed on this computer' : t.version ? `Version ${t.version}${t.state === 'current' && today(t.changedAt) && t.from ? `, before ${t.from}` : ''}` : 'Installed';
  return html`<div class="fold"><div class="line tall"><span><b><${Tool} ai=${ai} name=${name} /></b><small>${hint}</small></span>${end}</div>
    ${t.error && (t.state === 'failed' || t.state === 'manual') && html`<div class="setup flush">${t.error}${t.state === 'failed' ? ' It’s tried again later. To see more, run this in Terminal:' : ' Run this in Terminal:'}<${Command} text=${t.manual || t.command} /></div>`}</div>`;
}
