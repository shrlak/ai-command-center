// What a group works with: folders on this computer, GitHub repositories, and what's at Cloudflare. You tick as many as you like.
import { useMemo, useState } from '/lib/preact.js';
import { ago, desktop, folder, useApi } from './data.js';
import { PickFolder } from './projects.js';
import { Icon, Logo, Sheet, Skeleton, html } from './ui.js';

const CF = { worker: 'Worker', pages: 'Pages site', d1: 'Database', r2: 'Bucket' };
export const MOST = 100;
export const placeKey = (p) => (p.kind === 'folder' ? `folder:${p.path}` : p.kind === 'repo' ? `repo:${p.name.toLowerCase()}` : `cloudflare:${p.account}:${p.type}:${p.name}`);
export const placeWords = (p) => (p.kind === 'folder' ? 'Folder' : p.kind === 'repo' ? 'GitHub repository' : `Cloudflare ${CF[p.type] === 'Pages site' ? 'Pages site' : CF[p.type].toLowerCase()}`);
export const PlaceIcon = ({ p, size = 20 }) => (p.kind === 'folder' ? html`<${Icon} name="projects" size=${size} />` : html`<${Logo} name=${p.kind === 'repo' ? 'github' : p.type} size=${size} />`);
/** Everything that belongs to a project. */
export const placesOf = (p) => (!p ? [] : [p.path ? { kind: 'folder', path: p.path, name: p.name } : p.repo ? { kind: 'repo', name: p.repo } : null, p.cloudflare && { kind: 'cloudflare', account: p.cloudflare.account, type: p.cloudflare.kind, name: p.cloudflare.name }].filter(Boolean));

/** The chosen ones as tokens. After a few, the rest is a number that opens the list. */
export function PlaceTokens({ places, onChange, onMore, most = 4 }) {
  const shown = places.length > most ? places.slice(0, most - 1) : places, rest = places.length - shown.length;
  return html`${shown.map((p) => html`<span class="token" key=${placeKey(p)} title=${p.path || placeWords(p)}><span class="token-name"><${PlaceIcon} p=${p} size=${17} /><span class="cut">${p.name}</span></span><button type="button" class="token-x" aria-label=${`Remove ${p.name}`} onClick=${() => onChange(places.filter((x) => x !== p))}><${Icon} name="close" size=${13} stroke-width="2.4" /></button></span>`)}
    ${rest > 0 && html`<button type="button" class="token more" onClick=${onMore}>and ${rest} more</button>`}`;
}

function Section({ title, rows, on, toggle, all, children, none }) {
  const left = rows.filter((r) => !on.has(placeKey(r.p)));
  return html`<section class="place-group" aria-label=${title}><header><h3>${title}</h3>${rows.length > 1 && html`<button type="button" class="link" onClick=${() => all(rows.map((r) => r.p), left.length > 0)}>${left.length ? `Select all ${rows.length}` : 'Select none'}</button>`}</header>
    ${children}${rows.length > 0 ? html`<ul class="rows">${rows.map(({ p, sub, at }) => { const k = placeKey(p); return html`<li key=${k}><label class="row slim check"><input type="checkbox" checked=${on.has(k)} onChange=${() => toggle(p)} /><${PlaceIcon} p=${p} /><span class="row-main"><span class="row-top"><b>${p.name}</b>${at ? html`<time>${ago(at)}</time>` : null}</span>${sub && html`<span class="row-text one">${sub}</span>`}</span></label></li>`; })}</ul>` : none && html`<p class="quiet">${none}</p>`}</section>`;
}

