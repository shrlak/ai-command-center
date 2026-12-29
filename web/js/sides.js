// Split screen: two chats or groups next to each other, each with its own message box.
// What's on the second side stands in the address, so reloading, going back and changing tabs keep it.
import { useEffect, useLayoutEffect, useRef, useState } from '/lib/preact.js';
import { NAME, SOURCE, ago, desktop, faceOf, go, home, list, useApi } from './data.js';
import { Avatar, Failed, GroupAvatar, Icon, Skeleton, html, toast } from './ui.js';

const PICK = 'pick'; // the second side is open, and you're choosing what goes there
const DRAG = 'application/x-command-center-chat';
const GAP = 10, NARROWEST = 340; // as in app.css
const KEY = /Mac/.test(navigator.platform) ? '⌘\\' : 'Ctrl+\\';
/** What stands on a side: “chats/…” or “groups/…”. */
const spot = (kind, id) => `${kind}/${id}`;
const parts = (s) => [s.slice(0, s.indexOf('/')), s.slice(s.indexOf('/') + 1)];
const address = (left, right) => { const [kind, id] = parts(left); return `#/${kind}/${encodeURIComponent(id)}${right ? `?beside=${encodeURIComponent(right)}` : ''}`; };

/** Two sides need some room. In a narrower window you see one of them, and the other one comes back once there's room again. */
function useRoom() {
  const [wide, setWide] = useState(() => matchMedia('(min-width: 831px)').matches);
  useEffect(() => { const q = matchMedia('(min-width: 831px)'), look = () => setWide(q.matches); q.addEventListener('change', look); return () => q.removeEventListener('change', look); }, []);
  return wide;
}

/** Which chats are open next to each other, and where the next one goes. tab: 'chats' or 'groups', id: what's open there. */
export function useSides(tab, id, query) {
  const wide = useRoom(), [on, setOn] = useState('left'), fresh = useRef(null), toggle = useRef();
  const left = id && id !== 'new' && id !== 'scheduled' ? spot(tab, id) : null;
  const right = wide && left && query.beside !== left && (query.beside === PICK || /^(chats|groups)\/./.test(query.beside || '')) ? query.beside : null;
  // The side you used last. An empty one goes first: it's waiting for a chat.
  const active = !right ? 'left' : right === PICK ? 'right' : on;
  const where = (s) => (s === left ? 'left' : s === right ? 'right' : null);
  const put = (side, s) => (side === 'right' && left ? address(left, s) : address(s, right));
  /** The link that opens a chat on this side. If it's open already, it stays where it is, and you go there. */
  const link = (side, kind, id) => { const s = spot(kind, id), there = where(s); return { href: there ? address(left, right) : put(side, s), onClick: () => { fresh.current = null; setOn(there || side); } }; };
  const open = (side, kind, id) => { const l = link(side, kind, id); l.onClick(); fresh.current = spot(kind, id); go(l.href); };
  const close = (side) => { setOn('left'); fresh.current = side === 'left' ? right : left; go(address(side === 'left' ? right : left)); };
  toggle.current = () => {
    if (!wide) toast('Make the window wider to see two chats.');
    else if (!left) toast('Open a chat first. The second one then goes next to it.');
    else if (right) close(right === PICK || on === 'left' ? 'right' : 'left'); else go(address(left, PICK));
  };
  useEffect(() => {
    const now = () => toggle.current(), key = (e) => { if (!desktop && e.key === '\\' && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) { e.preventDefault(); now(); } }; // on the Mac, the menu has this key
    addEventListener('split', now); addEventListener('keydown', key);
    return () => { removeEventListener('split', now); removeEventListener('keydown', key); };
  }, []);
  return {
    left, right, active, setOn, open, close, fresh,
    /** For a row in the list. */
    row: (kind, id) => {
      const there = where(spot(kind, id));
      return { ...link(active, kind, id), 'aria-current': there === active ? 'true' : null, 'data-beside': !!there && there !== active, ...(wide && { draggable: true, onDragStart: (e) => { e.dataTransfer.clearData(); e.dataTransfer.setData(DRAG, spot(kind, id)); e.dataTransfer.effectAllowed = 'move'; } }) };
    },
    /** For the chat on this side: how it opens another one, and its button in the header. */
    side: (name) => ({ can: wide, two: !!right && right !== PICK, picking: right === PICK, fresh: fresh.current === (name === 'left' ? left : right), link: (kind, id) => link(name, kind, id), open: (kind, id) => open(name, kind, id), split: () => toggle.current(), close: () => close(name) }),
    /** A chat was dropped on this half. The one that was there makes room, or they change places. */
    drop: (half, s) => {
      const there = where(s), two = right && right !== PICK;
      const pair = !left ? [s] : there ? (two && there !== half ? [right, left] : [left, right]) : half === 'right' ? [left, s] : [s, right || left];
      setOn(pair[1] === s ? 'right' : 'left'); go(address(...pair));
    },
  };
}

