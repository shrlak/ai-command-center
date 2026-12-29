import { AIS, NAME, ago, call, ending, faceOf, facts, go, list, onDay, pace, plural, roomiest, useApi, when, whose, windows, windowTitle } from './data.js';
import { Today } from './today.js';
import { useMemo, useRef, useState } from '/lib/preact.js';
import { Avatar, Bar, Dots, Failed, Gauge, GroupAvatar, Icon, Num, ProjectIcon, Skeleton, html, plain, useGlide, useLit } from './ui.js';
import { MacDial } from './mac.js';
import { Composer } from './composer.js';
import { Models } from './models.js';
import { DayChart } from './chart.js';
import { againLine } from './again.js';

const cap = (s) => s.replace(/^./, (c) => c.toUpperCase());
export const chatLink = (c) => `#/chats/${encodeURIComponent(c.id)}`;

const COUNT = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
/** Two sentences that answer: do I have to do something, and am I about to run out? */
function headline(live, chats) {
  if (!live) return null;
  const n = live.waiting, w = live.working;
  const title = n ? `${COUNT[n] || n} new ${n === 1 ? 'reply' : 'replies'}` : w ? 'Everyone’s working' : chats === 0 ? 'Let’s connect your AIs' : 'You’re all caught up';
  const parts = [];
  if (w) parts.push(w === 1 ? `${live.sessions[0]?.kind === 'group' ? 'Your group is' : `${NAME[live.sessions[0]?.providers[0]] || 'One'} is`} working on ${n ? 'one more' : 'something'}.` : `${COUNT[w] || w} ${n ? 'more ' : ''}are in progress.`);
  const plans = Object.keys(live.limits), known = plans.filter((a) => live.limits[a].now);
  const low = known.flatMap((a) => ['short', 'long'].map((k) => ({ a, w: live.limits[a][k] }))).filter((x) => x.w).sort((x, y) => x.w.left - y.w.left)[0];
  // What ends too early comes first, and with it who has room.
  const early = known.map((a) => ({ a, w: ending(live.limits[a]) })).filter((x) => x.w).sort((x, y) => x.w.runsOutAt - y.w.runsOutAt)[0], tight = early || (low?.w.left < 25 ? low : null), other = tight && roomiest(live.limits, tight.a);
  if (early && low.w.left > 0) parts.push(`${pace(early.w).replace(' it ', ` ${NAME[early.a]}’s ${windowTitle(early.w.label) === 'Weekly' ? 'week' : `${windowTitle(early.w.label)} limit`} `)}.`);
  else if (low) parts.push(low.w.left <= 0 ? `${NAME[low.a]}’s limit is used up${low.w.resetsAt ? ` until ${when(low.w.resetsAt)}` : ''}.` : low.w.left < 50 ? `Your tightest limit is ${NAME[low.a]}’s ${windowTitle(low.w.label) === 'Weekly' ? 'week' : `${windowTitle(low.w.label)} limit`}, with ${low.w.left}% left.` : known.length === plans.length ? `All ${COUNT[plans.length].toLowerCase()} plans have plenty left.` : `${list(known.map((a) => NAME[a]))} ${known.length === 1 ? 'has' : 'have'} plenty left.`);
  if (other) parts.push(`${NAME[other.ai]} has the most left, ${other.left}%.`);
  return { title, text: parts.join(' ') };
}

/** Which AIs are doing something right now. */
const busyOnes = (live) => new Set((live?.sessions || []).flatMap((s) => s.providers));

