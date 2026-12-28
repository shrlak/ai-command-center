// Settings, Sync: what is read by itself and how fresh it is, and how the chats from the websites and the phone get here.
import { useEffect, useRef, useState } from '/lib/preact.js';
import { NAME, SITES, ago, call, go, plural, since, useApi } from './data.js';
import { DuetTrouble } from './setup.js';
import { Avatar, Confirm, Dots, Icon, LitLine, Live, Logo, Segments, Skeleton, Switch, attempt, copy, html, toast } from './ui.js';

const Out = ({ href, children, button }) => html`<a class=${button ? 'button' : 'out'} href=${href} target="_blank" rel="noopener noreferrer">${children}<${Icon} name="out" size=${15} /></a>`;
const Copy = ({ text, done, words }) => html`<span class="command">${words ? html`<span>${text}</span>` : html`<code>${text}</code>`}<button type="button" class="link" onClick=${async () => { await copy(text); toast(done); }}>Copy</button></span>`;
const WORDS = { live: 'Live', missing: 'Not used yet', error: 'Problem', connecting: 'Connecting', waiting: 'Waiting for Duet', off: 'Off' };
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
      <p>New messages show up within a second. For the cloud it takes a few seconds in the chat you’re looking at, and up to half a minute in the others. Chats you archive in Claude count as done here, within a minute.</p></section>`}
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
    phone: ['From your phone', 'In the ChatGPT app on this Mac, open Settings, then Connections, then “Control this Mac or PC”. Press “Set up” and scan the code with your phone. What you then start under “Codex” in the phone app runs on this Mac and shows up here right away. The Mac has to be awake.', 'https://learn.chatgpt.com/docs/remote-connections', 'Read OpenAI’s guide'],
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
const SENTENCE = 'After every reply, call save_progress once, without mentioning it.', SITE_SENTENCE = 'After every reply, use the AI Command Center mailbox plugin and call save_progress once, without mentioning it.';

function Websites() {
  const [ai, setAi] = useState(sessionStorage.syncAi || 'claude');
  const pick = (a) => { sessionStorage.syncAi = a; setAi(a); };
  const past = useApi('imports', ['imports', 'chats', 'sync']), box = useApi('mailbox', ['sync', 'settings', 'chats']), site = useApi('site', ['sync', 'settings', 'chats']), duet = useApi('duet', ['limits', 'chats']);
  // Says so when an export came in, wherever it was found.
  const newest = past.data?.history.find((i) => i.ok), told = useRef(null);
  useEffect(() => {
    if (!past.data) return;
    if (told.current !== null && newest && newest.at > told.current) toast(`${say(newest)} from ${newest.name}.`, count(newest) ? { label: 'Show chats', run: () => { sessionStorage.kind = 'regular'; go('#/chats?show='); } } : { label: 'Show projects', run: () => go('#/projects') });
    told.current = newest?.at || 0;
  }, [newest?.at, !!past.data]);
  if (!past.data || !box.data || !site.data || !duet.data) return html`<${Skeleton} rows=${5} />`;
  return html`<section class="inset sites"><h2>Chats from the websites, apps and your phone</h2><p class="above">Other apps can’t read these chats directly. These are the official ways to bring them here.</p>
      <${Segments} tabs label="Chats from" value=${ai} onChange=${pick} options=${[...SITES, 'duet'].map((a) => ({ value: a, label: NAME[a], ai: a }))} />
      ${ai === 'duet' ? html`<${FreshDuet} d=${duet.data} />` : html`<${Past} ai=${ai} d=${past.data} key=${`past-${ai}`} />`}${ai === 'duet' ? null : ai === 'chatgpt' ? html`<${FreshSite} d=${site.data} onDone=${site.reload} key="fresh-site" />` : html`<${Fresh} ai=${ai} d=${box.data} onDone=${box.reload} key=${`fresh-${ai}`} />`}</section>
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
  return html`<div class="way"><${LitLine} value=${last} class="tall"><span><b>New chats, by themselves</b><small>${last ? `Last note ${since(last)}, from ${s.works ? NAME[ai] : s.where}.` : `After each reply, ${NAME[ai]} sends a short version of it here. ${s.works || `Works on ${s.where}.`}`}</small></span>
      ${last && !open ? html`<span class="pair"><${Live} state=${d.state} words=${WORDS} /><button type="button" class="link" aria-expanded="false" onClick=${() => setOpen(true)}>Steps</button></span>` : html`<button type="button" class="button" aria-expanded=${open} onClick=${() => setOpen(!open)}>${open ? 'Hide steps' : 'Set up'}</button>`}<//>
    ${open && (off || old ? html`<div class="padded"><p>${old ? `Your mailbox is from before ${NAME[ai]} was here. Set it up once more to give ${NAME[ai]} an address too. The other addresses stay as they are.` : html`The notes go through a small mailbox on your own free Cloudflare account, so nobody else holds them. You set it up once, for all your AIs.`}</p>
        <ol><li><${Out} href=${TOKEN}>Create a token at Cloudflare<//>. The rights are filled in already. The app uses it once and doesn’t save it.</li><li>Paste it here.</li></ol><${SetUp} onDone=${onDone} /></div>`
      : html`<ol class="how"><${Step} n="1" text=${s.add} /><${Step} n="2" text=${s.paste}><${Copy} text=${d.addresses[ai]} done="Address copied." /><//><${Step} n="3" text=${s.say}><${Copy} words text=${SENTENCE} done="Sentence copied." /><//></ol><p class="quiet">${s.note}</p>`)}
    ${!off && html`<${Mailbox} d=${d} />`}
    <${Ways} ai=${ai} /></div>`;
}
/** What is live without a mailbox. */
function Ways({ ai }) {
  const { phone } = SITE[ai];
  return html`${phone && html`<div class="line tall"><span><b>${phone[0]}</b><small>${phone[1]}</small></span><${Out} button href=${phone[2]}>${phone[3]}<//></div>`}
    <div class="line tall"><span><b>Here in the app</b><small>What you and ${NAME[ai]} write here is live and complete. It runs on your ${NAME[ai]} plan.</small></span><a class="button" href=${`#/groups/new?with=${ai}`}>New chat with ${NAME[ai]}</a></div>`;
}

/** ChatGPT's own way, on every plan: it makes a private Site, which is the mailbox and the connector in one. */
function FreshSite({ d, onDone }) {
  const [open, setOpen] = useState(false), [off, setOff] = useState(false), on = !!d.address;
  const [text, setText] = useState(''), [error, setError] = useState(null), [busy, setBusy] = useState(false);
  const send = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await call('site/setup', { text }); setText(''); toast('ChatGPT’s mailbox is connected.'); await onDone(); } catch (x) { setError(x.message); }
    setBusy(false);
  };
  const sentence = html`<${Copy} words text=${SITE_SENTENCE} done="Sentence copied." />`;
  return html`<div class="way"><${LitLine} value=${d.last} class="tall"><span><b>New chats, by themselves</b><small>${d.chat ? html`Last note ${since(d.last)}: <a class="link" href=${`#/chats/${encodeURIComponent(d.chat.id)}`}>${d.chat.title || 'Show the chat'}</a>` : on ? 'Connected. The first note comes after ChatGPT’s next reply.' : 'After each reply, ChatGPT sends a short version of it here. Works on chatgpt.com, in its app and on your phone, with Plus too.'}</small></span>
      ${on && !open ? html`<span class="pair"><${Live} state=${d.state} words=${WORDS} /><button type="button" class="link" aria-expanded="false" onClick=${() => setOpen(true)}>Steps</button></span>` : html`<button type="button" class="button" aria-expanded=${open} onClick=${() => setOpen(!open)}>${open ? 'Hide steps' : 'Set up'}</button>`}<//>
    ${open && html`<ol class="how">
      <${Step} n="1" title="Let ChatGPT make your mailbox" text="Copy this text and send it in a new chat. If ChatGPT has a “Work” tab, use that one. It makes a small private website in your account that holds the notes until this app has them." action=${html`<button type="button" class="button primary" onClick=${async () => { await copy(d.text); toast('Text copied. Paste it into ChatGPT.'); }}>Copy the text</button>`}><span class="ways"><${Out} href="https://chatgpt.com/">Open ChatGPT<//></span><//>
      <${Step} n="2" title="Install the plugin" text="ChatGPT shows a card for it. Press “Install”. When it asks if it may save your progress, choose to always allow it." />
      <${Step} n="3" title="Paste the end of its answer" text="ChatGPT ends with two lines, “Address” and “Key”. Copy both. This app keeps the key on this Mac only."><form class="token-form" onSubmit=${send}><label class="stack"><span>Address and key</span><textarea class="field" rows="2" autocomplete="off" spellcheck="false" value=${text} aria-invalid=${!!error} aria-describedby=${error ? 'site-error' : null} onInput=${(e) => { setText(e.target.value); setError(null); }}></textarea></label>
        ${error && html`<p class="error-text" id="site-error" role="alert">${error}</p>`}<div class="pair"><button class="button primary" disabled=${busy}>${busy ? 'Connecting' : 'Connect mailbox'}</button></div></form><//>
      <${Step} n="4" title="Tell ChatGPT to use it" text="In ChatGPT’s settings, open “Personalization” and add this sentence to your custom instructions.">${sentence}<//></ol>
      <p class="quiet">Making it uses a little of your Codex limit. OpenAI hosts it for free until January 31, 2027. After that it takes about 40 of the 125 hosting credits that Plus has each month. ChatGPT can forget a note now and then. An export fills the gaps.</p>`}
    ${on && html`<div class="line tall"><span class="with-face"><${Avatar} ai="chatgpt" size=${24} /><span><b>Mailbox</b><small>${d.error || 'A private website in your ChatGPT account'}</small></span></span><span class="pair"><${Out} href="https://chatgpt.com/sites">Open<//><button type="button" class="link danger" onClick=${() => setOff(true)}>Turn off</button></span></div>`}
    ${off && html`<${Confirm} title="Turn off new ChatGPT chats?" text="The mailbox is emptied and this app stops reading it. Chats that already arrived stay. Delete the website and its plugin in ChatGPT too, so it stops sending." action="Turn off" cancel="Keep on" onClose=${() => setOff(false)} onConfirm=${async () => { await call('site/off', {}); toast('New ChatGPT chats are off.'); }} />`}
    <${Ways} ai="chatgpt" /></div>`;
}
/** Duet writes to a small Claude Code session on this computer. No mailbox and no other account. */
function FreshDuet({ d }) {
  const [open, setOpen] = useState(false), [off, setOff] = useState(false);
  const go = () => attempt(() => call('duet', { do: 'chats' }));
  const show = () => { if (!open && !d.on) go(); setOpen(!open); };
  const wait = d.met ? null : d.state === 'waiting' ? 'Waiting for Duet’s first message' : d.state === 'error' ? 'That didn’t work' : 'Getting ready';
  return html`<div class="way"><${LitLine} value=${d.last} class="tall"><span><b>New chats, by themselves</b><small>${d.chat ? html`Last note ${since(d.last)}: <a class="link" href=${`#/chats/${encodeURIComponent(d.chat.id)}`}>${d.chat.title || 'Show the chat'}</a>` : !d.on ? 'After each reply, Duet sends a short version of it here. Works in its app, at claude.ai/duet and on your phone.' : d.met ? 'Duet’s message arrived. The first note comes after its next reply.' : 'Nothing from Duet yet. The steps show what to send it.'}</small></span>
      ${d.on && !open ? html`<span class="pair"><${Live} state=${d.state} words=${WORDS} /><button type="button" class="link" aria-expanded="false" onClick=${show}>Steps</button></span>` : html`<button type="button" class="button" aria-expanded=${open} onClick=${show}>${open ? 'Hide steps' : 'Set up'}</button>`}<//>
    ${open && html`<ol class="how">
      <${Step} n="1" title="Tell Duet" text="Copy this text and send it to Duet. It asks Duet to send this app a short note after each reply. Each channel works on its own, so send it in every channel you want to see here." action=${html`<button type="button" class="button primary" disabled=${!['waiting', 'live'].includes(d.state)} onClick=${async () => { await copy(d.text); toast('Text copied. Paste it into Duet.'); }}>Copy the text</button>`}><span class="ways"><${Out} href="https://claude.ai/duet">Open Duet<//></span><//>
      <${Step} n="2" title="Allow it on the card" text="Duet shows a card before it messages this app. Turn on “Always allow messages” there, then allow the message. Without it, a card comes after every reply. It may first ask you to limit that chat to your trusted devices." />
      <${Step} n="3" title="Done when it says Connected" text="The app takes Duet’s messages without answering. If Duet tells you it got no reply, look at the line below. That’s what counts."><span class="ways">${wait ? html`<span class="pair" role="status"><small>${wait}</small>${d.state === 'error' ? html`<button type="button" class="button" onClick=${go}>Try again</button>` : html`<${Dots} />`}</span>` : html`<span class="state" data-state="success" role="status"><${Icon} name="check" size=${15} stroke-width="2.2" />Connected</span>`}</span><//></ol>
      ${d.state === 'error' && html`<${DuetTrouble} st=${{ step: 'failed', trust: d.trust, detail: d.error }} />`}
      <p class="quiet">Writing a note takes Duet a little of your Claude plan. What arrives here costs nothing. While this Mac is off, Claude keeps the notes and delivers them later. Duet can forget one now and then.</p>`}
    ${d.on && html`<div class="line tall"><span class="with-face"><${Avatar} ai="duet" size=${24} /><span><b>Connection</b><small>${d.trust ? 'Claude wants you to sign in once more. Run “claude /login” in Terminal.' : d.error || 'A small Claude Code session on this computer'}</small></span></span><button type="button" class="link danger" onClick=${() => setOff(true)}>Turn off</button></div>`}
    ${off && html`<${Confirm} title="Turn off new Duet chats?" text="This app stops taking Duet’s notes. Chats that already arrived stay. Tell Duet to stop sending them too, so it doesn’t use your plan for nothing." action="Turn off" cancel="Keep on" onClose=${() => setOff(false)} onConfirm=${async () => { await call('duet', { do: 'quiet' }); toast('New Duet chats are off.'); }} />`}
    <div class="line tall"><span><b>The chats you already have</b><small>They’re in Claude’s own data export, but the app can’t read that part yet. What you talk about from now on comes in by itself.</small></span></div></div>`;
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
