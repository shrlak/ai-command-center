import { render, useEffect, useLayoutEffect, useRef, useState } from '/lib/preact.js';
import { connect, desktop, go, on, useApi } from './data.js';
import { Viewer } from './files.js';
import { Groups } from './groups.js';
import { Chats } from './chats.js';
import { Home } from './home.js';
import { Island, useLive } from './island.js';
import { Projects } from './projects.js';
import { Settings } from './settings.js';
import { Usage } from './usage.js';
import { Icon, Safe, Toasts, html } from './ui.js';

const TABS = [['home', 'Home', Home], ['groups', 'Groups', Groups], ['chats', 'Chats', Chats], ['usage', 'Usage', Usage], ['projects', 'Projects', Projects], ['settings', 'Settings', Settings]];
const parse = () => {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [tab, ...rest] = path.split('/');
  return { tab: TABS.some(([id]) => id === tab) ? tab : 'home', id: rest.length ? decodeURIComponent(rest.join('/')) : null, query: Object.fromEntries(new URLSearchParams(query)) };
};
const place = {}; // where you were in each tab

function TabBar({ tab, waiting, update }) {
  const ref = useRef();
  const [box, setBox] = useState(null);
  useLayoutEffect(() => {
    const measure = () => { const el = ref.current.querySelector('[aria-current]'); setBox({ x: el.offsetLeft, w: el.offsetWidth }); };
    measure();
    const o = new ResizeObserver(measure); o.observe(ref.current);
    return () => o.disconnect();
  }, [tab, waiting]);
  return html`<nav class="tabbar" aria-label="Sections" ref=${ref}><span class="tab-lens" style=${box ? `transform:translateX(${box.x}px);width:${box.w}px` : 'opacity:0'} />
    ${TABS.map(([id, name]) => html`<a key=${id} href=${`#/${id === tab ? id : place[id] || id}`} aria-current=${id === tab ? 'page' : null}><${Icon} name=${id} /><span>${name}</span>${id === 'chats' && waiting > 0 && html`<b class="badge num" aria-label=${`${waiting} new`}>${waiting}</b>`}${id === 'settings' && update && html`<i class="mark"><span class="sr">, new version</span></i>`}</a>`)}</nav>`;
}

function App() {
  const [route, setRoute] = useState(parse);
  const [offline, setOffline] = useState(false);
  const state = useApi('state', ['settings', 'limits', 'projects', 'chats', 'rooms']);
  const live = useLive();
  const main = useRef();
  useEffect(() => {
    const change = () => setRoute(parse());
    addEventListener('hashchange', change);
    let timer;
    const off = on((e) => { if (e.type === 'offline') timer ??= setTimeout(() => setOffline(true), 2500); if (e.type === 'online') { clearTimeout(timer); timer = null; setOffline(false); } });
    const keys = (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const n = Number(e.key);
      if (n >= 1 && n <= TABS.length) { e.preventDefault(); go(`#/${place[TABS[n - 1][0]] || TABS[n - 1][0]}`); }
      else if (e.key === ',') { e.preventDefault(); go('#/settings'); }
      else if (e.key === 'n' && desktop) { e.preventDefault(); go('#/groups/new'); }
    };
    addEventListener('keydown', keys);
    // “Split Screen” in the Mac app's menu. From another page, it takes you to your chats first.
    const split = () => { if (/^(chats|groups)$/.test(parse().tab)) dispatchEvent(new Event('split')); else go(`#/${place.chats || 'chats'}`); };
    desktop?.onOpen((to) => (to === 'split' ? split() : go(to)));
    return () => { removeEventListener('hashchange', change); removeEventListener('keydown', keys); off(); };
  }, []);
  const { tab, id } = route, beside = route.query.beside;
  useEffect(() => { place[tab] = id && !(tab === 'groups' && id === 'new') ? `${tab}/${encodeURIComponent(id)}${beside ? `?beside=${encodeURIComponent(beside)}` : ''}` : tab; if (tab === 'settings' || tab === 'usage' || tab === 'home') main.current?.scrollTo(0, 0); }, [tab, id, beside]);
  useEffect(() => {
    const look = state.data?.settings.ui.appearance || localStorage.look || 'auto';
    localStorage.look = look;
    const q = matchMedia('(prefers-color-scheme: dark)');
    const set = () => { document.documentElement.dataset.look = look === 'auto' ? (q.matches ? 'dark' : 'light') : look; };
    set(); q.addEventListener('change', set);
    return () => q.removeEventListener('change', set);
  }, [state.data?.settings.ui.appearance]);
  const View = TABS.find(([x]) => x === tab)[2];
  return html`<a class="skip" href="#main" onClick=${(e) => { e.preventDefault(); main.current.focus(); }}>Skip to content</a>
    <header class="top"><${TabBar} tab=${tab} waiting=${live?.waiting} update=${live?.update} /><${Safe} quiet when=${[live]}><${Island} live=${live} onOpen=${go} /><//></header>
    ${offline && html`<div class="offline" role="status">The app’s background part stopped. What you see may be old. Trying to reconnect.</div>`}
    <main id="main" ref=${main} tabindex="-1" data-tab=${tab} key=${tab}><${Safe} when=${[id, state.data, live]}><${View} state=${state.data} reloadState=${state.reload} id=${id} query=${route.query} live=${live} /><//></main>
    <${Viewer} /><${Toasts} />`;
}

// A file that misses a message box must not replace the page.
for (const type of ['dragover', 'drop']) addEventListener(type, (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files') && !e.defaultPrevented) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } });
if (desktop) document.documentElement.classList.add('desktop', desktop.platform);
connect();
render(html`<${App} />`, document.getElementById('app'));