/** One plan on the black glass: the ring is the short window, the bar is the week. */
function Dial({ p, busy }) {
  const { short, long } = windows(p.limits);
  const main = short || long, st = p.status.state, week = !short && windowTitle(long?.label || '') === 'Weekly'; // some plans have only a weekly limit
  const setup = { missing: `${p.tool} isn’t installed yet`, 'signed-out': `${p.tool} isn’t signed in yet`, outdated: p.status.updating ? `${p.tool} is being updated` : `${p.tool} needs an update`, error: `${p.tool} didn’t start` }[st];
  return html`<a class="dial" data-ai=${p.id} href=${setup ? '#/settings/ais' : `#/usage/${p.id}`} aria-label=${`${p.name}: ${main ? `${main.left}% left` : setup || 'limit not known yet'}${busy ? ', working now' : ''}`}>
    <${Gauge} ai=${p.id} left=${main?.left} size=${104} busy=${busy} />
    <span class="dial-text"><b>${p.name}</b>
      ${setup ? html`<small>${setup}</small><span class="link">Set up</span>` : main ? html`<span class="big"><${Num} value=${main.left} /><small>%</small>${main.left < 15 && html`<${Icon} name="warn" size=${19} />`}</span><small>${main.leftText || 'left'}${week ? ' this week' : main.resetsAt ? ` until ${when(main.resetsAt)}` : ''}</small>`
        : html`<small>${st === 'checking' ? 'Checking your plan' : p.id === 'grok' ? 'Limit not known right now' : 'Shows after your first message'}</small>`}</span>
    ${short && long && html`<span class="dial-foot"><${Bar} ai=${p.id} left=${long.left} /><span class="spread"><span>Week</span><span class="num">${long.left}% left${long.resetsAt ? `, resets ${onDay(long.resetsAt)}` : ''}</span></span></span>`}
    ${!setup && week && long.resetsAt && html`<span class="dial-foot">Resets ${onDay(long.resetsAt)}</span>`}</a>`;
}

function Waiting({ chats }) {
  const ref = useRef();
  useGlide(ref, chats.map((c) => c.id).join());
  return html`<ul class="inbox" ref=${ref}>${chats.map((c) => html`<li key=${c.id} data-key=${c.id}><${Message} c=${c} /></li>`)}</ul>`;
}
function Message({ c }) {
  const ref = useRef();
  useLit(ref, c.updatedAt);
  return html`<a href=${chatLink(c)} class="inbox-item pressable" data-ai=${faceOf(c)} ref=${ref}>
    <${Avatar} ai=${faceOf(c)} size=${34} /><span class="inbox-main"><span class="inbox-title">${c.unread && html`<i class="new-dot"><span class="sr">New. </span></i>`}<b>${c.title}</b><time>${ago(c.updatedAt)}</time></span><span class="mini-bubble"><span>${plain(c.lastText)}</span></span></span></a>`;
}

export const Home = ({ state, live, id }) => (id === 'today' ? html`<${Today} />` : html`<${Start} state=${state} live=${live} />`);
function Start({ state, live }) {
  const waiting = useApi('chats?status=waiting&limit=4', ['chats']);
  const rooms = useApi('rooms', ['rooms', 'room', 'room-message']);
  const usage = useApi('usage?days=14', ['chats', 'room-message']);
  const head = useMemo(() => headline(live, state?.counts.all), [live, state?.counts.all]);
  const [seats, setSeats] = useState(null); // the models you picked for the next group
  const setup = state?.setup && { ...state.setup, seats: seats || state.setup.seats }, busy = busyOnes(live);
  const names = (setup?.seats || AIS.map((provider) => ({ provider }))).map((s) => NAME[s.provider]);
  const start = async (text, files) => { const { id } = await call('rooms', { ...(setup || (await call('state')).setup), text, files }); go(`#/groups/${id}`); }; // you may be quicker than the page
  return html`<div class="page home"><header class="page-head"><h1>${head ? head.title : html`<span class="ghost" />`}</h1><p>${head?.text || (head ? '' : html`<span class="ghost small" />`)}</p>
      ${state?.demo && html`<p class="sample"><${Icon} name="info" size=${16} />Sample data. The AIs here are stand-ins, not your accounts.</p>`}</header>
    <div class="board">
      <section class="cluster slab" data-n=${AIS.length} aria-label="What’s left on your plans, and this computer">${AIS.map((a) => (state ? html`<${Dial} key=${a} p=${state.providers[a]} busy=${busy.has(a)} />` : html`<span class="dial" key=${a} data-ai=${a}><${Gauge} ai=${a} size=${104} /></span>`))}<${MacDial} /></section>
      <section class="widget w-inbox"><h2 class="spread"><a href="#/chats?show=waiting">Your turn<${Icon} name="right" size=${14} /></a><a class="link" href="#/home/today">Since yesterday</a></h2>
        ${waiting.error ? html`<${Failed} error=${waiting.error} retry=${waiting.reload} />` : !waiting.data ? html`<${Skeleton} rows=${3} />` : waiting.data.chats.length ? html`<${Waiting} chats=${waiting.data.chats} />`
          : html`<p class="quiet">${state?.counts.all ? 'No one needs an answer from you.' : 'When an AI stops and waits for your answer, the chat shows up here.'}</p>`}</section>
      <div class="column">
        <section class="widget w-now"><h2>Working now</h2>
          ${live?.sessions.length ? html`<ul>${live.sessions.map((s) => html`<li key=${s.id}><a class="now pressable" href=${s.kind === 'group' ? `#/groups/${s.id}` : chatLink(s)}>${s.kind === 'group' ? html`<${GroupAvatar} ais=${s.providers.length ? s.providers : AIS} size=${34} />` : html`<${Avatar} ai=${s.providers[0]} size=${34} />`}
            <span><b>${s.title}</b>${s.tasks ? html`<${Bar} ai=${s.providers[0]} left=${(s.tasks.done / s.tasks.total) * 100} /><small class="num">${s.tasks.done} of ${s.tasks.total} steps done</small>` : html`<small>${s.detail || 'Working'}</small>`}${s.doing && html`<small class="doing">${s.doing}</small>`}</span>${!s.tasks && html`<${Dots} ai=${s.providers[0] || 'claude'} />`}</a></li>`)}</ul>`
            : html`<p class="quiet">Nothing is running. Start something below.</p>`}</section>
        <section class="widget w-groups"><h2><a href="#/groups">Groups<${Icon} name="right" size=${14} /></a></h2>
          ${!rooms.data ? html`<${Skeleton} rows=${2} />` : rooms.data.length ? html`<ul>${rooms.data.slice(0, 2).map((r) => html`<li key=${r.id}><a class="now pressable" href=${`#/groups/${r.id}`}><${GroupAvatar} ais=${r.seats.map((s) => s.provider)} size=${40} /><span><b>${r.title}</b><small>${r.again && r.status !== 'running' ? againLine(r.again) : r.last ? `${r.last.author === 'you' ? 'You' : NAME[r.last.author]}: ${r.last.text}` : r.stage || ''}</small></span></a></li>`)}</ul>`
            : html`<p class="quiet">Give ${list(names)} something to work on together.</p>`}</section>
      </div>
      <section class="widget w-usage"><h2><a href="#/usage">Tokens per day<${Icon} name="right" size=${14} /></a></h2>
        ${usage.error ? html`<${Failed} error=${usage.error} retry=${usage.reload} />` : usage.data ? html`<${DayChart} days=${usage.data.days} height=${150} />` : html`<div class="chart-ghost" />`}</section>
      <section class="widget w-projects"><h2><a href="#/projects">Projects<${Icon} name="right" size=${14} /></a></h2>
        ${!state ? html`<${Skeleton} rows=${2} />` : state.projects.length ? html`<ul>${state.projects.slice(0, 4).map((p) => html`<li key=${p.id}><a class="now pressable" href=${`#/projects/${p.id}`}><${ProjectIcon} p=${p} /><span><b>${p.name}</b><small>${facts(p)}</small></span></a></li>`)}</ul>`
          : html`<p class="quiet">Folders and repositories show up here once an AI works in them.</p><a class="button" href="#/projects?add=1">Add project</a>`}</section>
    </div>
    <div class="dock"><${Composer} placeholder=${innerWidth < 480 && names.length > 2 ? `Message all ${COUNT[names.length].toLowerCase()}` : `Message ${list(names)}`} label=${`Start a group chat with ${list(names)}`} ais=${(setup?.seats || []).map((s) => s.provider)} files onSend=${start} draft="home"
      tools=${setup && html`<${Models} who=${whose(setup.seats)} state=${state} onPick=${(ai, choice) => setSeats(setup.seats.map((s) => (s.provider === ai ? { ...s, ...choice } : s)))} />`} /></div></div>`;
}
