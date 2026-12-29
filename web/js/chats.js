import { useEffect, useRef, useState } from '/lib/preact.js';
import { AIS, NAME, SOURCE, ago, faceOf, home, plural, useApi } from './data.js';
import { Avatar, Dots, Empty, Failed, GroupAvatar, Icon, Segments, Skeleton, html, plain, useGlide, useLit } from './ui.js';
import { againLine } from './again.js';
import { showSide } from './groups.js';
import { Sides, useSides } from './sides.js';

const SHOW = [['', 'All'], ['waiting', 'Your turn'], ['working', 'Working'], ['done', 'Done']];
const KIND = { '': 'All kinds', coding: 'Coding', regular: 'Regular' };
const GROUP = { repo: 'By repo', time: 'Newest', ai: 'By app' };
const FIRST = 60; // chats, or sections if they're arranged by repository
const MANY = 100; // from here on, rows out of sight aren't drawn
const STEP = 200; // so many more come as you scroll on, until all of them are there
const opened = new Map(); // sections that show more than their newest chats, and how many of them, until this window closes
/** Sections follow their newest chat. Two that are busy at the same time would keep changing places, so one moves up only once it's five minutes ahead. */
function steady(groups, before) {
  const was = new Map(before.map((k, i) => [k, i])), all = [...groups];
  for (let moved = true; moved;) {
    moved = false;
    for (let i = 1; i < all.length; i++) {
      const [a, b] = [all[i - 1], all[i]];
      if (a.kind === b.kind && was.get(b.key) < was.get(a.key) && a.at - b.at < 300_000) { all[i - 1] = b; all[i] = a; moved = true; }
    }
  }
  return all;
}

