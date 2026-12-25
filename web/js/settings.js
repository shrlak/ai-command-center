import { useLayoutEffect, useRef, useState } from '/lib/preact.js';
import { AIS, MAY, NAME, call, desktop, go, list, plural, useApi } from './data.js';
import { plansOf } from './island.js';
import { Sync } from './sync.js';
import { Updates } from './updates.js';
import { Avatar, Icon, Logo, Segments, Skeleton, Switch, Tool, attempt, center, copy, html, toast } from './ui.js';

/** The tabs. Each icon is drawn anew, because the one of the AIs shows those in use. */
const PANES = [['general', 'General', () => html`<${Icon} name="settings" size=${24} />`], ['widget', 'Widget', () => html`<${Icon} name="window" size=${24} />`], ['ais', 'AIs', () => html`<span class="faces">${AIS.map((a) => html`<${Avatar} key=${a} ai=${a} size=${AIS.length > 3 ? 16 : 18} />`)}</span>`], ['sync', 'Sync', () => html`<${Icon} name="sync" size=${24} />`], ['github', 'GitHub', () => html`<${Logo} name="github" size=${22} />`], ['cloudflare', 'Cloudflare', () => html`<${Logo} name="cloudflare" size=${24} />`], ['updates', 'Updates', () => html`<${Icon} name="update" size=${24} />`]];
const Out = ({ href, children }) => html`<a class="out" href=${href} target="_blank" rel="noopener noreferrer">${children}<${Icon} name="out" size=${15} /></a>`;
const Line = ({ name, hint, children, tall }) => html`<div class=${`line${tall || hint ? ' tall' : ''}`}><span><b>${name}</b>${hint && html`<small>${hint}</small>`}</span>${children}</div>`;
const Command = ({ text }) => html`<span class="command"><code>${text}</code><button type="button" class="link" onClick=${async () => { await copy(text); toast('Command copied. Paste it into Terminal.'); }}>Copy</button></span>`;
const save = (patch, done) => attempt(() => call('settings', patch), done);

export function Settings({ state, id, live, query }) {
  const known = (p) => PANES.some(([x]) => x === p) && p;
  const pane = known(id) || known(localStorage.pane) || 'general';
  if (id) localStorage.pane = pane;
  const View = { general: General, widget: WidgetPane, ais: Ais, sync: Sync, github: Github, cloudflare: Cloudflare, updates: Updates }[pane];
  const ref = useRef();
  useLayoutEffect(() => center(ref.current, ref.current.querySelector('[aria-selected="true"]')), [pane]);
  const key = (e) => { const i = PANES.findIndex(([p]) => p === pane), d = { ArrowRight: 1, ArrowLeft: -1 }[e.key], n = d ? (i + d + PANES.length) % PANES.length : e.key === 'Home' ? 0 : e.key === 'End' ? PANES.length - 1 : null; if (n === null) return; e.preventDefault(); go(`#/settings/${PANES[n][0]}`); ref.current.children[n].focus(); };
  return html`<div class="settings"><div class="panes" role="tablist" aria-label="Settings" ref=${ref} onKeyDown=${key}>${PANES.map(([p, name, icon]) => html`<button type="button" key=${p} role="tab" id=${`tab-${p}`} aria-selected=${p === pane} aria-controls="pane" tabindex=${p === pane ? 0 : -1} onClick=${() => go(`#/settings/${p}`)}><span class="pane-icon">${icon()}</span>${name}${p === 'updates' && live?.update && html`<i class="mark"><span class="sr">, new version</span></i>`}</button>`)}</div>
    <div class="pane" id="pane" role="tabpanel" aria-labelledby=${`tab-${pane}`} key=${pane}><h1>${PANES.find(([p]) => p === pane)[1]}</h1>${state ? html`<${View} state=${state} query=${query} live=${live} />` : html`<${Skeleton} rows=${4} />`}</div></div>`;
}

