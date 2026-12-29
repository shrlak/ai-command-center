import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from '/lib/preact.js';
import { AIS, GUESTS, NAME, able, ago, aiOf, call, clock, faceOf, go, list, on, plural, stamp, useApi, whose } from './data.js';
import { Avatar, Confirm, Dots, Empty, Failed, GroupAvatar, Icon, Markdown, Segments, Sheet, Skeleton, attempt, calm, html, spring, toast, useGlide, useLit, neat } from './ui.js';
import { Did } from './did.js';
import { Attached, apart } from './files.js';
import { Keep } from './keep.js';
import { Scheduled, When, soon, started, whenBody } from './schedule.js';
import { Composer, fly } from './composer.js';
import { Again, againLine } from './again.js';
import { Models } from './models.js';
import { PickPlaces, PlaceIcon, PlaceTokens, placeKey, placeWords, placesOf } from './places.js';
import { useSkills } from './skills.js';
import { SetUp } from './setup.js';
import { Chat } from './chat.js';
import { SideButton, Sides, useSides } from './sides.js';

/** The members of a group with their models, as the menu wants them, and the members after a choice in it. */
const chosen = (seats, ai, choice) => seats.map((s) => (s.provider === ai ? { ...s, ...choice } : s));
const roleName = (seat, roles) => (seat ? (seat.role === 'custom' ? seat.roleName || 'Own role' : roles?.[seat.role]?.name) || '' : '');

/** What stands on one side of the page: a chat, or a group. */
export const showSide = (state) => (kind, id, side) => (kind === 'groups' ? html`<${Thread} key=${id} id=${id} state=${state} side=${side} />` : html`<${Chat} key=${id} id=${id} state=${state} side=${side} />`);

export function Groups({ state, id, query }) {
  const s = useSides('groups', id, query);
  const rooms = useApi('rooms', ['rooms', 'room', 'room-message']), planned = useApi('schedule', ['schedule']).data || [];
  const ref = useRef();
  const items = rooms.data || [];
  useGlide(ref, items.map((r) => r.id).join());
  return html`<div class="split" data-detail=${!!id} data-two=${!!s.right}><aside class="list" aria-label="Groups">
      <div class="list-head"><h1>Groups</h1><a class="icon-button" href="#/groups/scheduled" aria-label="Scheduled tasks" title="Scheduled tasks" aria-current=${id === 'scheduled' ? 'page' : null}><${Icon} name="clock" size=${21} /></a><a class="icon-button compose" href="#/groups/new" aria-label="New group" title="New group"><${Icon} name="compose" size=${22} /></a></div>
      ${planned.some((t) => t.nextAt && !t.paused) && html`<a class="row slim planned-row" href="#/groups/scheduled"><${Icon} name="clock" size=${18} /><span class="row-main"><b>${plural(planned.filter((t) => t.nextAt && !t.paused).length, 'scheduled task')}</b></span><${Icon} name="right" size=${14} /></a>`}
      ${rooms.error ? html`<${Failed} error=${rooms.error} retry=${rooms.reload} />` : rooms.loading ? html`<${Skeleton} rows=${4} />` : items.length ? html`<ul class="rows" ref=${ref}>${items.map((r) => html`<${GroupRow} key=${r.id} r=${r} link=${s.row('groups', r.id)} />`)}</ul>`
        : html`<p class="quiet pad">Your group chats show up here.</p>`}</aside>
    <${Sides} s=${s} draw=${showSide(state)}>${id === 'scheduled' ? html`<${Scheduled} />` : id === 'new' ? html`<${NewGroup} state=${state} query=${query} key=${`${query.with || ''}${query.later || ''}`} />` : html`<${Empty} icon="groups" title="Put your AIs in one room" text="Give them something to work on. Each one takes a role, they talk it through, and one of them writes the final answer."><a class="button primary" href="#/groups/new">New group</a><//>`}<//></div>`;
}

function GroupRow({ r, link }) {
  const ref = useRef();
  useLit(ref, r.updatedAt);
  return html`<li data-key=${r.id}><a class="row" ref=${ref} data-ai=${r.last?.author} ...${link}>
        <${GroupAvatar} ais=${r.seats.map((s) => s.provider)} size=${46} /><span class="row-main"><span class="row-top"><b>${r.title}</b><time>${ago(r.updatedAt)}</time></span>
        <span class="row-text">${r.status === 'running' ? html`<${Dots} ais=${r.seats.map((s) => s.provider)} /> ${r.stage || 'Starting'}` : r.again ? againLine(r.again) : r.last ? `${r.last.author === 'you' ? 'You' : NAME[r.last.author]}: ${r.last.text}` : 'No messages'}</span></span></a></li>`;
}

