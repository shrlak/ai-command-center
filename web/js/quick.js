// The small window that a shortcut opens from any app: pick an AI, ask, and read the answer right there. It's a normal chat, so you can go on with it later.
import { render, useEffect, useLayoutEffect, useRef, useState } from '/lib/preact.js';
import { AIS, NAME, aiOf, call, connect, desktop, useApi, windows } from './data.js';
import { Composer } from './composer.js';
import { blank, useRoom } from './groups.js';
import { useLive } from './island.js';
import { Dots, Icon, Markdown, Safe, Segments, html } from './ui.js';

const OLD = 10 * 60_000; // after that, the window starts over
const openChat = (id) => (desktop ? desktop.openMain(`#/groups/${id}`) : window.open(`/#/groups/${id}`, '_blank'));

function Answer({ id }) {
  const { room, error } = useRoom(id);
  if (error) return html`<p class="error-text" role="alert">${error}</p>`;
  if (!room) return html`<div class="quick-answer"><${Dots} /></div>`;
  const mine = room.messages.findLast((m) => m.author === 'you'), after = room.messages.filter((m) => m.author !== 'you' && m.id > (mine?.id || 0) && m.stage !== 'pass');
  const group = room.seats.length > 1, m = group ? after.findLast((x) => x.kind === 'final') || after.at(-1) : after.at(-1), busy = room.status === 'running';
  return html`<div class="quick-answer" role="log" aria-label="Answer" aria-busy=${busy}><p class="quick-asked cut">${mine?.text}</p>
    ${group && busy && html`<p class="quiet" role="status">${room.stage || 'Starting'}</p>`}
    ${m?.text ? html`${group && html`<b class="quick-who">${NAME[m.author]}${m.kind === 'final' ? ', final answer' : ''}</b>`}<${Markdown} text=${m.text} />` : m?.status === 'failed' ? html`<p class="error-text" role="alert">${NAME[m.author]} couldn’t answer. ${m.error || ''}</p>` : m?.status === 'stopped' ? html`<p class="quiet">Stopped.</p>` : room.again ? html`<p class="quiet">The limit is used up. The chat goes on by itself once it resets.</p>` : html`<p class="at-work" role="status"><${Dots} ais=${room.seats.map((s) => s.provider)} /><small>${m?.steps?.at(-1) || m?.activity || ''}</small></p>`}</div>`;
}

function Quick() {
  const state = useApi('state', ['settings', 'limits', 'rooms']).data, live = useLive(), box = useRef();
  const [who, setWho] = useState(localStorage.quickAi || 'claude'), [room, setRoom] = useState(null), [round, setRound] = useState(0), used = useRef(0);
  const ai = who === 'group' || AIS.includes(who) ? who : AIS[0], group = ai === 'group';
  const running = live?.sessions.some((s) => s.kind === 'group' && s.id === room);
  const choose = (v) => { localStorage.quickAi = v; setWho(v); setRoom(null); focus(); };
  const focus = () => setTimeout(() => box.current?.querySelector('textarea')?.focus(), 0);
  const anew = () => { setRoom(null); setRound((n) => n + 1); focus(); };
  useEffect(() => { desktop?.onQuick(() => { if (Date.now() - used.current > OLD) setRoom(null); focus(); }); focus(); }, []);
  useEffect(() => {
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); desktop?.quickClose(); return; }
      const n = (e.metaKey || e.ctrlKey) && Number(e.key), all = [...AIS, 'group'];
      if (n >= 1 && n <= all.length) { e.preventDefault(); choose(all[n - 1]); }
    };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key);
  }, []);
  // The window is as high as what's in it.
  useLayoutEffect(() => { const o = new ResizeObserver(() => desktop?.quickSize(box.current.scrollHeight)); o.observe(box.current); return () => o.disconnect(); }, []);
  useEffect(() => {
    const look = state?.settings.ui.appearance || localStorage.look || 'auto', q = matchMedia('(prefers-color-scheme: dark)'), set = () => { document.documentElement.dataset.look = look === 'auto' ? (q.matches ? 'dark' : 'light') : look; };
    set(); q.addEventListener('change', set); return () => q.removeEventListener('change', set);
  }, [state?.settings.ui.appearance]);
  const send = async (text, files) => {
    used.current = Date.now();
    if (room) { await call('room/say', { id: room, text, files }); return; }
    const { setup } = state || await call('state'), seat = !group && (setup.seats.find((s) => s.provider === ai) || blank(ai));
    const { id } = await call('rooms', group ? { ...setup, text, files } : { seats: [seat], lead: ai, places: [], text, files, one: true });
    setRoom(id);
  };
  const st = !group && aiOf(state, ai)?.status.state, off = st && !['ready', 'checking'].includes(st), { short, long } = windows(!group && aiOf(state, ai)?.limits || []), left = (short || long)?.left;
  return html`<main class="ask-window" ref=${box} onClickCapture=${(e) => { if (e.target.closest('.clip, input[type=file]')) desktop?.quickHold(); }}><header><${Segments} label="Who answers" value=${ai} onChange=${choose} options=${[...AIS.map((a) => ({ value: a, label: NAME[a], ai: a })), { value: 'group', label: 'Group', icon: 'groups' }]} /><button type="button" class="icon-button" aria-label="Close" title="Close (Esc)" onClick=${() => desktop?.quickClose()}><${Icon} name="close" size=${16} /></button></header>
    ${room && html`<${Answer} key=${room} id=${room} />`}
    <${Composer} key=${round} files placeholder=${room ? 'Ask more' : group ? 'What should they work on?' : `Ask ${NAME[ai]}`} label=${group ? 'Message the group' : `Message ${NAME[ai]}`} draft="quick" autofocus running=${running} stopLabel="Stop" onStop=${() => call('room/stop', { id: room })} onSend=${send} hold=${off ? `${NAME[ai]} isn’t set up yet. See Settings, AIs.` : null} />
    <footer><small class="num">${off ? `${NAME[ai]} isn’t set up yet` : left != null ? `${left}% left` : ''}</small>${room && html`<span class="pair"><button type="button" class="link" onClick=${anew}>New question</button><button type="button" class="link" onClick=${() => { openChat(room); desktop?.quickClose(); }}>Open chat</button></span>`}</footer></main>`;
}
connect('widget');
render(html`<${Safe}><${Quick} /><//>`, document.getElementById('app'));