export function Chats({ state, id, query, live }) {
  const s = useSides('chats', id, query);
  const [show, setShow] = useState(query.show || sessionStorage.show || '');
  const [ai, setAi] = useState('');
  const [kind, setKind] = useState(sessionStorage.kind || '');
  const [by, setBy] = useState(localStorage.chatsBy in GROUP ? localStorage.chatsBy : 'repo');
  const [search, setSearch] = useState('');
  const [find, setFind] = useState('');
  const [limit, setLimit] = useState(FIRST), [, redraw] = useState(0);
  useEffect(() => { if (query.show !== undefined) setShow(query.show); }, [query.show]);
  useEffect(() => { sessionStorage.show = show; sessionStorage.kind = kind; }, [show, kind]);
  // Asks once you pause, not after every letter.
  useEffect(() => { const t = setTimeout(() => setFind(search.trim()), search.trim() ? 180 : 0); return () => clearTimeout(t); }, [search]);
  const filter = `${new URLSearchParams({ ...(by === 'repo' && { by }), ...(show && { status: show }), ...(ai && { provider: ai }), ...(kind && { kind }), ...(find && { search: find }) })}`;
  const chats = useApi(`chats?${filter}&${new URLSearchParams({ limit, ...(by === 'repo' && opened.size && { open: [...opened].map(([key, n]) => `${key}\t${n}`).join('\n') }) })}`, ['chats']);
  const last = useRef(null), order = useRef([]);
  if (chats.data && chats.data !== last.current?.data) {
    // Another choice starts with the plain order. With the same one, nothing jumps.
    if (last.current?.filter !== filter) order.current = [];
    last.current = { filter, data: chats.data, places: chats.data.groups && steady(chats.data.groups, order.current) };
    order.current = last.current.places?.map((g) => g.key) || [];
  }
  const data = (by === 'repo') === !!last.current?.places ? last.current?.data : null, places = data && last.current.places;
  const rows = data?.chats || places || [];
  const ref = useRef();
  const filtered = show || ai || kind || find;
  // What's at work stands at the top, so it isn't listed a second time below.
  const above = new Set(filtered ? [] : live?.sessions.filter((w) => w.kind === 'chat').map((w) => w.id)), below = places ? [] : rows.filter((c) => !above.has(c.id));
  const groups = places ? [] : by === 'time' ? [['', below]] : [...below.reduce((m, c) => { const k = SOURCE[c.source] || NAME[c.provider]; return m.set(k, [...(m.get(k) || []), c]); }, new Map())];
  useGlide(ref, (places || below).map((c) => c.id || c.key).join());
  const openAll = (key, n) => { if (n) opened.set(key, n); else opened.delete(key); redraw((x) => x + 1); };
  const total = show ? data?.counts[show] : data?.counts.all;
  return html`<div class="split" data-detail=${!!id} data-two=${!!s.right}><aside class="list" aria-label="Chats"><div class="list-head"><h1>Chats</h1>
      <select class="field small" aria-label="Which chats" value=${kind} onChange=${(e) => setKind(e.target.value)}>${Object.entries(KIND).map(([k, v]) => html`<option key=${k} value=${k}>${v}</option>`)}</select>
      <select class="field small" aria-label="Arrange chats" value=${by} onChange=${(e) => { setBy(e.target.value); setLimit(FIRST); localStorage.chatsBy = e.target.value; }}>${Object.entries(GROUP).map(([k, v]) => html`<option key=${k} value=${k}>${v}</option>`)}</select></div>
      <div class="filters"><label class="search"><${Icon} name="search" size=${17} /><input type="search" placeholder="Search every message" aria-label="Search every message" value=${search} onInput=${(e) => setSearch(e.target.value)} /></label>
        <${Segments} label="Show" value=${show} onChange=${setShow} options=${SHOW.map(([value, label]) => ({ value, label, count: value ? data?.counts[value] : 0 }))} />
        <div class="ai-filter" role="group" aria-label="Only one AI">${[...AIS, 'duet'].map((a) => html`<button type="button" key=${a} aria-pressed=${ai === a} onClick=${() => setAi(ai === a ? '' : a)}><${Avatar} ai=${a} size=${24} />${NAME[a]}</button>`)}</div></div>
      <p class="sr" role="status">${data ? plural(total || 0, 'chat') : ''}</p>
      ${chats.error ? html`<${Failed} error=${chats.error} retry=${chats.reload} />` : !data ? html`<${Skeleton} rows=${7} />` : rows.length ? html`<div class="rows-scroll">${!filtered && html`<${AtWork} live=${live} s=${s} />`}${places && html`<div class="places" ref=${ref}>${places.map((g) => html`<${Place} key=${g.key} g=${g} s=${s} above=${above} all=${opened.get(g.key) || 0} onAll=${(n) => openAll(g.key, n)} />`)}</div>`}${places && data.sections > places.length && html`<button type="button" class="link more" onClick=${() => setLimit(limit + FIRST)}>Show more projects (${places.length} of ${data.sections})</button>`}${groups.map(([name, list]) => html`<div key=${name}>${name && html`<h2 class="rows-title">${name}</h2>`}<ul class="rows" data-many=${list.length > MANY} ref=${by === 'time' ? ref : null}>${list.map((c) => html`<${Row} key=${c.id} c=${c} link=${s.row('chats', c.id)} />`)}</ul></div>`)}
        ${!places && total > rows.length && html`<${More} have=${rows.length} of=${total} onMore=${() => setLimit(rows.length + STEP)} />`}</div>`
        : filtered ? html`<div class="quiet pad"><p>${find ? `No chat contains “${find}”.` : { waiting: 'No chat is waiting for you.', working: 'Nothing is running right now.', done: 'Chats you mark as done show up here.', '': ai === 'duet' ? 'No chats from Duet yet. It can send them here by itself.' : kind === 'regular' ? 'No regular chats yet. They come in with an export.' : 'No chats here yet.' }[show]}</p>${(ai === 'duet' || kind === 'regular') && !show && !find && html`<a class="link" href="#/settings/sync" onClick=${() => { if (ai) sessionStorage.syncAi = ai; }}>${ai === 'duet' ? 'Set it up' : 'Bring them in'}</a>`}<button type="button" class="link" onClick=${() => { setSearch(''); setAi(''); setKind(''); setShow(''); }}>Show all chats</button></div>`
        : html`<div class="quiet pad"><p>Chats from Claude Code, Claude Cowork, Codex, Antigravity and Grok Build appear by themselves. You can connect the websites and your phone too.</p><a class="link" href="#/settings/sync">Connect the websites</a></div>`}</aside>
    <${Sides} s=${s} draw=${showSide(state)}><${Empty} icon="chats" title="Pick a chat" text="Every chat with every AI, in one list. A blue dot marks what you haven’t read yet." /><//></div>`;
}

