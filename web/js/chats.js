import { useEffect, useRef, useState } from '/lib/preact.js';
import { NAME, SOURCE, ago, folder, place, plural, useApi } from './data.js';
import { Avatar, Dots, Empty, Failed, Icon, Segments, Skeleton, html, plain, useGlide, useLit } from './ui.js';
import { againLine } from './again.js';
import { Chat } from './chat.js';

const SHOW = [['', 'All'], ['waiting', 'Your turn'], ['working', 'Working'], ['done', 'Done']];
const KIND = { '': 'All kinds', coding: 'Coding', regular: 'Regular' };
const GROUP = { time: 'Newest', project: 'By folder', ai: 'By app' };

export function Chats({ state, id, query }) {
  const [show, setShow] = useState(query.show || sessionStorage.show || '');
  const [ai, setAi] = useState('');
  const [kind, setKind] = useState(sessionStorage.kind || '');
  const [by, setBy] = useState(localStorage.chatsBy || 'time');
  const [search, setSearch] = useState('');
  const [find, setFind] = useState('');
  const [limit, setLimit] = useState(60);
  useEffect(() => { if (query.show !== undefined) setShow(query.show); }, [query.show]);
  useEffect(() => { sessionStorage.show = show; sessionStorage.kind = kind; }, [show, kind]);
  // Asks once you pause, not after every letter.
  useEffect(() => { const t = setTimeout(() => setFind(search.trim()), search.trim() ? 180 : 0); return () => clearTimeout(t); }, [search]);
  const p = new URLSearchParams({ limit, ...(show && { status: show }), ...(ai && { provider: ai }), ...(kind && { kind }), ...(find && { search: find }) });
  const chats = useApi(`chats?${p}`, ['chats']);
  const last = useRef(null);
  if (chats.data) last.current = chats.data;
  const data = chats.data || last.current;
  const rows = data?.chats || [];
  const ref = useRef();
  const groups = by === 'time' ? [['', rows]] : [...rows.reduce((m, c) => { const k = by === 'ai' ? SOURCE[c.source] || NAME[c.provider] : place(c); return m.set(k, [...(m.get(k) || []), c]); }, new Map())];
  useGlide(ref, rows.map((c) => c.id).join());
  const filtered = show || ai || kind || find;
  const total = show ? data?.counts[show] : data?.counts.all;
  return html`<div class="split" data-detail=${!!id}><aside class="list" aria-label="Chats"><div class="list-head"><h1>Chats</h1>
      <select class="field small" aria-label="Which chats" value=${kind} onChange=${(e) => setKind(e.target.value)}>${Object.entries(KIND).map(([k, v]) => html`<option key=${k} value=${k}>${v}</option>`)}</select>
      <select class="field small" aria-label="Arrange chats" value=${by} onChange=${(e) => { setBy(e.target.value); localStorage.chatsBy = e.target.value; }}>${Object.entries(GROUP).map(([k, v]) => html`<option key=${k} value=${k}>${v}</option>`)}</select></div>
      <div class="filters"><label class="search"><${Icon} name="search" size=${17} /><input type="search" placeholder="Search every message" aria-label="Search every message" value=${search} onInput=${(e) => setSearch(e.target.value)} /></label>
        <${Segments} label="Show" value=${show} onChange=${setShow} options=${SHOW.map(([value, label]) => ({ value, label, count: value ? data?.counts[value] : 0 }))} />
        <div class="ai-filter" role="group" aria-label="Only one AI">${Object.keys(NAME).map((a) => html`<button type="button" key=${a} aria-pressed=${ai === a} onClick=${() => setAi(ai === a ? '' : a)}><${Avatar} ai=${a} size=${20} />${NAME[a]}</button>`)}</div></div>
      <p class="sr" role="status">${data ? plural(total || 0, 'chat') : ''}</p>
      ${chats.error ? html`<${Failed} error=${chats.error} retry=${chats.reload} />` : !data ? html`<${Skeleton} rows=${7} />` : rows.length ? html`<div class="rows-scroll">${groups.map(([name, list]) => html`<div key=${name}>${name && html`<h2 class="rows-title">${name}</h2>`}<ul class="rows" ref=${by === 'time' ? ref : null}>${list.map((c) => html`<${Row} key=${c.id} c=${c} on=${c.id === id} />`)}</ul></div>`)}
        ${total > rows.length && html`<button type="button" class="link more" onClick=${() => setLimit(Math.min(200, limit + 60))}>${limit >= 200 ? `Showing ${rows.length} of ${total}. Search to find older ones.` : `Show more (${rows.length} of ${total})`}</button>`}</div>`
        : filtered ? html`<div class="quiet pad"><p>${find ? `No chat contains “${find}”.` : { waiting: 'No chat is waiting for you.', working: 'Nothing is running right now.', done: 'Chats you mark as done show up here.', '': kind === 'regular' ? 'No regular chats yet. They come in with an export.' : 'No chats here yet.' }[show]}</p>${kind === 'regular' && !show && !find && html`<a class="link" href="#/settings/sync">Bring them in</a>`}<button type="button" class="link" onClick=${() => { setSearch(''); setAi(''); setKind(''); setShow(''); }}>Show all chats</button></div>`
        : html`<div class="quiet pad"><p>Chats from Claude Code, Claude Cowork, Codex and Antigravity appear by themselves. You can connect the websites and your phone too.</p><a class="link" href="#/settings/sync">Connect the websites</a></div>`}</aside>
    <section class="detail">${id ? html`<${Chat} key=${id} id=${id} />` : html`<${Empty} icon="chats" title="Pick a chat" text="Every chat with every AI, in one list. Blue means it’s your turn." />`}</section></div>`;
}

function Row({ c, on }) {
  const ref = useRef();
  useLit(ref, c.updatedAt);
  return html`<li data-key=${c.id}><a class="row" ref=${ref} data-ai=${c.provider} href=${`#/chats/${encodeURIComponent(c.id)}`} aria-current=${on ? 'true' : null}><span class="row-dot" data-status=${c.status} /><${Avatar} ai=${c.provider} size=${42} />
    <span class="row-main"><span class="row-top"><b>${c.title}</b><time>${ago(c.updatedAt)}</time></span>
      <span class="row-from"><b>${SOURCE[c.source] || NAME[c.provider]}</b>${(folder(c.cwd) || c.project) && `, ${folder(c.cwd) || c.project}`}</span>
      <span class="row-text">${c.status === 'waiting' && html`<span class="sr">Waiting for you. </span>`}${c.status === 'done' && html`<${Icon} name="check" size=${14} />`}${c.status === 'working' ? html`<${Dots} ai=${c.provider} /> ${c.tasks ? `${c.tasks.done} of ${c.tasks.total} steps done` : 'Working'}` : c.again ? againLine(c.again) : `${c.lastRole === 'user' ? 'You: ' : ''}${plain(c.lastText)}`}</span></span></a></li>`;
}