function General({ state }) {
  const s = state.settings;
  const app = useDesktop();
  return html`<section class="inset"><div><label class="line"><b>Your name</b><input class="field end" value=${s.name} placeholder="What the AIs call you" autocomplete="given-name" onChange=${(e) => save({ name: e.target.value })} /></label>
      <${Line} name="Appearance"><${Segments} label="Appearance" value=${s.ui.appearance} onChange=${(appearance) => save({ ui: { appearance } })} options=${[{ value: 'auto', label: 'Auto' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} /><//>
      ${app && html`<${Line} name="Open at login" hint="Starts with your Mac, so the widget is always there"><${Switch} label="Open at login" on=${app.login} onChange=${app.setLogin} /><//>`}</div></section>
    <section class="inset"><h2>Your data</h2><div><${Line} name="Stored on this computer only" hint=${s.dataDir}><//></div><p>Chats, settings and tokens stay in that folder. What you write goes to the AIs in that chat or group, through their own apps, signed in as you.</p></section>`;
}
function useDesktop() {
  const [v, set] = useState(null);
  const asked = useRef(false);
  if (desktop && !asked.current) { asked.current = true; desktop.getLogin().then((login) => set({ login })); }
  return v && { ...v, setLogin: async (on) => set({ login: await desktop.setLogin(on) }) };
}
function WidgetPane({ state, live }) {
  const ui = state.settings.ui, set = (patch) => save({ ui: patch });
  return html`<section class="inset"><div>
      <${Line} name="Float above other apps" hint=${desktop ? 'A tiny strip at the edge of every screen, also over full-screen apps. Drag it anywhere.' : 'Needs the Mac app. In a browser, the widget stays in the top corner of this page.'}><${Switch} label="Float above other apps" on=${ui.widget} onChange=${(widget) => set({ widget })} /><//>
      <${Line} name="Show chat titles" hint="Turn this off when others can see your screen"><${Switch} label="Show chat titles in the widget" on=${ui.widgetTitles} onChange=${(widgetTitles) => set({ widgetTitles })} /><//>
      <${Line} name="Show memory and network" hint="How full this computer’s memory is, and how fast it’s downloading"><${Switch} label="Show memory and network in the widget" on=${ui.widgetMac} onChange=${(widgetMac) => set({ widgetMac })} /><//>
      <${Line} name="Percentages in the menu bar" hint=${`What’s left for ${list((live ? plansOf(live) : AIS).map((a) => NAME[a]))}, in that order`}><${Switch} label="Percentages in the menu bar" on=${ui.menuBar} onChange=${(menuBar) => set({ menuBar })} /><//></div></section>`;
}