/** Everything that's being worked on right now, chats and groups, with what each is doing. */
function AtWork({ live, s }) {
  const list = live?.sessions || [];
  if (!list.length) return null;
  return html`<section class="at-work-now" aria-label="Working now"><h2 class="rows-title place"><span class="cut">Working now</span><span class="num">${live.working}</span></h2>
    <ul class="rows">${list.map((w) => { const group = w.kind === 'group', ai = w.providers[0]; const link = s.row(group ? 'groups' : 'chats', w.id); return html`<li key=${w.id} data-key=${`now-${w.id}`}><a class="row" data-ai=${ai} ...${link}><span class="row-dot" />${group ? html`<${GroupAvatar} ais=${w.providers.length ? w.providers : AIS} size=${42} />` : html`<${Avatar} ai=${ai} size=${42} />`}
      <span class="row-main"><span class="row-top"><b>${w.title}</b>${w.tasks && html`<time class="num">${w.tasks.done} of ${w.tasks.total} steps</time>`}</span><span class="row-from"><b>${group ? 'Group' : SOURCE[w.source] || NAME[ai]}</b>${w.detail && `, ${w.detail}`}</span><span class="row-text">${link['data-beside'] && html`<span class="sr">Open on the other side. </span>`}<${Dots} ai=${ai || 'claude'} /> ${w.doing || 'Working'}</span></span></a></li>`; })}</ul></section>`;
}

/** The next chats come by themselves shortly before you reach the end of those that are here. */
function More({ have, of, onMore }) {
  const ref = useRef();
  useEffect(() => {
    const io = new IntersectionObserver((all) => { if (all.some((e) => e.isIntersecting)) onMore(); }, { root: ref.current.closest('.list'), rootMargin: '900px 0px' });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [have]);
  return html`<button type="button" class="link more" ref=${ref} onClick=${onMore}>Show more (${have} of ${of})</button>`;
}

/** The chats of one repository, folder or project: the newest few, and all of them on request. above: those that are at work and stand at the top. */
function Place({ g, s, above, all, onAll }) {
  const web = g.kind in NAME, more = useRef(), chats = g.chats.filter((c) => !above.has(c.id)), count = g.count - g.chats.length + chats.length;
  if (!count) return null;
  const name = html`${!web && g.owner && html`<span class="owner">${g.owner}/</span>`}${g.name || 'No project'}${web && g.owner && html`<span class="owner">, ${g.owner}</span>`}`;
  // With fewer chats the page gets shorter, and what you were looking at stays in sight.
  const less = () => { onAll(0); requestAnimationFrame(() => more.current?.closest('[data-key]').scrollIntoView({ block: 'nearest' })); };
  return html`<section data-key=${g.key}><h2 class="rows-title place">${g.project ? html`<a href=${`#/projects/${g.project}`}><span class="cut">${name}</span><${Icon} name="right" size=${14} /></a>` : html`<span class="cut">${name}</span>`}<span class="num"><span class="sr">, </span>${count}<span class="sr"> ${count === 1 ? 'chat' : 'chats'}</span></span></h2>
    <ul class="rows" data-many=${chats.length > MANY}>${chats.map((c) => html`<${Row} key=${c.id} c=${c} link=${s.row('chats', c.id)} />`)}</ul>
    ${all > 0 && count > chats.length && html`<${More} have=${chats.length} of=${count} onMore=${() => onAll(chats.length + STEP)} />`}
    ${count > (all ? g.few : chats.length) && html`<button type="button" class="link all" ref=${more} onClick=${() => (all ? less() : onAll(STEP))}>${all ? 'Show fewer' : `Show all ${count}`}<span class="sr"> chats in ${g.name || 'this section'}</span></button>`}</section>`;
}

function Row({ c, link }) {
  const ref = useRef();
  useLit(ref, c.updatedAt);
  return html`<li data-key=${c.id}><a class="row" ref=${ref} data-ai=${faceOf(c)} ...${link}><span class="row-dot" data-new=${c.unread} /><${Avatar} ai=${faceOf(c)} size=${42} />
    <span class="row-main"><span class="row-top"><b>${c.title}</b><time>${ago(c.updatedAt)}</time></span>
      <span class="row-from"><b>${SOURCE[c.source] || NAME[c.provider]}</b>${home(c) && `, ${home(c)}`}</span>
      <span class="row-text">${link['data-beside'] && html`<span class="sr">Open on the other side. </span>`}${c.unread && html`<span class="sr">New. </span>`}${c.status === 'done' && html`<${Icon} name="check" size=${14} />`}${c.status === 'working' ? html`<${Dots} ai=${faceOf(c)} /> ${c.tasks ? `${c.tasks.done} of ${c.tasks.total} steps done` : 'Working'}` : c.again ? againLine(c.again) : `${c.lastRole === 'user' ? 'You: ' : ''}${plain(c.lastText)}`}</span></span></a></li>`;
}