// ---- One group chat ----
export function useRoom(id) {
  const [room, setRoom] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => { try { setRoom(await call(`room?id=${id}`)); setError(null); } catch (e) { setError(e.message); } }, [id]);
  useEffect(() => {
    load();
    return on((e) => {
      if (e.type === 'refresh') return load();
      if (e.id !== id) return;
      if (e.type === 'room') load();
      else if (e.type === 'room-message') setRoom((r) => { if (!r) return r; const i = r.messages.findIndex((m) => m.id === e.message.id); const messages = i < 0 ? [...r.messages.filter((m) => !(m.pending && e.message.author === 'you' && (m.files || m.text === e.message.text))), e.message] : r.messages.map((m) => (m.id === e.message.id ? e.message : m)); return { ...r, messages }; });
      else if (e.type === 'room-delta') setRoom((r) => (r ? { ...r, messages: r.messages.map((m) => (m.id === e.messageId && m.status === 'writing' ? { ...m, text: e.text, activity: e.activity, ...(e.steps && { steps: e.steps }) } : m)) } : r));
    });
  }, [id]);
  return { room, error, load, setRoom };
}

/** “ in sensor-logger”, or “ in 3 places”. */
const where = (places) => { const p = places.filter((x) => x.kind !== 'cloudflare'); return p.length === 1 ? ` in ${p[0].name}` : p.length ? ` in ${p.length} places` : ''; };
/** You stopped a discussion before anyone wrote the final answer. */
const unfinished = (room) => { const i = room.messages.findLastIndex((m) => m.author === 'you'), after = room.messages.slice(i + 1); return room.seats.length > 1 && after.some((m) => TALK.includes(m.stage)) && !after.some((m) => m.stage === 'final') && room.messages.some((m) => m.author !== 'you' && m.text && m.status === 'done'); };
const TALK = ['opening', 'discussion', 'pass'];
const STAGE = { opening: 'First thoughts', discussion: 'Discussion', final: 'Final answer', apply: 'Changes' };

/** Turns the messages into what is drawn: time stamps, runs by one speaker, and taps for “nothing to add”. */
function layout(messages) {
  const out = [];
  let stage = null, lastAt = 0;
  for (const m of messages) {
    if (m.stage === 'pass') { const prev = out.findLast((x) => x.type === 'message' && x.m.author !== 'you'); if (prev) { prev.taps.push(m.author); continue; } }
    const next = m.author === 'you' ? null : m.stage === 'reply' ? stage : m.stage;
    const time = m.at - lastAt > 20 * 60_000;
    if ((next && next !== stage) || time) out.push({ type: 'stamp', key: `s${m.id}`, label: next && next !== stage ? STAGE[next] : null, at: m.at });
    if (m.author === 'you') stage = null; else stage = next;
    lastAt = m.at;
    const prev = out.at(-1);
    const joined = prev?.type === 'message' && prev.m.author === m.author;
    if (joined) prev.last = false;
    out.push({ type: 'message', key: `m${m.key || m.id}`, m, first: !joined, last: true, taps: [] });
  }
  return out;
}

