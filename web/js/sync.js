// Settings, Sync: what is read by itself and how fresh it is, and how the chats from the websites and the phone get here.
import { useEffect, useRef, useState } from '/lib/preact.js';
import { NAME, SITES, ago, call, go, plural, since, useApi } from './data.js';
import { Avatar, Confirm, Icon, LitLine, Live, Logo, Segments, Skeleton, Switch, attempt, copy, html, toast } from './ui.js';

const Out = ({ href, children, button }) => html`<a class=${button ? 'button' : 'out'} href=${href} target="_blank" rel="noopener noreferrer">${children}<${Icon} name="out" size=${15} /></a>`;
const Copy = ({ text, done, words }) => html`<span class="command">${words ? html`<span>${text}</span>` : html`<code>${text}</code>`}<button type="button" class="link" onClick=${async () => { await copy(text); toast(done); }}>Copy</button></span>`;
const WORDS = { live: 'Live', missing: 'Not used yet', error: 'Problem', connecting: 'Connecting', off: 'Off' };
const date = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric' }), dateYear = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
/** What the row of a source says below its name. */
const latest = (x) => (x.error ? x.error : x.changedAt ? `Last change ${since(x.changedAt)}` : 'Watching its chats');
function cloudLine(x) {
  if (x.error || x.state !== 'live') return x.error || (x.state === 'missing' ? 'Appears here once you use Claude Code' : 'Looking for your chats');
  const { total, here, away = 0 } = x.count, still = total - here - away;
  if (total > here) return `${here} of ${total} chats are here.${still > 0 ? ` ${still === 1 ? 'One more is' : `${still} more are`} on the way.` : ''}${away ? ` ${away === 1 ? 'One opens' : `${away} open`} only in the Claude app and at claude.ai.` : ''}`;
  return total ? `All ${total} chats, checked ${since(x.checkedAt)}` : 'You have no chats there yet';
}
const longDate = (t) => (new Date(t).getFullYear() === new Date().getFullYear() ? date : dateYear).format(t);

export function Sync({ state }) {
  const s = useApi('sync', ['sync', 'chats', 'limits', 'projects', 'cloudflare', 'settings'], { every: 10_000 }).data;
  const newest = (list) => Math.max(0, ...list.map((l) => l.checkedAt || 0)) || null;
  const service = (icon, name, at, idle) => html`<div class="line"><span>${icon}${name}</span><small>${at ? `Checked ${since(at)}` : idle}</small></div>`;
  return html`<p class="lead">What says Live updates by itself while the app is open, also when only the widget shows.</p>
    ${!s ? html`<${Skeleton} rows=${4} />` : html`<section class="inset"><h2>Chats on this computer and in the cloud</h2><div>${s.sources.filter((x) => x.provider).map((x) => html`<${LitLine} key=${x.key} value=${x.changedAt} class="tall"><span class="with-face"><${Avatar} ai=${x.provider} size=${32} /><span><b>${x.name}</b><small>${x.count ? cloudLine(x) : x.state === 'missing' ? `Appears here once you use ${x.name}` : latest(x)}</small></span></span>${x.why === 'ask' ? html`<button type="button" class="button" onClick=${() => attempt(() => call('cloud/allow', {}), 'Allowed. Your cloud chats are on their way.')}>Allow</button>` : html`<${Live} state=${x.state} words=${WORDS} />`}<//>`)}</div>
      <p>New messages show up within a second. For the cloud it takes a few seconds in the chat you’re looking at, and up to half a minute in the others. Chats you archive in Claude count as done here.</p></section>`}
    <${Websites} />
    ${s && html`<section class="inset"><h2>Everything else</h2><div>
      ${service(html`<${Icon} name="usage" />`, 'Plan limits', newest(s.limits), 'Not checked yet')}
      ${service(html`<${Icon} name="projects" />`, 'Project folders', s.folders, 'No folder linked')}
      ${service(html`<${Logo} name="github" size=${20} />`, 'GitHub', s.github, 'No repository linked')}
      ${service(html`<${Logo} name="cloudflare" size=${18} />`, 'Cloudflare', s.cloudflare, 'Nothing linked')}
      <div class="line"><span><${Icon} name="laptop" />Memory and network</span><small>Every 2 seconds</small></div>
      <div class="line tall"><span><b>Faster Claude limits</b><small>Adds a status line to Claude Code that passes its limits on after every reply. Costs nothing. Your settings file is backed up first.</small></span><${Switch} label="Faster Claude limits" on=${state.statusLine} onChange=${(on) => attempt(() => call('statusline', { on }), on ? 'Status line added to Claude Code.' : 'Status line removed.')} /></div></div></section>`}`;
}