export function PickPlaces({ places, projects = [], onSave, onClose }) {
  const [mine, setMine] = useState(places), [s, setS] = useState(''), [browsing, setBrowsing] = useState(false), [tab, setTab] = useState('all'), [error, setError] = useState(null), [busy, setBusy] = useState(false);
  const gh = useApi('github/repos', ['settings']), cf = useApi('cloudflare', ['cloudflare', 'settings']);
  const on = new Set(mine.map(placeKey)), local = useMemo(() => new Map(projects.filter((p) => p.path && p.repo).map((p) => [p.repo.toLowerCase(), p.path])), [projects]);
  const toggle = (p) => { const k = placeKey(p); setError(null); setMine((m) => (m.some((x) => placeKey(x) === k) ? m.filter((x) => placeKey(x) !== k) : [...m, p])); };
  const all = (list, add) => { const keys = new Set(list.map(placeKey)); setError(null); setMine((m) => { const rest = m.filter((x) => !keys.has(placeKey(x))); return add ? [...rest, ...list] : rest; }); };
  const add = (path) => { setBrowsing(false); if (path) all([{ kind: 'folder', path, name: folder(path) || path }], true); };
  const save = async () => { if (mine.length > MOST) return setError(`A group can work with up to ${MOST} of them. Take some away first.`); setBusy(true); try { await onSave(mine); onClose(); } catch (e) { setError(e.message); setBusy(false); } };
  if (browsing) return html`<${PickFolder} start="" onPick=${add} onClose=${() => setBrowsing(false)} />`;
  const known = new Set(projects.filter((p) => p.path).map((p) => p.path)), fits = (...t) => t.join(' ').toLowerCase().includes(s.trim().toLowerCase());
  const folders = [...mine.filter((p) => p.kind === 'folder' && !known.has(p.path)).map((p) => ({ p, sub: p.path })), ...projects.filter((p) => p.path && p.there !== false).map((p) => ({ p: { kind: 'folder', path: p.path, name: p.name }, sub: p.path, at: p.at }))].filter((r) => fits(r.p.name, r.sub));
  const repos = (gh.data || []).map((r) => ({ p: { kind: 'repo', name: r.name }, sub: local.has(r.name.toLowerCase()) ? `On this computer in ${local.get(r.name.toLowerCase())}` : [r.private ? 'Private' : 'Public', r.description].filter(Boolean).join(', '), at: r.pushedAt })).filter((r) => fits(r.p.name, r.sub));
  const sites = (cf.data?.items || []).map((i) => ({ p: { kind: 'cloudflare', account: i.account, type: i.kind, name: i.name }, sub: CF[i.kind], at: i.at })).filter((r) => fits(r.p.name, r.sub));
  const count = (kind) => mine.filter((p) => p.kind === kind).length, show = (t) => tab === 'all' || tab === t, found = (show('folder') ? folders.length : 0) + (show('repo') ? repos.length : 0) + (show('cloudflare') ? sites.length : 0);
  const TABS = [['all', 'All', mine.length], ['folder', 'Folders', count('folder')], ['repo', 'GitHub', count('repo')], ['cloudflare', 'Cloudflare', count('cloudflare')]];
  return html`<${Sheet} wide title="What may they open?" onClose=${onClose} footer=${html`<span class="picked" role="status">${mine.length ? `${mine.length} selected` : 'Nothing selected'}</span><button type="button" class="button" onClick=${onClose}>Cancel</button><button type="button" class="button primary" disabled=${busy} onClick=${save}>Save selection</button>`}>
    <div class="place-top"><input class="field" type="search" placeholder="Search by name" aria-label="Search folders, repositories and Cloudflare" autofocus value=${s} onInput=${(e) => setS(e.target.value)} />
      <div class="pills" role="group" aria-label="Show">${TABS.map(([t, name, n]) => html`<button type="button" class="pill" key=${t} aria-pressed=${tab === t} onClick=${() => setTab(t)}>${name}${n > 0 && html`<i><span class="sr">, </span>${n}<span class="sr"> selected</span></i>`}</button>`)}</div></div>
    ${error && html`<p class="error-text" role="alert">${error}</p>`}
    ${show('folder') && (!s || folders.length > 0) && html`<${Section} title="Folders on this computer" rows=${folders} on=${on} toggle=${toggle} all=${all}><button type="button" class="row slim add-folder" onClick=${async () => (desktop ? add(await desktop.pickFolder()) : setBrowsing(true))}><${Icon} name="plus" /><span class="row-main"><b>Add another folder</b></span></button><//>`}
    ${show('repo') && (!s || repos.length > 0) && html`<${Section} title="GitHub repositories" rows=${repos} on=${on} toggle=${toggle} all=${all} none=${gh.data && 'Your GitHub account has no repositories yet.'}>${gh.error ? html`<p class="quiet">${gh.error} <a class="link" href="#/settings/github" onClick=${onClose}>Connect GitHub</a></p>` : gh.loading && html`<${Skeleton} rows=${3} />`}<//>`}
    ${show('cloudflare') && (!s || sites.length > 0) && html`<${Section} title="Cloudflare" rows=${sites} on=${on} toggle=${toggle} all=${all} none=${cf.data?.connected && 'This account has nothing deployed yet.'}>${cf.error || (cf.data && !cf.data.connected) ? html`<p class="quiet">${cf.error || cf.data.error || 'Cloudflare isn’t connected.'} <a class="link" href="#/settings/cloudflare" onClick=${onClose}>Connect Cloudflare</a></p>` : cf.loading ? html`<${Skeleton} rows=${3} />` : cf.data?.gaps?.length > 0 && html`<p class="quiet">The token can’t list ${cf.data.gaps.join(', ')}.</p>`}<//>`}
    ${s && !found && !gh.loading && !cf.loading && html`<p class="quiet center" role="status">Nothing matches “${s}”.</p>`}<//>`;
}
