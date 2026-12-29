// One chat: what was said so far, what's being written right now, and the box to go on with it.
import { useEffect, useLayoutEffect, useRef, useState } from '/lib/preact.js';
import { MAY, NAME, SOURCE, call, faceOf, home, on, stamp, useApi } from './data.js';
import { Again } from './again.js';
import { Avatar, Bar, Dots, Empty, Icon, Markdown, Skeleton, attempt, calm, copy, html, spring, toast, neat } from './ui.js';
import { Composer, fly, takeOff } from './composer.js';
import { Did } from './did.js';
import { Attached, apart } from './files.js';
import { HandOver } from './hand.js';
import { Models } from './models.js';
import { readable } from './pick.js';
import { Command } from './setup.js';
import { useSkills } from './skills.js';
import { SideButton } from './sides.js';
import { compose } from './turns.js';

const HOW = { claude: 'Claude asks before most commands.', chatgpt: 'ChatGPT’s commands can only change this folder.', gemini: 'Gemini’s commands run closed off from the rest of your computer.', grok: 'Grok changes files in this folder, but runs no commands.' };
const WANTS = { run: 'run a command', change: 'change a file', read: 'read a file', use: 'use a tool' };
const size = (t) => t.parts.reduce((n, p) => n + (p || '').length, 0);

/** The chat with everything you've scrolled up to, and your messages in progress. News about those comes many times a second, without asking again. */
function useChat(id) {
  const chat = useApi(`chat?id=${encodeURIComponent(id)}`, ['chats']);
  const [, redraw] = useState(0);
  const now = useRef({ kept: [], steps: [], more: null, news: new Map(), from: null, quiet: true, timer: 0 }).current, d = chat.data;
  useEffect(() => {
    const off = on((e) => {
      if (e.type !== 'chat-delta' || e.id !== id) return;
      // While text is coming in, it speaks for itself. When it pauses, the dots come back.
      if (size(e.turn) > size(now.news.get(e.turn.id) || { parts: [] })) { now.quiet = false; clearTimeout(now.timer); now.timer = setTimeout(() => { now.quiet = true; redraw((n) => n + 1); }, 1500); }
      now.news.set(e.turn.id, e.turn); redraw((n) => n + 1);
    });
    return () => { off(); clearTimeout(now.timer); };
  }, [id]);
  if (d && now.from !== d) {
    now.from = d; now.more ??= d.more;
    const first = d.messages[0]?.seq ?? 0;
    now.kept = [...now.kept.filter((m) => m.seq < first), ...d.messages];
    now.steps = [...now.steps.filter((s) => now.more !== false && d.more && s.after < first), ...d.steps];
  }
  /** ready(messages): called right before they are drawn. */
  const older = async (ready) => { const r = await call(`chat?id=${encodeURIComponent(id)}&before=${now.kept[0].seq}`); now.kept = [...r.messages, ...now.kept]; now.steps = [...r.steps, ...now.steps]; now.more = r.more; ready(r.messages); redraw((n) => n + 1); };
  const turns = (d?.turns || []).map((t) => { const n = now.news.get(t.id); return n && t.state === 'working' && size(n) >= size(t) ? n : t; });
  return { ...chat, d, turns, messages: now.kept, steps: now.steps, more: now.more, older, quiet: now.quiet };
}

/** While the chat is in front of you, what arrives in it is read. In a hidden window, or behind another one, it stays new. */
function useReading(id, there) {
  useEffect(() => {
    if (!there) return undefined;
    let on = false;
    const tell = (now) => { on = now; call('chat/read', { id, on }).catch(() => {}); };
    const look = () => { const now = document.visibilityState === 'visible' && document.hasFocus(); if (now !== on) tell(now); };
    const events = [[window, 'focus'], [window, 'blur'], [document, 'visibilitychange']], timer = setInterval(() => { if (on) tell(true); else look(); }, 20_000);
    for (const [t, e] of events) t.addEventListener(e, look);
    look();
    return () => { clearInterval(timer); for (const [t, e] of events) t.removeEventListener(e, look); if (on) tell(false); };
  }, [id, there]);
}

const Face = ({ ai, show = true, children, ...p }) => html`<div class="msg" data-you="false" data-ai=${ai} ...${p}><span class="msg-face" /><div class="msg-body"><div class="bubble-wrap">${show && html`<${Avatar} ai=${ai} size=${30} />`}${children}</div></div></div>`;