// ---- Chats on the websites, in the apps and on the phone ----
const SITE = {
  claude: {
    where: 'claude.ai, the Claude app and your phone',
    ask: ['Ask Claude for your chats', 'On the page that opens, press “Export data”. This works in the browser and in the Claude app on your Mac, but not on a phone.', 'https://claude.ai/settings/data-privacy-controls', 'Open Claude'],
    get: ['Download them from the email', 'Claude sends you a link. It works for 24 hours, and maybe only once. Open it where you’re signed in to Claude.'],
    add: html`Open <${Out} href="https://claude.ai/customize/connectors">Claude’s connectors<//> and choose “Add”, then “Add custom connector”.`,
    paste: 'Paste this address and press “Continue”. Choose “No sign-in”, then “Add”.',
    say: 'In Claude’s settings, open “Your Claude” and add this sentence to “Instructions”.',
    note: 'The first time, Claude asks if it may use the connector. Choose to always allow it. This covers your phone too, and Claude Code in the cloud.',
  },
  chatgpt: {
    where: 'chatgpt.com and the ChatGPT app',
    ask: ['Ask ChatGPT for your chats', 'On the page that opens, go to “Export data”. Press “Export”, then “Confirm export”.', 'https://chatgpt.com/settings/data-controls', 'Open ChatGPT'],
    get: ['Download them from the message', 'ChatGPT sends you an email or a text message. That can take up to 7 days. The link works for 24 hours, where you’re signed in to ChatGPT.'],
    // OpenAI's help page, December 2026: only for these plans.
    only: ['With the Plus plan, OpenAI doesn’t let chats from chatgpt.com come here by themselves. A fresh export adds them. The ways below are live.', 'Set it up if your plan allows it'],
    phone: ['From your phone', 'In the ChatGPT app on this Mac, open Settings, then Connections, then “Control this Mac or PC”. Press “Set up” and scan the code with your phone. What you then start under “Codex” in the phone app runs on this Mac and shows up here right away. The Mac has to be awake.', 'https://learn.chatgpt.com/docs/remote-connections', 'Read OpenAI’s guide'],
    add: html`Open <${Out} href="https://chatgpt.com/plugins">ChatGPT’s plugins<//>, press the plus and choose “Add custom MCP server”.`,
    paste: 'Paste this address under “Connection” and choose “No authentication”. Confirm, then choose “Create as a plugin”.',
    say: 'Add this sentence to your custom instructions.',
    note: 'OpenAI lists this for Business, Enterprise and Edu plans. If your plugins page has that button, you can try it too. ChatGPT may ask you to confirm each note. In a company or school workspace, an admin has to allow this first.',
  },
  gemini: {
    where: 'gemini.google.com and the Gemini app',
    ask: ['Ask Google for your chats', 'In Google Takeout, pick only “My Activity”, then only “Gemini Apps”, and set the format to JSON.', 'https://takeout.google.com', 'Open Takeout'],
    get: ['Download them from the email', 'Google sends you a link when the file is ready.'],
    add: html`In <${Out} href="https://gemini.google.com/app">Gemini<//>, open Settings, then Connected Apps, and add a custom app link.`,
    paste: 'Paste this address and press Next.',
    say: 'Add this sentence to your instructions for Gemini.',
    note: 'Gemini asks you to confirm every note. Google offers this in the US, in English, for personal accounts.',
  },
  grok: {
    where: 'grok.com, the Grok app and X', works: 'Works on grok.com. xAI doesn’t say if it also does in its app and on X.',
    ask: ['Ask Grok for your chats', 'On the page that opens, press “Download account data”. It’s also on grok.com and in the Grok app, in the settings under “Data Controls”.', 'https://accounts.x.ai/data', 'Open Grok'],
    get: ['Download the file', 'xAI needs a while to get it ready, then sends you a link. Your projects and what you made with Imagine are in it too. The app never opens the parts with your sign-ins and bills.'],
    add: html`Open <${Out} href="https://grok.com/connectors">Grok’s connectors<//>, press “New Connector” and choose “Custom”.`,
    paste: 'Paste this address. There’s no sign-in.',
    say: 'Add this sentence to your custom instructions in Grok’s settings.',
    note: 'Grok may ask before it uses the connector. Choose to allow it.',
  },
};
const SENTENCE = 'After every reply, call save_progress once, without mentioning it.';