function Bubble({ item, room, roles, fresh, onRetry, onApply, running, keep }) {
  const { m, first, last, taps } = item;
  const ref = useRef(), was = useRef(null);
  const you = m.author === 'you', mine = you && apart(m.text), typing = m.status === 'writing' && !m.text;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!fresh || calm()) return;
    if (you) fly(el);
    else el.animate([{ transform: 'scale(.55)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 520, easing: spring('pop') });
  }, []);
  // The dots turn into the message instead of being swapped for it.
  useLayoutEffect(() => {
    const el = ref.current, r = { w: el.offsetWidth, h: el.offsetHeight };
    if (was.current?.typing && !typing && !calm()) el.animate([{ clipPath: `inset(${Math.max(0, r.h - was.current.h)}px ${Math.max(0, r.w - was.current.w)}px 0 0 round 18px)` }, { clipPath: 'inset(0 0 0 0 round 18px)' }], { duration: 460, easing: spring('soft') });
    was.current = { typing, ...r };
  });
  const seat = room.seats.find((s) => s.provider === m.author);
  const limit = m.status === 'failed' && m.detail?.limit && !m.detail.busy, failed = m.status === 'failed' && !limit, stopped = m.status === 'stopped';
  // What's waiting for a limit is asked again together, from the note at the end.
  const covered = room.again && m.id > room.again.from && m.detail?.limit;
  const face = !you && last && html`<${Avatar} ai=${m.author} size=${30} />`;
  // Whoever may do everything has already done the work. Without Git nobody can tell what changed, so take its word.
  const changed = m.detail?.after?.filter((a) => !m.detail.before?.some((b) => b.file === a.file && b.state === a.state)) || [];
  const did = m.detail?.free && (changed.length > 0 || !m.detail.after);
  return html`<div class="msg" data-you=${you} data-first=${first} data-last=${last} data-kind=${m.kind} data-ai=${you ? null : m.author}>
    ${!you && html`<span class="msg-face" />`}
    <div class="msg-body">${!you && first && html`<span class="msg-name"><b>${NAME[m.author]}</b> ${roleName(seat, roles)}</span>`}
      ${you && html`<${Attached} files=${mine.files} />`}
      ${(m.text || typing) && html`<div class="bubble-wrap">${face}<div class="bubble" ref=${ref} data-typing=${typing}>
        ${typing ? html`<span class="sr">${NAME[m.author]} is writing</span><${Dots} />` : you ? html`<span class="you-text">${neat(mine.text)}</span>` : html`<${Markdown} text=${m.text} />`}</div>
        ${taps.length > 0 && html`<span class="taps" aria-hidden="true">${taps.map((a) => html`<i key=${a} data-ai=${a}><${Icon} name="check" size=${13} stroke-width="3" /></i>`)}</span>`}</div>`}
      ${!m.text && !typing && html`<div class="bubble-wrap" ref=${ref}>${(stopped || limit) && face}</div>`}
      ${m.detail?.note && html`<small class="msg-note">${m.detail.note}</small>`}
      ${taps.length > 0 && html`<small class="msg-note">${list(taps.map((a) => NAME[a]))} ${taps.length === 1 ? 'has' : 'have'} nothing to add</small>`}
      ${m.status === 'writing' && m.activity && html`<small class="msg-note" data-now="true">${m.activity}</small>`}
      ${m.steps?.length > (m.status === 'writing' ? 1 : 0) && html`<${Did} steps=${m.steps} />`}
      ${failed && html`<div class="msg-error" role="alert">${!m.text && face}<${Icon} name="warn" size=${16} /><span><b>${NAME[m.author]} couldn’t answer.</b> ${m.error}${!running && !covered && html`<span class="ways-on"><button type="button" class="link" onClick=${() => onRetry(m)}>Try again</button></span>`}</span></div>`}
      ${limit && html`<small class="msg-note">No answer, the limit was used up. ${!running && !covered && html`<button type="button" class="link" onClick=${() => onRetry(m)}>Ask again</button>`}</small>`}
      ${stopped && html`<small class="msg-note">Stopped. ${!running && html`<button type="button" class="link" onClick=${() => onRetry(m)}>Ask again</button>`}</small>`}
      ${changed.length > 0 && html`<div class="files"><b>${plural(changed.length, 'file')} changed</b>${changed.slice(0, 8).map((f) => html`<code key=${f.file}>${f.file}</code>`)}${changed.length > 8 && html`<small>and ${changed.length - 8} more</small>`}</div>`}
      ${(m.kind === 'final' || keep) && m.status === 'done' && m.text && html`<${Keep} text=${m.text} title=${room.title} repo=${repoOf(room)}>
        ${m.kind === 'final' && room.places.some((p) => p.kind !== 'cloudflare') && !running && !did && html`<button type="button" class="button" onClick=${() => onApply(m)}><${Icon} name="projects" size=${17} />Make these changes${where(room.places)}</button>`}<//>`}
    </div></div>`;
}

export function Thread({ id, state, side }) {
  const { room, error, load, setRoom } = useRoom(id);
  const [info, setInfo] = useState(false);
  const [applying, setApplying] = useState(false), [places, setPlaces] = useState(false);
  const skills = useSkills(room?.seats.map((s) => s.provider) || [], !!state?.settings.extras && state.settings.may === 'all');
  const scroller = useRef(), stick = useRef(true), seen = useRef(null);
  const [away, setAway] = useState(false);
  const items = useMemo(() => (room ? layout(room.messages) : []), [room?.messages]);
  if (room && !seen.current) seen.current = new Set(room.messages.length > 1 ? items.map((i) => i.key) : []);
  useLayoutEffect(() => { const el = scroller.current; if (el && stick.current) el.scrollTop = el.scrollHeight; });
  useEffect(() => { for (const i of items) seen.current?.add(i.key); });
  if (error && !room) return html`<${Empty} icon="warn" title="This group can’t be shown" text=${error}><button type="button" class="button" onClick=${load}>Try again</button>${side.two && html`<button type="button" class="button" onClick=${side.close}>Close this side</button>`}<//>`;
  const running = room?.status === 'running';
  const mine = room?.messages.filter((m) => m.author === 'you').at(-1);
  const read = mine && room.messages.some((m) => m.author !== 'you' && m.at >= mine.at);
  const lastMine = items.findLast((i) => i.type === 'message' && i.m.author === 'you');
  const say = async (text, files) => {
    stick.current = true;
    const key = `p${Date.now()}`;
    setRoom((r) => ({ ...r, messages: [...r.messages, { id: key, key, pending: true, author: 'you', kind: 'message', files: files?.length > 0, text: files?.length ? `${text}\n\nAttached files:\n${files.map((f) => `- ${f}`).join('\n')}` : text, status: 'done', at: Date.now() }] }));
    try { await call('room/say', { id, text, files }); } catch (e) { setRoom((r) => ({ ...r, messages: r.messages.filter((m) => m.id !== key) })); throw e; }
  };
  const beside = room?.mode === 'compare', solo = room?.seats.length === 1, newest = solo && room.messages.findLast((m) => m.author !== 'you' && m.status === 'done' && m.text)?.id;
  // The page shows your choice at once, without waiting for the server.
  const seat = async (ai, choice) => { const seats = chosen(room.seats, ai, choice); setRoom((r) => ({ ...r, seats })); if (!(await attempt(() => call('room/update', { id, seats })))) load(); };
  return html`<div class="thread" data-info=${info}><header class="thread-head"><a class="icon-button back" href="#/groups" onClick=${(e) => { e.preventDefault(); go('#/groups'); }} aria-label="All groups"><${Icon} name="left" /></a>
      ${room && html`<h1 class="holds"><button type="button" class="thread-title pressable" aria-expanded=${info} onClick=${() => setInfo(!info)}><${GroupAvatar} ais=${room.seats.map((s) => s.provider)} size=${40} /><span><b>${room.title}</b><small>${running ? room.stage || 'Starting' : room.again ? againLine(room.again) : beside ? `Side by side: ${list(room.seats.map((s) => NAME[s.provider]))}` : list(room.seats.map((s) => NAME[s.provider]))}</small></span></button></h1>
      ${!side.two && html`<${SideButton} side=${side} />`}<button type="button" class="icon-button" aria-label="Group details" title="Group details" aria-expanded=${info} onClick=${() => setInfo(!info)}><${Icon} name="info" size=${22} /></button>`}${side.two && html`<${SideButton} side=${side} />`}</header>
    <div class="scroller" ref=${scroller} tabindex="0" role="log" aria-label="Messages" aria-busy=${!room} onScroll=${(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; setAway(!stick.current); }}>
      <div class="messages" data-beside=${beside}>${!room ? html`<${Skeleton} kind="bubbles" rows=${5} />` : beside ? html`<${Beside} room=${room} running=${running} roles=${state?.roles} seen=${seen.current} onRetry=${(m) => attempt(() => call('room/retry', { id, messageId: m.id }))} side=${side} />` : items.map((i) => (i.type === 'stamp' ? html`<p class="stamp" key=${i.key}>${i.label ? html`<b>${i.label}</b> ${clock(i.at)}` : stamp(i.at)}</p>`
        : html`<${Bubble} key=${i.key} item=${i} room=${room} roles=${state?.roles} running=${running} keep=${i.m.id === newest} fresh=${!seen.current.has(i.key)} onRetry=${(m) => attempt(() => call('room/retry', { id, messageId: m.id }))} onApply=${() => setApplying(true)} />${i === lastMine && html`<p class="receipt" key="receipt">${read ? 'Read' : 'Delivered'}</p>`}`))}
        ${room?.problems.length > 0 && html`<div class="again trouble" role="status"><${Icon} name="warn" size=${20} /><p>${room.problems.map((p) => html`<span key=${p.key}><b>${p.name}</b> ${p.old ? 'couldn’t be brought up to date, so they see it as it was.' : 'couldn’t be opened, so they go on without it.'} ${p.error}</span>`)}</p><div class="again-do"><button type="button" class="button" onClick=${() => setPlaces(true)}>Choose again</button></div></div>`}
        ${room && !running && html`<${Again} kind="room" id=${id} note=${room.again} />`}</div></div>
    ${away && html`<button type="button" class="to-end" aria-label="Go to the newest message" onClick=${() => scroller.current.scrollTo({ top: scroller.current.scrollHeight, behavior: calm() ? 'auto' : 'smooth' })}><${Icon} name="down" /></button>`}
    ${room && html`<div class="foot group">${(room.talking || room.finishing || (!running && !room.again && !beside && unfinished(room))) && html`<div class="talk-bar"><p role="status">${room.finishing ? `${NAME[room.lead]} writes the final answer next.` : room.talking ? 'They talk for as long as there’s something to add.' : 'Stopped before the final answer.'}</p>${!room.finishing && html`<button type="button" class="button" onClick=${() => attempt(() => call('room/finish', { id }))}>Get the final answer</button>`}</div>`}
      <${Composer} key=${id} skills=${skills} files placeholder=${solo ? `Message ${NAME[room.seats[0].provider]}` : beside ? 'Ask all of them' : running ? 'Add something while they talk' : 'Message the group'} label="Message the group" ais=${room.seats.map((s) => s.provider)} running=${running} onStop=${() => attempt(() => call('room/stop', { id }))} onSend=${say} draft=${`group-${id}`} autofocus=${side.fresh}
      tools=${html`<${Models} who=${whose(room.seats)} state=${state} onPick=${seat} running=${running} />`} /></div>`}
    ${info && room && html`<${Details} room=${room} state=${state} side=${side} onPlaces=${() => setPlaces(true)} onClose=${() => setInfo(false)} />`}
    ${places && html`<${PickPlaces} places=${room.places} projects=${state?.projects} onSave=${(p) => call('room/update', { id, places: p })} onClose=${() => setPlaces(false)} />`}
    ${applying && html`<${Apply} room=${room} free=${state?.settings.may === 'all'} onClose=${() => setApplying(false)} />`}</div>`;
}