/** In the header of a chat: opens a second one next to it, or closes this side. */
export const SideButton = ({ side }) => side.can && (side.two ? html`<button type="button" class="icon-button" aria-label="Close this side" title="Close this side" onClick=${side.close}><${Icon} name="close" size=${18} /></button>`
  : html`<button type="button" class="icon-button" aria-label="Split screen" title=${`Split screen (${KEY})`} aria-pressed=${side.picking} onClick=${side.split}><${Icon} name="split" size=${21} /></button>`);

/** The part of the page next to the list: one chat, or two with a divider you can move. draw(kind, id, side) shows one of them, and children what's there while nothing is open. */
export function Sides({ s, draw, children }) {
  const { left, right, active, fresh } = s, box = useRef(), [at, setAt] = useState(() => Number(localStorage.splitAt) || 50), [over, setOver] = useState(null);
  // A chat that changes sides moves over as it is, with what you scrolled to and what you were writing.
  const was = useRef({ keys: ['a', 'b'] }).current;
  if (was.left !== left || was.right !== right) { if ((left && left === was.right) || (right && right === was.left)) was.keys.reverse(); was.left = left; was.right = right; }
  // Once a side closed, the keyboard goes on in the one that stayed.
  useEffect(() => { if (left && fresh.current === left && !box.current.contains(document.activeElement)) box.current.querySelector('.detail').focus({ preventScroll: true }); }, [left, right]);
  const half = (e) => { const r = box.current.getBoundingClientRect(); return !left ? 'all' : (e.clientX - r.left) / r.width < at / 100 ? 'left' : 'right'; };
  const ours = (e) => e.dataTransfer.types.includes(DRAG);
  const pane = (name, what, key) => html`<section class="detail" key=${key} tabindex="-1" data-on=${!!right && active === name} aria-label=${right ? `${name === 'left' ? 'Left' : 'Right'} side` : null} onPointerDownCapture=${() => s.setOn(name)} onFocusCapture=${() => s.setOn(name)}>${what === PICK ? html`<${Pick} s=${s} />` : what ? draw(...parts(what), s.side(name)) : children}</section>`;
  return html`<div class="sides" ref=${box} data-split=${!!right} style=${`--at:${at}`} onDragOver=${(e) => { if (ours(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(half(e)); } }} onDragLeave=${(e) => { if (!box.current.contains(e.relatedTarget)) setOver(null); }} onDrop=${(e) => { setOver(null); if (ours(e)) { e.preventDefault(); s.drop(half(e), e.dataTransfer.getData(DRAG)); } }}>
    ${pane('left', left, was.keys[0])}${right && html`<${Divider} key="divider" box=${box} at=${at} onMove=${setAt} />`}${right && pane('right', right, was.keys[1])}
    ${over && html`<div class="drop" key="drop" data-at=${over} aria-hidden="true"><span>Open here</span></div>`}</div>`;
}