const SETUP = {
  claude: { install: 'curl -fsSL https://claude.ai/install.sh | bash', start: 'claude', then: 'Choose your Claude account, not an API key.' },
  chatgpt: { install: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', start: 'codex', then: 'Choose “Sign in with ChatGPT”.' },
  gemini: { install: 'curl -fsSL https://antigravity.google/cli/install.sh | bash', start: 'agy', then: 'Sign in with the Google account that has Google AI Pro.' },
  grok: { install: 'curl -fsSL https://x.ai/cli/unified/install.sh | bash', start: 'grok login', then: 'Sign in with the account that has your Grok plan, not with an API key.' },
};
/** What each choice means, in one line. */
const MEANS = {
  read: 'They look at files in the chat’s folder and change nothing',
  edit: 'They change files in the chat’s folder. ChatGPT may also run commands there, without internet',
  run: 'They also run commands. Claude asks before most of them, the others are kept to the chat’s folder',
  all: 'They change and delete files, run commands and use the web, anywhere on this computer. You don’t see a command before it runs',
};
function Ais({ state }) {
  const { may } = state.settings, all = Object.keys(state.providers);
  return html`<section class="inset"><div><${Line} name="What the AIs may do" hint=${`${MEANS[may]}${may === 'run' && AIS.includes('grok') ? '. Grok runs them only in group chats' : ''}`}><select class="field small" aria-label="What the AIs may do" value=${may} onChange=${(e) => save({ may: e.target.value })}>${Object.entries(MAY).map(([k, v]) => html`<option key=${k} value=${k}>${v}</option>`)}</select><//>
      <${Line} name="Continue by itself" hint="When a limit stops a chat, it goes on as soon as the limit resets"><${Switch} label="Continue by itself when a limit resets" on=${state.settings.autoContinue} onChange=${(autoContinue) => save({ autoContinue })} /><//></div></section>
    ${all.map((a) => { const p = state.providers[a], st = p.status, plan = state.settings.plans[a], ok = st.state === 'ready';
    const set = (patch) => save({ plans: { [a]: { ...plan, ...patch } } });
    return html`<section class="inset" key=${a}><h2><${Avatar} ai=${a} size=${26} />${NAME[a]}</h2><div>
      <${Line} name=${html`<${Tool} ai=${a} name=${p.tool} />`} hint=${{ checking: 'Checking', ready: st.account ? `Signed in as ${st.account}` : 'Signed in', missing: 'Not installed on this computer', 'signed-out': 'Installed, but not signed in', outdated: `Version ${st.version} is too old for this app${st.updating ? '. It’s being updated' : ''}`, error: st.detail }[st.state]}><span class="pair">${ok ? html`<span class="state" data-state="success"><${Icon} name="check" size=${15} stroke-width="2.2" />Ready</span>` : html`<button type="button" class="button" onClick=${() => attempt(() => call('limits/check', { provider: a }))}>Check again</button>`}</span><//>
      ${st.apiKey && html`<div class="line error-text">${p.tool} is signed in with an API key, so replies are billed per use. Sign out there and sign in with your ${p.plan} account.</div>`}
      ${(st.state === 'missing' || st.state === 'signed-out') && html`<div class="setup"><ol>${st.state === 'missing' && html`<li>Install it in Terminal:<${Command} text=${SETUP[a].install} /></li>`}<li>Start it once and sign in:<${Command} text=${SETUP[a].start} />${SETUP[a].then}</li><li>Come back and press Check again.</li></ol></div>`}
      ${st.state === 'outdated' && html`<div class="setup"><p>${st.updating ? 'If this doesn’t change within a few minutes, update it in Terminal:' : 'Update it in Terminal, then press Check again:'}<${Command} text=${p.update} /></p></div>`}
      <label class="line"><b>Price a month</b><input class="field end num" inputmode="decimal" placeholder="US dollars" value=${plan.price ?? ''} onChange=${(e) => { const v = e.target.value.trim().replace(',', '.').replace('$', ''); set({ price: v === '' ? null : Number(v) }); }} /></label>
      <label class="line"><b>Renews on day</b><input class="field end num" inputmode="numeric" placeholder="1 to 31" value=${plan.renewsOn ?? ''} onChange=${(e) => set({ renewsOn: e.target.value.trim() === '' ? null : Number(e.target.value) })} /></label></div></section>`; })}`;
}

function Token({ field, saved, name, onSaved }) {
  const [v, setV] = useState(''), [error, setError] = useState(null), [busy, setBusy] = useState(false);
  const store = async (value) => { setBusy(true); setError(null); try { await call('settings', { [field]: value }); setV(''); await onSaved(value); } catch (e) { setError(e.message); } setBusy(false); };
  return html`<form class="token-form" onSubmit=${(e) => { e.preventDefault(); if (!v.trim()) return setError('Paste the token first.'); store(v.trim()); }}><label class="stack"><span>${saved ? `Replace the saved ${name} token` : `${name} token`}</span><input class="field" type="password" autocomplete="off" spellcheck="false" value=${v} aria-invalid=${!!error} aria-describedby=${error ? 'token-error' : null} onInput=${(e) => { setV(e.target.value); setError(null); }} /></label>${error && html`<p class="error-text" id="token-error" role="alert">${error}</p>`}
    <div class="pair"><button class="button primary" disabled=${busy}>${busy ? 'Checking' : `Connect ${name}`}</button>${saved && html`<button type="button" class="button" onClick=${() => store('')}>Disconnect</button>`}</div></form>`;
}
function Github({ state }) {
  const g = state.github;
  const verify = async (value) => { const r = await call('github?fresh=1'); if (value && !r.connected) throw new Error(r.error || 'GitHub didn’t accept the token.'); toast(value ? `Connected as ${r.login}.` : 'GitHub disconnected.'); };
  return html`<section class="inset"><div><${Line} name=${g.connected ? `Connected as ${g.login}` : g.checking ? 'Checking' : 'Not connected'} hint=${g.connected ? (g.via === 'token' ? 'With the token you saved here' : 'Through the GitHub command-line tool') : g.error || 'Shows pull requests, issues and builds of your projects'}>${g.connected && html`<span class="state" data-state="success"><${Icon} name="check" size=${15} stroke-width="2.2" />Ready</span>`}<//></div></section>
    ${!(g.connected && g.via !== 'token') && !(g.checking && !state.settings.hasGithubToken) && html`<section class="inset"><h2>${state.settings.hasGithubToken ? 'Token' : 'Connect with a token'}</h2><div class="padded">
      <ol><li><${Out} href="https://github.com/settings/personal-access-tokens/new">Create a fine-grained token<//></li><li>Give it access to your repositories, with read-only access to Contents, Issues, Pull requests and Actions.</li><li>Paste it here. It’s saved on this computer only.</li></ol><${Token} field="githubToken" name="GitHub" saved=${state.settings.hasGithubToken} onSaved=${verify} /></div></section>`}`;
}
function Cloudflare({ state }) {
  const c = useApi(state.settings.hasCloudflareToken ? 'cloudflare' : null, ['settings']);
  const d = c.data;
  const verify = async (value) => { const r = await call('cloudflare?fresh=1'); if (value && !r.connected) throw new Error(r.error || 'Cloudflare didn’t accept the token.'); toast(value ? 'Cloudflare connected.' : 'Cloudflare disconnected.'); };
  return html`<section class="inset"><div><${Line} name=${d?.connected ? `Connected to ${d.accounts.map((a) => a.name).join(', ')}` : c.loading ? 'Checking' : 'Not connected'} hint=${d?.connected ? `${plural(d.items.length, 'item')} found${d.gaps?.length ? `. The token can’t list ${d.gaps.join(', ')}` : ''}` : d?.error || 'Shows your Workers, Pages sites, databases and buckets'}>${d?.connected && html`<span class="state" data-state="success"><${Icon} name="check" size=${15} stroke-width="2.2" />Ready</span>`}<//></div></section>
    <section class="inset"><h2>${state.settings.hasCloudflareToken ? 'Token' : 'Connect with a token'}</h2><div class="padded"><ol><li><${Out} href="https://dash.cloudflare.com/profile/api-tokens">Create an API token<//> with the template “Read all resources”.</li><li>Paste it here. It’s saved on this computer only.</li></ol><${Token} field="cloudflareToken" name="Cloudflare" saved=${state.settings.hasCloudflareToken} onSaved=${verify} /></div></section>`;
}