/** Picks one of the members. More than four names don't fit side by side. */
const One = ({ label, seats, value, onChange, faces }) => (seats.length > 4
  ? html`<select class="field" aria-label=${label} value=${value} onChange=${(e) => onChange(e.target.value)}>${seats.map(({ provider: a }) => html`<option value=${a} key=${a}>${NAME[a]}</option>`)}</select>`
  : html`<${Segments} label=${label} value=${value} onChange=${onChange} options=${seats.map(({ provider: a }) => ({ value: a, label: NAME[a], ...(faces && { ai: a }) }))} />`);

function Apply({ room, free, onClose }) {
  const [who, setWho] = useState(room.lead), work = room.places.filter((p) => p.kind !== 'cloudflare');
  return html`<${Sheet} title="Who makes the changes?" onClose=${onClose} footer=${html`<button type="button" class="button" onClick=${onClose}>Cancel</button><button type="button" class="button primary" onClick=${async () => { if (await attempt(() => call('room/apply', { id: room.id, provider: who }))) onClose(); }}>Change files</button>`}>
    <p>${NAME[who]} edits files in ${work.length === 1 ? html`<code class="path">${work[0].path || work[0].name}</code>` : list(work.map((p) => p.name))}, following the final answer. ${free ? 'It can also run commands, and it doesn’t ask first.' : who === 'chatgpt' ? 'It can also run commands there, without internet.' : 'It can’t run commands.'} You see the list of changed files afterwards.</p>
    <div class="gap"><${One} label="AI that edits the files" seats=${able(room.seats)} value=${who} onChange=${setWho} faces /></div><//>`;
}