function Said({ item, ai, first, last, fresh }) {
  const ref = useRef(), you = item.role === 'user', { text, files } = you ? apart(item.text) : item;
  useLayoutEffect(() => {
    if (!fresh || calm()) return;
    if (you) fly(ref.current); else ref.current.animate([{ transform: 'scale(.55)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 520, easing: spring('pop') });
  }, []);
  return html`<div class="msg" data-you=${you} data-first=${first} data-last=${last}>${!you && html`<span class="msg-face" />`}<div class="msg-body">${you && html`<${Attached} files=${files} />`}<div class="bubble-wrap">${!you && last && html`<${Avatar} ai=${ai} size=${30} />`}<div class="bubble" ref=${ref}>${you ? html`<span class="you-text">${neat(text)}</span>` : html`<${Markdown} text=${item.text} />`}</div></div></div></div>`;
}
const Working = ({ ai, first, activity }) => html`<${Face} ai=${ai} data-first=${first} data-last="true"><div class="at-work"><div class="bubble" data-typing="true"><span class="sr">${NAME[ai]} is working</span><${Dots} /></div>${activity && html`<small>${activity}</small>`}</div><//>`;

/** “Claude wants to run a command”, and your answer. */
const Asks = ({ ai, first, ask, onAnswer }) => html`<${Face} ai=${ai} data-first=${first} data-last="true"><div class="ask" role="group" aria-label=${`${NAME[ai]} needs your OK`}><b>${NAME[ai]} wants to ${WANTS[ask.verb]}</b><code>${ask.what}</code>${ask.why && html`<small>${ask.why}</small>`}
  <div class="msg-actions"><button type="button" class="button primary" onClick=${() => onAnswer(true)}>Allow</button><button type="button" class="button" onClick=${() => onAnswer(false)}>Don’t allow</button></div></div><//>`;

/** Your message didn't get an answer, or you stopped it. */
function Ended({ id, ai, item, first, same, busy, side }) {
  const { turn, sent, begun } = item, failed = turn.state === 'failed', goOn = begun && same;
  const again = () => attempt(() => call('chat/retry', { id, turn: turn.id }));
  const anew = () => attempt(async () => { const r = await call('chat/say', { id, text: turn.text, fresh: true }); await call('chat/drop', { id, turn: turn.id }); side.open('chats', r.id); });
  const links = html`${!busy && (turn.gone ? html`<button type="button" class="link" onClick=${anew}>Go on in a new chat</button>` : html`<button type="button" class="link" onClick=${again}>${goOn ? 'Go on' : 'Send again'}</button>`)}
    <button type="button" class="link" onClick=${() => attempt(() => call('chat/drop', { id, turn: turn.id }))}>${sent ? 'Hide' : 'Remove message'}</button>`;
  return html`<${Face} ai=${ai} show=${first} data-first=${first} data-last="true">${failed ? html`<div class="msg-error" role="alert"><${Icon} name="warn" size=${16} /><span><b>${NAME[ai]} couldn’t ${begun ? 'finish' : 'answer'}.</b> ${turn.error}<span class="ways-on">${links}</span></span></div>`
    : html`<small class="msg-note">${turn.error || 'Stopped.'} <span class="ways-on">${links}</span></small>`}<//>`;
}

/** A chat from the cloud whose messages aren't here yet. */
const Fetching = ({ c, error, trust, says, elsewhere }) => (error ? html`<${Empty} icon="cloud" title=${trust ? 'Sign in once to open this chat' : elsewhere ? 'This chat only opens in Claude' : 'The messages couldn’t be fetched'} text=${trust ? 'Claude can use your computer in this chat, so it only opens on computers you trust.' : error}>
    ${trust && html`<div class="setup"><ol><li>Run this in Terminal:<${Command} text="claude /login" /></li><li>Choose your Claude account and sign in.</li><li>Come back here within 10 minutes. The messages show up by themselves.</li></ol>${says && html`<p style="margin-top:12px">Claude Code says: “${says}”</p>`}</div>`}<span class="pair"><button type="button" class="button" onClick=${() => attempt(() => call('cloud/fetch', { id: c.id }))}>Try again</button><a class="button" href=${c.url} target="_blank" rel="noopener noreferrer">Open website</a></span><//>`
  : html`<div role="status"><span class="sr">Fetching the messages from claude.ai</span><${Skeleton} kind="bubbles" rows=${5} /></div>`);

/** What you should know before you write. One thing at a time, the most important first. */
function note(d, side) {
  const c = d.chat, ai = NAME[faceOf(c)], tool = SOURCE[c.source];
  if (d.cloud?.gone) return 'This chat is archived at claude.ai. Your message starts a new chat in this app that knows everything above.';
  if (d.elsewhere === 'busy') return `${ai} is working in this chat in another window. You can write here once it’s done there.`;
  if (d.elsewhere === 'open') return c.source === 'codex' ? 'This chat is open in Codex. Close it there before you write here.' : `This chat is also open in another ${tool} window. That window won’t show what you write here.`;
  if (d.archived) return `This chat is in ${tool}’s archive. Your message brings it back.`;
  if (c.source === 'app') return d.from?.clipped ? `This chat is long, so ${ai} reads only its newest part.` : null;
  if (d.same) return null;
  if (d.next) return html`You went on with this chat here in the app. <a class="link" ...${side.link('chats', d.next)}>Open it</a>`;
  return `Your message starts a new chat in this app that knows everything above.${c.source.endsWith('-live') ? ` ${ai} sent only a short version of its replies, so it starts from that.` : ' The original stays as it is.'}`;
}

/** side: how this chat opens another one, and whether there's one next to it (sides.js). */
export function Chat({ id, state, side }) {
  const chat = useChat(id), { d, turns, messages, steps, more, quiet } = chat, c = d?.chat;
  const box = useRef(), stick = useRef(true), keep = useRef(null), keys = useRef(new Map()), seen = useRef(null);
  const [away, setAway] = useState(false), [picked, setPicked] = useState(null), [handing, setHanding] = useState(false);
  useReading(id, !!d);
  const skills = useSkills(c ? [c.provider] : [], !!state?.settings.extras && (d?.may === 'all' || (c?.provider === 'claude' && c.source !== 'app')));
  const end = () => { const el = box.current; if (el && keep.current == null && stick.current) el.scrollTop = el.scrollHeight; };
  useLayoutEffect(() => { const el = box.current; if (el && keep.current != null) { el.scrollTop = el.scrollHeight - keep.current; keep.current = null; } else end(); });
  // The newest message also stays in view while the message box grows.
  useEffect(() => { if (!box.current) return; const o = new ResizeObserver(end); o.observe(box.current); return () => o.disconnect(); }, [!!d]);
  const items = d ? compose(messages, turns, keys.current).filter((i) => i.turn?.state !== 'working' || quiet || i.turn.activity || i.turn.ask || !size(i.turn)) : [];
  if (d && !seen.current) seen.current = new Set(items.map((i) => i.key));
  useEffect(() => { for (const i of items) seen.current?.add(i.key); });
  if (chat.error && !d) return html`<${Empty} icon="warn" title="This chat can’t be shown" text=${chat.error}><button type="button" class="button" onClick=${chat.reload}>Try again</button>${side.two && html`<button type="button" class="button" onClick=${side.close}>Close this side</button>`}<//>`;

  const ai = c?.provider, face = faceOf(c), mine = turns.find((t) => t.state === 'working'), working = c?.status === 'working';
  const loadOlder = () => attempt(() => chat.older((list) => { const el = box.current; keep.current = el.scrollHeight - el.scrollTop; for (const m of list) seen.current.add(`m${m.seq}`); }));
  const mark = async (done) => { await attempt(() => call('chat/mark', { id, done })); toast(done ? 'Marked as done.' : 'Moved back to your chats.', { label: 'Undo', run: () => call('chat/mark', { id, done: !done }) }); };
  const say = async (text, files) => { stick.current = true; const r = await call('chat/say', { id, text, files }); if (r.id === id) await chat.reload(); else { takeOff(); side.open('chats', r.id); } };
  // The menu shows your choice at once, without waiting for the server.
  const pick = async (_, choice) => { setPicked(choice); if (await attempt(() => call('chat/pick', { id, ...choice }))) await chat.reload(); setPicked(null); };
  const answer = (ask, yes) => { box.current.focus({ preventScroll: true }); attempt(() => call('chat/answer', { id, ask, yes })); };
  // A chat from a website can be in one of the projects there. Exports often don't say which, so you can.
  const web = /-(export|live)$/.test(c?.source) ? (state?.projects || []).filter((p) => p.web === ai).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const about = d && note(d, side), dropIn = d?.from ? messages.findLast((m) => m.seq <= d.from.seq)?.seq : null;
  // As in the groups: under your newest message, whether the AI has seen it. If it couldn't, the reason stands there instead.
  const yours = items.findLast((i) => i.role === 'user'), after = yours ? items.slice(items.indexOf(yours) + 1) : [];
  const got = after.some((i) => i.role === 'assistant') || (mine ? mine.read : working || after.some((i) => i.turn?.read)), lost = !got && after.some((i) => i.turn?.state === 'failed' && i.turn.id !== d.again?.turn);
  // What it did stands after the message it came after. The newest of it also stands next to the dots while it works.
  const done = new Map();
  for (const s of steps) { if (!done.has(s.after)) done.set(s.after, []); done.get(s.after).push(s); }
  const latest = steps.at(-1)?.after >= (messages.at(-1)?.seq || 0) ? steps.at(-1).text : null;
  // A chat that was handed on keeps the faces of those who wrote in it before.
  const by = (item) => (item.seq != null && d.from?.voices?.find((v) => item.seq <= v.upTo)?.provider) || face;
  let lastAt = 0;
  const draw = (item, i) => {
    const prev = items[i - 1], next = items[i + 1], ours = (x) => (x ? x.role || 'assistant' : null), first = ours(prev) !== ours(item) || (item.role === 'assistant' && prev.seq === dropIn);
    if (item.turn && item.turn.id === d.again?.turn) return null; // the note at the end says it all
    if (item.turn) return item.turn.state !== 'working' ? html`<${Ended} key=${item.key} id=${id} ai=${ai} item=${item} first=${first} same=${d.same} busy=${!!mine} side=${side} />`
      : item.turn.ask ? html`<${Asks} key=${`${item.key}-${item.turn.ask.id}`} ai=${ai} first=${first} ask=${item.turn.ask} onAnswer=${(yes) => answer(item.turn.ask.id, yes)} />` : html`<${Working} key=${item.key} ai=${face} first=${first} activity=${item.turn.activity || latest} />`;
    const time = item.ts && item.ts - lastAt > 30 * 60_000;
    if (item.ts) lastAt = item.ts;
    const follow = ours(next) || (working && !mine ? 'assistant' : null);
    return html`${time && html`<p class="stamp" key=${`s${item.key}`}>${stamp(item.ts)}</p>`}<${Said} key=${item.key} item=${item} ai=${by(item)} first=${first || time} last=${follow !== item.role || (item.seq != null && item.seq === dropIn)} fresh=${!seen.current.has(item.key)} />
      ${item === yours && !lost && html`<p class="receipt" key="receipt">${got ? 'Read' : 'Delivered'}</p>`}
      ${item.seq != null && item.seq === dropIn && html`<p class="stamp" key="from"><b>${d.from.voices?.at(-1) && d.from.voices.at(-1).provider !== ai ? `${NAME[ai]} goes on from here` : 'Continued here'}</b>${!d.from.gone && html`<a class="link" ...${side.link('chats', d.from.id)}>See the original</a>`}</p>`}
      ${item.seq != null && done.has(item.seq) && html`<${Did} key=${`d${item.seq}`} steps=${done.get(item.seq)} />`}`;
  };
  return html`<div class="thread"><header class="thread-head"><a class="icon-button back" href="#/chats" aria-label="All chats"><${Icon} name="left" /></a>
      ${c && html`<div class="thread-title"><${Avatar} ai=${face} size=${40} /><span><b role="heading" aria-level="1">${c.title}</b><small>${[SOURCE[c.source] || NAME[ai], home(c), c.branch, c.source === 'chatgpt-export' && readable(c.model)].filter(Boolean).join(', ')}</small></span></div>
      ${!side.two && html`<${SideButton} side=${side} />`}<button type="button" class="icon-button" aria-label="Hand to another AI or a group" title="Hand to another AI or a group" onClick=${() => setHanding(true)}><${Icon} name="hand" size=${21} /></button>
      <button type="button" class="icon-button" aria-label=${c.pinned ? 'Unpin chat' : 'Pin chat'} aria-pressed=${c.pinned} title=${c.pinned ? 'Unpin chat' : 'Pin chat'} onClick=${() => attempt(() => call('chat/mark', { id, pinned: !c.pinned }))}><${Icon} name="pin" size=${20} fill=${c.pinned ? 'currentColor' : 'none'} /></button>
      <button type="button" class="button mark-done" onClick=${() => mark(c.status !== 'done')}><${Icon} name="check" size=${17} /><span>${c.status === 'done' ? 'Not done' : 'Mark as done'}</span></button>`}${side.two && html`<${SideButton} side=${side} />`}</header>
    ${c?.tasks && html`<div class="steps"><${Bar} ai=${ai} left=${(c.tasks.done / c.tasks.total) * 100} /><small class="num">${c.tasks.done} of ${c.tasks.total} steps done</small></div>`}
    <div class="scroller" ref=${box} tabindex="0" role="log" aria-label="Messages" aria-busy=${!d || (!!mine && !mine.ask)} onScroll=${(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; setAway(!stick.current); }}><div class="messages">
      ${!d ? html`<${Skeleton} kind="bubbles" rows=${5} />` : html`${more && html`<button type="button" class="link more" onClick=${loadOlder}>Show earlier messages</button>`}
      ${!more && d.cloud?.cut && html`<p class="chat-note" key="cut">This chat is long. What came before Claude’s last summary is only at <a class="link" href=${c.url} target="_blank" rel="noopener noreferrer">claude.ai</a>.</p>`}
      ${d.cloud && !d.cloud.here && !items.length && html`<${Fetching} key="fetching" c=${c} error=${d.cloud.error} trust=${d.cloud.trust} says=${d.cloud.says} elsewhere=${d.cloud.elsewhere} />`}${done.has(0) && html`<${Did} key="d0" steps=${done.get(0)} />`}${items.map(draw)}
      ${working && !mine && html`<${Working} key="elsewhere" ai=${face} first=${items.at(-1)?.role === 'user'} activity=${latest} />`}
      ${!mine && !working && html`<${Again} kind="chat" id=${id} note=${d.again || (d.stopped && { ...d.stopped, providers: [d.stopped.provider], offer: () => call('chat/go-on', { id }) })} onHand=${() => setHanding(true)} />`}`}</div></div>
    ${away && html`<button type="button" class="to-end" aria-label="Go to the newest message" onClick=${() => box.current.scrollTo({ top: box.current.scrollHeight, behavior: calm() ? 'auto' : 'smooth' })}><${Icon} name="down" /></button>`}
    ${d && html`<div class="foot">${about && html`<p class="chat-note">${about}</p>`}
      <${Composer} skills=${skills} placeholder=${d.same || c.source === 'app' ? `Message ${NAME[ai]}` : `Continue with ${NAME[ai]}`} label=${`Message ${NAME[ai]}`} draft=${`chat-${id}`} autofocus=${side.fresh} files=${c.source !== 'claude-cloud' && !c.source.startsWith('duet-')} onSend=${say} running=${!!mine} stopLabel=${`Stop ${NAME[ai]}`} hold=${mine ? `${NAME[ai]} is still answering. Send this when it’s done, or press Stop.` : null} onStop=${() => attempt(() => call('chat/stop', { id }))}
        tools=${d.model && html`<${Models} who=${[{ ai, ...d.model, ...(picked && { picked }) }]} state=${state} onPick=${pick} running=${!!mine || working} />`} />
      <div class="chat-foot">${d.same && c.cwd && html`<label><span class="sr">What ${NAME[ai]} may do in this chat</span><select value=${d.may} onChange=${(e) => attempt(() => call('chat/may', { id, may: e.target.value }))}>${Object.entries(MAY).map(([k, v]) => html`<option key=${k} value=${k}>${v}</option>`)}</select></label>${d.may === 'run' ? html`<small>${HOW[ai]}</small>` : d.may === 'all' && html`<small>Anywhere on this computer.</small>`}`}
        ${web.length > 0 && html`<label class="named">Project<select value=${web.find((p) => p.key === c.projectKey)?.id || ''} onChange=${(e) => attempt(() => call('chat/mark', { id, project: e.target.value }))}><option value="">None</option>${web.map((p) => html`<option key=${p.id} value=${p.id}>${p.name}${p.unnamed && p.hint ? ` (${p.hint})` : ''}</option>`)}</select></label>`}
        ${c.resume && html`<button type="button" class="link" onClick=${async () => { await copy(`${c.cwd ? `cd "${c.cwd}" && ` : ''}${c.resume}`); toast(d.cloud && c.repo ? `Command copied. Paste it into Terminal, in the folder of ${c.repo}.` : 'Command copied. Paste it into Terminal.'); }}>Copy command for Terminal</button>`}
        ${c.url && html`<a class="link" href=${c.url} target="_blank" rel="noopener noreferrer">Open website</a>`}</div></div>`}
    ${handing && c && html`<${HandOver} chat=${c} state=${state} onClose=${() => setHanding(false)} onDone=${(to) => { takeOff(); side.open('chats', to); }} />`}</div>`;
}