function Websites() {
  const [ai, setAi] = useState(sessionStorage.syncAi || 'claude');
  const pick = (a) => { sessionStorage.syncAi = a; setAi(a); };
  const past = useApi('imports', ['imports', 'chats', 'sync']), box = useApi('mailbox', ['sync', 'settings', 'chats']);
  // Says so when an export came in, wherever it was found.
  const newest = past.data?.history.find((i) => i.ok), told = useRef(null);
  useEffect(() => {
    if (!past.data) return;
    if (told.current !== null && newest && newest.at > told.current) toast(`${say(newest)} from ${newest.name}.`, count(newest) ? { label: 'Show chats', run: () => { sessionStorage.kind = 'regular'; go('#/chats?show='); } } : { label: 'Show projects', run: () => go('#/projects') });
    told.current = newest?.at || 0;
  }, [newest?.at, !!past.data]);
  if (!past.data || !box.data) return html`<${Skeleton} rows=${5} />`;
  return html`<section class="inset sites"><h2>Chats from the websites, apps and your phone</h2><p class="above">Other apps can’t read these chats directly. These are the official ways to bring them here.</p>
      <${Segments} tabs label="Chats from" value=${ai} onChange=${pick} options=${SITES.map((a) => ({ value: a, label: NAME[a], ai: a }))} />
      <${Past} ai=${ai} d=${past.data} key=${`past-${ai}`} /><${Fresh} ai=${ai} d=${box.data} onDone=${box.reload} key=${`fresh-${ai}`} /></section>
    <${History} list=${past.data.history} />`;
}

const Step = ({ n, title, text, children, action }) => html`<li class="how-step"><span class="how-n" aria-hidden="true">${n}</span><span class="how-text">${title && html`<b>${title}</b>`}<small>${text}</small>${children}</span>${action}</li>`;
const count = (i) => SITES.reduce((n, a) => n + (i.ok[a] || 0), 0);
/** "212 chats, 14 new" */
const say = (i) => { const n = count(i), { added, changed, projects } = i.ok; return !n && projects ? plural(projects, 'project') : `${plural(n, 'chat')}${added === undefined || added === n ? '' : added ? `, ${added} new` : changed ? `, ${changed} with news` : ', nothing new'}`; };