function Details({ room, state, side, onPlaces, onClose }) {
  const [gone, setGone] = useState(false);
  const save = (patch) => attempt(() => call('room/update', { id: room.id, ...patch }));
  const join = (a) => save({ seats: [...room.seats, blank(a)] });
  useEffect(() => { const k = (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) onClose(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  return html`<aside class="inspector" aria-label="Group details"><header><h2>Details</h2><button type="button" class="icon-button" aria-label="Close details" onClick=${onClose}><${Icon} name="close" size=${18} /></button></header>
    <label class="stack"><span>Name</span><input class="field" value=${room.title} onChange=${(e) => e.target.value.trim() && save({ title: e.target.value })} /></label>
    <h3>Members</h3>${room.seats.map((s) => html`<${Seat} key=${s.provider} seat=${s} state=${state} onChange=${(n) => save({ seats: room.seats.map((x) => (x.provider === s.provider ? n : x)) })} onRemove=${room.seats.length > 1 ? () => save({ seats: room.seats.filter((x) => x.provider !== s.provider) }) : null} />`)}
    <div class="add-seats"><${Join} look="button" seats=${room.seats} state=${state} onJoin=${join} /></div>
    ${able(room.seats).length > 1 && html`<h3>Final answer by</h3><${One} label="Final answer by" seats=${able(room.seats)} value=${room.lead} onChange=${(lead) => save({ lead })} />`}
    <h3>What they can open</h3>${room.places.length > 0 ? html`<ul class="place-list">${room.places.map((p) => { const bad = room.problems.find((x) => x.key === placeKey(p)); return html`<li key=${placeKey(p)}><${PlaceIcon} p=${p} /><span><b class="cut">${p.name}</b><small class="cut" data-bad=${!!bad}>${bad ? bad.error : p.path || placeWords(p)}</small></span><button type="button" class="icon-button" aria-label=${`Remove ${p.name}`} onClick=${() => save({ places: room.places.filter((x) => x !== p) })}><${Icon} name="close" size=${15} /></button></li>`; })}</ul>` : html`<p class="quiet">Nothing yet. They go by the conversation alone.</p>`}
    <button type="button" class="button self-start" onClick=${onPlaces}>${room.places.length ? 'Change selection' : 'Choose folders and more'}</button>
    ${room.context.length > 0 && html`<h3>Earlier chats they can read</h3>${room.context.map((c) => html`<a class="now" key=${c.id} ...${side.link('chats', c.id)}><${Avatar} ai=${faceOf(c)} size=${28} /><span><b>${c.title}</b></span></a>`)}`}
    <button type="button" class="link danger apart" onClick=${() => setGone(true)}>Delete group</button>
    ${gone && html`<${Confirm} title="Delete this group?" text=${`“${room.title}” and its ${plural(room.messages.length, 'message')} are removed from this computer. This can’t be undone.`} action="Delete group" cancel="Keep group" onClose=${() => setGone(false)} onConfirm=${async () => { await call('room/delete', { id: room.id }); if (side.two) side.close(); else go('#/groups'); toast('Group deleted.'); }} />`}</aside>`;
}

const repoOf = (room) => room.places.find((p) => p.kind === 'repo')?.name;
/** Side by side: under each of your messages, one column for each AI. */
function Beside({ room, running, roles, seen, onRetry, side }) {
  const rounds = [];
  for (const m of room.messages) if (m.author === 'you' || !rounds.length) rounds.push({ you: m.author === 'you' ? m : null, answers: m.author === 'you' ? [] : [m] }); else rounds.at(-1).answers.push(m);
  const last = rounds.findLastIndex((r) => r.answers.length > 1), one = async (ai) => { const { id } = await call('room/keep', { id: room.id, provider: ai }); side.open('groups', id); };
  return rounds.map((r, i) => html`<section class="round" key=${r.you?.key || r.you?.id || i}>${r.you && html`<p class="stamp">${stamp(r.you.at)}</p><${Bubble} item=${{ m: r.you, first: true, last: true, taps: [] }} room=${room} fresh=${!seen.has(`m${r.you.id}`)} />`}
    <div class="columns" style=${`--n:${room.seats.length}`}>${room.seats.map(({ provider: ai }) => { const m = r.answers.findLast((x) => x.author === ai); return m && html`<div class="beside" key=${ai} data-ai=${ai} role="group" aria-label=${NAME[ai]}><header><${Avatar} ai=${ai} size=${28} /><b>${NAME[ai]}</b>${m.status === 'done' && m.text && html`<${Keep} small text=${m.text} title=${room.title} repo=${repoOf(room)} />`}</header>
      <${Bubble} item=${{ m, first: false, last: true, taps: [] }} room=${room} roles=${roles} running=${running} onRetry=${onRetry} />
      ${i === last && !running && m.status === 'done' && html`<button type="button" class="button" onClick=${() => attempt(() => one(ai))}>Go on with ${NAME[ai]}</button>`}</div>`; })}</div></section>`);
}

/** A button for each AI that isn't in the group yet. One that isn't set up shows how first, and can join from there. */
function Join({ look, seats, state, onJoin }) {
  const [ai, setAi] = useState(null), ready = (a) => ['ready', 'checking'].includes(aiOf(state, a)?.status.state);
  const join = (a) => { setAi(null); onJoin(a); };
  return html`${[...AIS, ...GUESTS].filter((a) => !seats.some((s) => s.provider === a)).map((a) => html`<button type="button" class=${look} key=${a} onClick=${() => (GUESTS.includes(a) && !ready(a) ? setAi(a) : join(a))}><${Icon} name="plus" size=${15} />${NAME[a]}</button>`)}
    ${ai && html`<${Sheet} title=${`Set up ${NAME[ai]}`} onClose=${() => setAi(null)} footer=${html`<button type="button" class="button" onClick=${() => setAi(null)}>Not now</button><button type="button" class="button primary" disabled=${!ready(ai)} onClick=${() => join(ai)}>Add ${NAME[ai]}</button>`}><section class="inset"><div><${SetUp} ai=${ai} state=${state} auto /></div></section><//>`}`;
}

export const blank = (provider) => ({ provider, role: { claude: 'planner', chatgpt: 'builder', gemini: 'critic', duet: 'editor' }[provider] || 'researcher', roleName: '', instructions: '', model: '', level: '' });

/** plain: in a new group, where the models have a row of their own. */
function Seat({ seat, state, onChange, onRemove, plain }) {
  const [more, setMore] = useState(!!plain);
  const roles = state?.roles || {};
  return html`<div class="seat"><div class="seat-head"><${Avatar} ai=${seat.provider} size=${30} /><b>${NAME[seat.provider]}</b>
      <select class="field" aria-label=${`Role of ${NAME[seat.provider]}`} value=${seat.role} onChange=${(e) => { onChange({ ...seat, role: e.target.value }); if (e.target.value === 'custom') setMore(true); }}>${Object.entries(roles).map(([k, r]) => html`<option value=${k} key=${k}>${r.name}</option>`)}<option value="custom">Own role</option></select></div>
    ${seat.role !== 'custom' && html`<p class="seat-text">${roles[seat.role]?.text}</p>`}
    ${!plain && seat.provider !== 'duet' && html`<div class="seat-model"><span>Model</span><${Models} field who=${whose([seat])} state=${state} onPick=${(_, choice) => onChange({ ...seat, ...choice })} /></div>`}
    ${more && html`${seat.role === 'custom' && html`<label class="stack"><span>Role name</span><input class="field" value=${seat.roleName} maxlength="40" placeholder="Statistician" onChange=${(e) => onChange({ ...seat, roleName: e.target.value })} /></label>`}
      <label class="stack"><span>Extra instructions</span><textarea class="field" rows="3" value=${seat.instructions} placeholder="Always check the units." onChange=${(e) => onChange({ ...seat, instructions: e.target.value })} /></label>`}
    <div class="seat-links">${!plain && html`<button type="button" class="link" aria-expanded=${more} onClick=${() => setMore(!more)}>${more ? 'Show less' : 'Instructions'}</button>`}${onRemove && html`<button type="button" class="link danger" onClick=${onRemove}>Remove</button>`}</div></div>`;
}

// ---- New group, laid out like a new message ----
function NewGroup({ state, query }) {
  const [setup, setSetup] = useState(null);
  const [edit, setEdit] = useState(null);
  const [picking, setPicking] = useState(false);
  const [context, setContext] = useState([]);
  const alone = Object.hasOwn(NAME, query.with || '') ? query.with : null; // a chat with one AI
  const [mode, setMode] = useState(query.mode === 'compare' ? 'compare' : 'talk'), [later, setLater] = useState(query.later ? soon() : null);
  const s = setup || (alone && state?.setup ? { ...state.setup, seats: [state.setup.seats.find((x) => x.provider === alone) || blank(alone)] } : state?.setup);
  useEffect(() => { if (query.chat) call(`chat?id=${encodeURIComponent(query.chat)}`).then((d) => setContext([d.chat])).catch(() => {}); }, [query.chat]);
  const [chosenPlaces, setPlaces] = useState(null), [opening, setOpening] = useState(false);
  const project = query.project && state?.projects.find((p) => p.id === query.project), places = chosenPlaces || placesOf(project);
  const skills = useSkills(s?.seats.map((x) => x.provider) || [], !!state?.settings.extras && state.settings.may === 'all');
  if (!s) return html`<${Skeleton} rows=${4} />`;
  const set = (patch) => setSetup({ ...s, ...patch });
  const seat = s.seats.find((x) => x.provider === edit), change = (x) => set({ seats: s.seats.map((y) => (y.provider === x.provider ? x : y)) });
  const lead = (able(s.seats).find((x) => x.provider === s.lead) || able(s.seats)[0])?.provider;
  const n = s.seats.length;
  const compare = mode === 'compare' && n > 1;
  const start = async (text, files) => {
    const body = { seats: s.seats, lead, places, projectId: chosenPlaces ? null : project?.id || null, contextChats: context.map((c) => c.id), text, files, mode: compare ? 'compare' : null };
    if (later) { await call('schedule', { ...body, when: whenBody(later) }); toast(started(later)); go('#/groups/scheduled'); return; }
    const { id } = await call('rooms', { ...body, one: !!alone && n === 1 }); go(`#/groups/${id}`);
  };
  return html`<div class="thread new"><header class="thread-head"><a class="icon-button back" href="#/groups" aria-label="Cancel"><${Icon} name="left" /></a><h1>${later ? 'Schedule a task' : alone && n === 1 ? `New chat with ${NAME[s.seats[0].provider]}` : 'New group'}</h1></header>
    <div class="scroller"><div class="to-line"><span id="to">To:</span><div class="tokens"><div class="members" role="list" aria-labelledby="to">${s.seats.map((x) => html`<span role="listitem" class="token" key=${x.provider} data-ai=${x.provider} data-on=${edit === x.provider}><button type="button" aria-expanded=${edit === x.provider} onClick=${() => setEdit(edit === x.provider ? null : x.provider)}><${Avatar} ai=${x.provider} size=${22} />${NAME[x.provider]}<em>${roleName(x, state.roles)}</em></button>${n > 1 && html`<button type="button" class="token-x" aria-label=${`Remove ${NAME[x.provider]}`} onClick=${() => { set({ seats: s.seats.filter((y) => y !== x) }); setEdit(null); }}><${Icon} name="close" size=${13} stroke-width="2.4" /></button>`}</span>`)}</div>
        <${Join} look="token add" seats=${s.seats} state=${state} onJoin=${(a) => set({ seats: [...s.seats, blank(a)] })} /></div></div>
      ${seat && html`<div class="seat-pop"><${Seat} key=${seat.provider} plain seat=${seat} state=${state} onChange=${change} /></div>`}
      <div class="options">
        ${n > 1 && html`<div class="option"><span>How they work<small>${compare ? 'Each one answers alone, next to the others' : 'They discuss it and one writes the final answer'}</small></span><${Segments} label="How they work" value=${mode} onChange=${setMode} options=${[{ value: 'talk', label: 'Together' }, { value: 'compare', label: 'Side by side' }]} /></div>`}
        <div class="option"><span>Start<small>${later ? 'This Mac has to be on then' : 'As soon as you send it'}</small></span><div class="start-when"><${Segments} label="Start" value=${later ? 'later' : 'now'} onChange=${(v) => setLater(v === 'later' ? soon() : null)} options=${[{ value: 'now', label: 'Now' }, { value: 'later', label: 'Later' }]} />${later && html`<${When} value=${later} onChange=${setLater} />`}</div></div>
        ${whose(s.seats).length > 0 && html`<div class="option"><span>${n > 1 ? 'Models' : 'Model'}<small>You can switch any time in the chat</small></span><div class="picks">${whose(s.seats).map((x) => html`<${Models} key=${x.ai} field face who=${[x]} state=${state} onPick=${(ai, choice) => set({ seats: chosen(s.seats, ai, choice) })} />`)}</div></div>`}
        <div class="option"><span>What they can open<small>${places.length ? (state.settings.may === 'all' ? 'They change it without asking' : 'They can read it. Nothing changes without your say.') : 'Folders, GitHub repositories and Cloudflare'}</small></span><div class="chips"><${PlaceTokens} places=${places} onChange=${setPlaces} onMore=${() => setOpening(true)} /><button type="button" class="button" onClick=${() => setOpening(true)}>${places.length ? 'Change' : 'Choose'}</button></div></div>
        ${n > 1 && !compare && able(s.seats).length > 1 && html`<div class="option"><span>Final answer by</span><${One} label="Final answer by" seats=${able(s.seats)} value=${lead} onChange=${(l) => set({ lead: l })} /></div>`}
        <div class="option"><span>Earlier chats<small>${context.length ? 'They read these first' : 'Let them read a chat you already had'}</small></span><div class="chips">${context.map((c) => html`<span class="token" key=${c.id}><button type="button" tabindex="-1"><${Avatar} ai=${faceOf(c)} size=${22} />${c.title}</button><button type="button" class="token-x" aria-label=${`Remove ${c.title}`} onClick=${() => setContext(context.filter((x) => x !== c))}><${Icon} name="close" size=${13} stroke-width="2.4" /></button></span>`)}${context.length < 5 && html`<button type="button" class="button" onClick=${() => setPicking(true)}>Choose</button>`}</div></div>
      </div>
      <p class="quiet center">${n < 2 ? `${NAME[s.seats[0].provider]} answers on its own.` : compare ? `The same question goes to ${list(s.seats.map((x) => NAME[x.provider]))} at once, so it counts against each of those plans. Nobody sees what the others wrote. Then you go on with the one you like best.` : `They read each other’s replies and talk for as long as someone has something to add. Then ${NAME[lead]} writes the final answer. You can stop them or ask for it at any time. Every reply counts against your ${list([...new Set(s.seats.map((x) => NAME[x.provider === 'duet' ? 'claude' : x.provider]))])} plans.`}</p></div>
    <${Composer} skills=${skills} placeholder=${alone && n === 1 ? 'Message' : 'What should they work on?'} label=${alone && n === 1 ? 'Message' : 'What should they work on?'} ais=${s.seats.map((x) => x.provider)} autofocus files onSend=${start} draft=${alone ? `new-${alone}` : 'new-group'} />
    ${opening && html`<${PickPlaces} places=${places} projects=${state.projects} onSave=${async (p) => setPlaces(p)} onClose=${() => setOpening(false)} />`}
    ${picking && html`<${PickChat} taken=${context} onPick=${(c) => { setContext([...context, c]); setPicking(false); }} onClose=${() => setPicking(false)} />`}</div>`;
}

function PickChat({ taken, onPick, onClose }) {
  const [search, setSearch] = useState('');
  const chats = useApi(`chats?ready=1&limit=30&search=${encodeURIComponent(search)}`);
  const rows = (chats.data?.chats || []).filter((c) => !taken.some((t) => t.id === c.id));
  return html`<${Sheet} title="Choose a chat" onClose=${onClose}><input class="field" type="search" placeholder="Search" aria-label="Search chats" autofocus value=${search} onInput=${(e) => setSearch(e.target.value)} />
    <ul class="rows picker">${rows.map((c) => html`<li key=${c.id}><button type="button" class="row" onClick=${() => onPick(c)}><${Avatar} ai=${faceOf(c)} size=${34} /><span class="row-main"><span class="row-top"><b>${c.title}</b><time>${ago(c.updatedAt)}</time></span></span></button></li>`)}</ul>
    ${chats.data && !rows.length && html`<p class="quiet center">${search ? `No chat matches “${search}”.` : 'No chats yet.'}</p>`}<//>`;
}