/** Drag it, or use the arrow keys. A double click makes both sides the same. */
function Divider({ box, at, onMove }) {
  const now = useRef(at);
  // While you drag, only the page's measures change. The chats themselves are drawn again once you let go.
  const show = (v) => { const least = Math.min(50, (NARROWEST / (box.current.clientWidth - GAP)) * 100); now.current = Math.round(Math.min(100 - least, Math.max(least, v)) * 10) / 10; box.current.style.setProperty('--at', now.current); };
  const keep = () => { localStorage.splitAt = now.current; onMove(now.current); };
  const drag = (e) => { const r = box.current.getBoundingClientRect(); show(((e.clientX - r.left - GAP / 2) / (r.width - GAP)) * 100); };
  const key = (e) => { const to = { ArrowLeft: at - 2, ArrowRight: at + 2, Home: 0, End: 100 }[e.key]; if (to != null) { e.preventDefault(); show(to); keep(); } };
  return html`<div class="divider" role="separator" tabindex="0" aria-orientation="vertical" aria-label="Width of the two sides" aria-valuemin="0" aria-valuemax="100" aria-valuenow=${Math.round(at)} title="Drag to change the width. Double-click to make both the same."
    onPointerDown=${(e) => { if (!e.button) { e.preventDefault(); e.currentTarget.focus({ preventScroll: true }); e.currentTarget.setPointerCapture(e.pointerId); } }} onPointerMove=${(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e); }} onPointerUp=${keep} onPointerCancel=${keep} onDblClick=${() => { show(50); keep(); }} onKeyDown=${key} />`;
}

/** The empty second side: your chats and groups, newest first. The list on the left works too. */
function Pick({ s }) {
  const [search, setSearch] = useState(''), [find, setFind] = useState(''), field = useRef();
  useEffect(() => { const t = setTimeout(() => setFind(search.trim()), search.trim() ? 180 : 0); return () => clearTimeout(t); }, [search]);
  useLayoutEffect(() => { field.current.focus({ preventScroll: true }); }, []); // at once, so no letter gets lost
  const chats = useApi(`chats?${new URLSearchParams({ limit: 40, ...(find && { search: find }) })}`, ['chats']), rooms = useApi('rooms', ['rooms', 'room']);
  // While the next answer is on its way, the last one stays.
  const last = useRef(null);
  if (chats.data && rooms.data) last.current = { word: find, chats: chats.data.chats, rooms: rooms.data };
  const rows = last.current && [...last.current.chats.map((c) => ({ kind: 'chats', id: c.id, title: c.title, at: c.updatedAt, from: [SOURCE[c.source] || NAME[c.provider], home(c)].filter(Boolean).join(', '), face: html`<${Avatar} ai=${faceOf(c)} size=${36} />` })),
    ...last.current.rooms.filter((r) => r.title.toLowerCase().includes(last.current.word.toLowerCase())).map((r) => ({ kind: 'groups', id: r.id, title: r.title, at: r.updatedAt, from: `Group with ${list(r.seats.map((x) => NAME[x.provider]))}`, face: html`<${GroupAvatar} ais=${r.seats.map((x) => x.provider)} size=${36} />` }))]
    .filter((x) => spot(x.kind, x.id) !== s.left).sort((x, y) => y.at - x.at);
  const pick = (x) => s.open('right', x.kind, x.id);
  return html`<div class="thread pick"><header class="thread-head"><h2>Pick a second chat</h2><button type="button" class="icon-button" aria-label="Close this side" title="Close this side" onClick=${() => s.close('right')}><${Icon} name="close" size=${18} /></button></header>
    <div class="scroller"><label class="search"><${Icon} name="search" size=${17} /><input type="search" ref=${field} placeholder="Search chats and groups" aria-label="Search chats and groups" value=${search} onInput=${(e) => setSearch(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter' && rows?.[0] && last.current.word === search.trim()) pick(rows[0]); }} /></label>
      ${chats.error ? html`<${Failed} error=${chats.error} retry=${chats.reload} />` : !rows ? html`<${Skeleton} rows=${6} />` : rows.length ? html`<ul class="rows">${rows.map((x) => html`<li key=${spot(x.kind, x.id)}><button type="button" class="row" onClick=${() => pick(x)}>${x.face}<span class="row-main"><span class="row-top"><b>${x.title}</b><time>${ago(x.at)}</time></span><span class="row-from">${x.from}</span></span></button></li>`)}</ul>`
        : html`<p class="quiet center">${last.current.word ? `No chat contains “${last.current.word}”.` : 'There’s no other chat yet.'}</p>`}</div></div>`;
}