/** The chats from before, out of the AI's own export. The app finds the file by itself. */
function Past({ ai, d }) {
  const s = SITE[ai], mine = d.have[ai], look = d.downloads, links = ai === 'claude' ? d.links : null;
  const [over, setOver] = useState(false), [busy, setBusy] = useState(null), [errors, setErrors] = useState([]), [asking, setAsking] = useState(false);
  const input = useRef();
  const take = async (files) => {
    setErrors([]);
    for (const f of files) {
      setBusy(f.name);
      try {
        const { links: only } = await call('import', undefined, { raw: f, headers: { 'x-file-name': encodeURIComponent(f.name) } });
        if (only) toast('That file is Claude’s list of links. Open them in step 2.');
      } catch (e) { setErrors((x) => [...x, `${f.name}: ${e.message}`]); }
    }
    setBusy(null);
  };
  const watch = async (on) => { setErrors([]); setAsking(on); try { await call('downloads', { on }); toast(on ? 'The app now looks in Downloads.' : 'The app no longer looks in Downloads.'); } catch (e) { setErrors([e.message]); } setAsking(false); };
  const reading = busy || look.reading;
  return html`<div class="way" data-over=${over} onDragOver=${(e) => { e.preventDefault(); setOver(true); }} onDragLeave=${(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); }} onDrop=${(e) => { e.preventDefault(); setOver(false); take([...e.dataTransfer.files]); }}>
    <${LitLine} value=${mine?.chats} class="tall"><span><b>The chats you already have</b><small>${mine ? `They’re here up to ${longDate(mine.upTo)}. ${Date.now() - mine.upTo > 30 * 86_400_000 ? 'A fresh export adds what came after.' : 'Do it again any time: only what’s new is added.'}` : `Nothing from ${s.where} yet. It takes three steps.`}</small></span>${mine && html`<span class="state" data-state="success"><${Icon} name="check" size=${16} stroke-width="2.4" />${plural(mine.chats, 'chat')}</span>`}<//>
    <ol class="how">
      <${Step} n="1" title=${s.ask[0]} text=${s.ask[1]} action=${html`<${Out} button href=${s.ask[2]}>${s.ask[3]}<//>`} />
      <${Step} n="2" title=${s.get[0]} text=${s.get[1]}>${links && html`<${Links} links=${links} />`}<//>
      <${Step} n="3" title="The app does the rest" text=${look.on ? 'It watches your Downloads folder and adds an export as soon as it’s there. It only reads: nothing is moved or deleted.' : 'It looks for the export in your Downloads folder. Your Mac asks once if that’s all right. Nothing there is moved or deleted.'}
        action=${reading ? html`<span class="state" data-state="connecting" role="status">Reading</span>` : look.on ? html`<${Live} state=${look.error ? 'error' : 'live'} words=${{ live: 'Watching', error: 'Problem' }} />` : html`<button type="button" class="button primary" disabled=${asking} onClick=${() => watch(true)}>Look in Downloads</button>`}>
        ${reading && html`<small>Reading ${reading}. A large export takes a minute.</small>`}
        <span class="ways"><button type="button" class="link" onClick=${() => input.current.click()}>Choose a file instead</button>${look.on && html`<button type="button" class="link" onClick=${() => watch(false)}>Stop watching</button>`}</span><//>
    </ol>
    <input ref=${input} type="file" accept=".zip,.json" multiple hidden onChange=${(e) => { take([...e.target.files]); e.target.value = ''; }} />
    ${[...new Set([...errors, look.error])].filter(Boolean).map((e) => html`<p class="error-text" role="alert" key=${e}>${e}</p>`)}</div>`;
}
/** Claude first sends a small list. Its links open in the browser, where you're signed in. */
function Links({ links }) {
  const name = (n) => (/^projects/.test(n) ? 'Projects' : /^design/.test(n) ? 'Claude Design chats' : `Chats${+(n.match(/-(\d+)/)?.[1] || 0) ? `, part ${+n.match(/-(\d+)/)[1] + 1}` : ''}`);
  if (links.expired) return html`<span class="notice">The links Claude sent have run out. Start again with step 1.</span>`;
  if (!links.items.length) return html`<span class="notice">Claude sent a list of links as “manifest.json”. Open it and download the parts called “conversations” and “projects”.</span>`;
  return html`<span class="notice"><span>Claude sent a list of links first. ${links.items.length === 1 ? 'Download this one' : 'Download these, one at a time'}:</span><span class="ways">${links.items.map((l) => html`<${Out} button key=${l.name} href=${l.url}>${name(l.name)}<//>`)}</span></span>`;
}

/** New chats: the AI itself sends a short version of every reply. */
function Fresh({ ai, d, onDone }) {
  const s = SITE[ai], off = d.state === 'off', last = d.last[ai], old = !off && !d.addresses[ai]; // a mailbox from before this AI was in the app
  const [open, setOpen] = useState(false);
  return html`<div class="way"><${LitLine} value=${last} class="tall"><span><b>${s.only && !last ? 'New chats' : 'New chats, by themselves'}</b><small>${last ? `Last note ${since(last)}, from ${s.works ? NAME[ai] : s.where}.` : s.only ? s.only[0] : `After each reply, ${NAME[ai]} sends a short version of it here. ${s.works || `Works on ${s.where}.`}`}</small></span>
      ${last && !open ? html`<span class="pair"><${Live} state=${d.state} words=${WORDS} /><button type="button" class="link" aria-expanded="false" onClick=${() => setOpen(true)}>Steps</button></span>` : s.only && !open ? null : html`<button type="button" class="button" aria-expanded=${open} onClick=${() => setOpen(!open)}>${open ? 'Hide steps' : 'Set up'}</button>`}<//>
    ${s.only && !last && !open && html`<p class="quiet"><button type="button" class="link" aria-expanded="false" onClick=${() => setOpen(true)}>${s.only[1]}</button></p>`}
    ${open && (off || old ? html`<div class="padded"><p>${old ? `Your mailbox is from before ${NAME[ai]} was here. Set it up once more to give ${NAME[ai]} an address too. The other addresses stay as they are.` : html`The notes go through a small mailbox on your own free Cloudflare account, so nobody else holds them. You set it up once, for all your AIs.`}</p>
        <ol><li><${Out} href=${TOKEN}>Create a token at Cloudflare<//>. The rights are filled in already. The app uses it once and doesn’t save it.</li><li>Paste it here.</li></ol><${SetUp} onDone=${onDone} /></div>`
      : html`<ol class="how"><${Step} n="1" text=${s.add} /><${Step} n="2" text=${s.paste}><${Copy} text=${d.addresses[ai]} done="Address copied." /><//><${Step} n="3" text=${s.say}><${Copy} words text=${SENTENCE} done="Sentence copied." /><//></ol><p class="quiet">${s.note}</p>`)}
    ${!off && (!s.only || last || open) && html`<${Mailbox} d=${d} />`}
    ${s.phone && html`<div class="line tall"><span><b>${s.phone[0]}</b><small>${s.phone[1]}</small></span><${Out} button href=${s.phone[2]}>${s.phone[3]}<//></div>`}
    <div class="line tall"><span><b>Here in the app</b><small>What you and ${NAME[ai]} write here is live and complete. It runs on your ${NAME[ai]} plan.</small></span><a class="button" href=${`#/groups/new?with=${ai}`}>New chat with ${NAME[ai]}</a></div></div>`;
}
function Mailbox({ d }) {
  const [off, setOff] = useState(false);
  return html`<div class="line tall"><span class="with-face"><${Logo} name="cloudflare" size=${24} /><span><b>Mailbox</b><small>${d.error || `On your Cloudflare account ${d.account}`}</small></span></span><span class="pair"><${Out} href=${d.manage}>Open<//><button type="button" class="link danger" onClick=${() => setOff(true)}>Turn off</button></span></div>
    ${off && html`<${Confirm} title="Turn off new website chats?" text="The mailbox is emptied and this app stops reading it. Chats that already arrived stay. Remove the connector from each AI too, so it stops sending." action="Turn off" cancel="Keep on" onClose=${() => setOff(false)} onConfirm=${async () => { await call('mailbox/off', {}); toast('New website chats are off.'); }} />`}`;
}

const TOKEN = `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${encodeURIComponent(JSON.stringify([{ key: 'workers_scripts', type: 'edit' }, { key: 'account_settings', type: 'read' }]))}&accountId=%2A&zoneId=all&name=${encodeURIComponent('AI Command Center setup')}`;
/** One field at a time: the token first, the rest only if Cloudflare leaves a choice. */
function SetUp({ onDone }) {
  const [v, setV] = useState({ token: '', account: '', subdomain: '' }), [need, setNeed] = useState(null), [error, setError] = useState(null), [busy, setBusy] = useState(false);
  const set = (patch) => { setV((o) => ({ ...o, ...patch })); setError(null); };
  const send = async (e) => {
    e.preventDefault();
    if (!v.token.trim()) return setError('Paste the token first.');
    if (need?.need === 'account' && !v.account) return setError('Choose an account.');
    setBusy(true); setError(null);
    try { const r = await call('mailbox/setup', { token: v.token.trim(), ...(v.account && { account: v.account }), ...(v.subdomain && { subdomain: v.subdomain.trim().toLowerCase() }) }); if (r.need) setNeed(r); else { toast('The mailbox is ready. Now connect your AIs.'); await onDone(); } } catch (x) { setError(x.message); }
    setBusy(false);
  };
  return html`<form class="token-form" onSubmit=${send}><label class="stack"><span>Cloudflare token</span><input class="field" type="password" autocomplete="off" spellcheck="false" value=${v.token} aria-invalid=${!!error} aria-describedby=${error ? 'mailbox-error' : null} onInput=${(e) => set({ token: e.target.value })} /></label>
    ${need?.need === 'account' && html`<label class="stack"><span>Which account?</span><select class="field" value=${v.account} onChange=${(e) => set({ account: e.target.value })}><option value="">Choose</option>${need.accounts.map((a) => html`<option key=${a.id} value=${a.id}>${a.name}</option>`)}</select></label>`}
    ${need?.need === 'subdomain' && html`<label class="stack"><span>Pick a name for your address at Cloudflare. It ends in .workers.dev.</span><input class="field" autocomplete="off" spellcheck="false" placeholder="for example, my-lab" value=${v.subdomain} onInput=${(e) => set({ subdomain: e.target.value })} /></label>`}
    ${error && html`<p class="error-text" id="mailbox-error" role="alert">${error}</p>`}
    <div class="pair"><button class="button primary" disabled=${busy}>${busy ? 'Setting up' : 'Set up mailbox'}</button>${busy && html`<small class="quiet" role="status">This can take a minute.</small>`}</div></form>`;
}

function History({ list }) {
  if (!list.length) return null;
  return html`<section class="inset"><h2>Exports that came in</h2><div>${list.map((i) => html`<${LitLine} key=${i.name + i.at} value=${i.at}><span class="cut" title=${i.name}>${i.name}</span><small>${i.error || `${say(i)}, ${ago(i.at)}`}</small><//>`)}</div></section>`;
}
