import { useRef, useState } from '/lib/preact.js';
import { ago, call, desktop, facts, folder, go, plural, since, useApi } from './data.js';
import { Avatar, Confirm, Empty, Failed, Icon, LitLine, Live, Logo, Sheet, Skeleton, attempt, html, toast, useLit } from './ui.js';

const KIND = { worker: 'Worker', pages: 'Pages', d1: 'D1 database', r2: 'R2 bucket' };
const STATE = { success: ['check', 'Passed'], failure: ['warn', 'Failed'], cancelled: ['close', 'Cancelled'], timed_out: ['warn', 'Timed out'], in_progress: ['refresh', 'Running'], queued: ['refresh', 'Waiting to run'], active: ['refresh', 'Deploying'], canceled: ['close', 'Cancelled'], idle: ['refresh', 'Waiting'] };
const Out = ({ href, children }) => html`<a class="out" href=${href} target="_blank" rel="noopener noreferrer">${children}<${Icon} name="out" size=${15} /></a>`;
const Badge = ({ state, words = STATE }) => { const [icon, text] = words[state] || ['info', String(state || 'Unknown').replace(/_/g, ' ')]; return html`<span class="state" data-state=${state}><${Icon} name=${icon} size=${15} stroke-width="2.2" />${text}</span>`; };

export function Projects({ state, id, query }) {
  const [adding, setAdding] = useState(!!query.add);
  const projects = state?.projects;
  return html`<div class="split" data-detail=${!!id}><aside class="list" aria-label="Projects"><div class="list-head"><h1>Projects</h1><button type="button" class="icon-button compose" aria-label="Add project" title="Add project" onClick=${() => setAdding(true)}><${Icon} name="plus" size=${22} /></button></div>
      ${!projects ? html`<${Skeleton} rows=${3} />` : projects.length ? html`<ul class="rows">${projects.map((p) => html`<${Row} key=${p.id} p=${p} on=${p.id === id} />`)}</ul>` : html`<p class="quiet pad">A project ties a folder to its GitHub repository and Cloudflare site.</p>`}</aside>
    <section class="detail">${id ? html`<${Project} key=${id} id=${id} />` : html`<${Empty} icon="projects" title=${projects?.length ? 'Pick a project' : 'Add your first project'} text="See its changes, pull requests and deployments, and let your AIs work in its folder."><button type="button" class="button primary" onClick=${() => setAdding(true)}>Add project</button><//>`}</section>
    ${adding && html`<${Edit} state=${state} onClose=${() => { setAdding(false); if (query.add) go('#/projects'); }} onSaved=${(pid) => { setAdding(false); go(`#/projects/${pid}`); }} />`}</div>`;
}

function Row({ p, on }) {
  const ref = useRef(), words = facts(p), run = p.now?.run, site = p.now?.site?.state;
  useLit(ref, words);
  const mark = [run, site].includes('failure') ? 'failure' : [run, site].some((s) => ['in_progress', 'queued', 'active'].includes(s)) ? 'active' : null;
  return html`<li><a class="row" ref=${ref} href=${`#/projects/${p.id}`} aria-current=${on ? 'true' : null}><span class="tile big"><${Icon} name="projects" size=${24} /></span><span class="row-main"><span class="row-top"><b>${p.name}</b></span><span class="row-text">${words}</span></span>${mark && html`<span class="state" data-state=${mark}>${mark === 'failure' ? html`<${Icon} name="warn" size=${18} />` : html`<i class="pulse" />`}</span>`}</a></li>`;
}

function Project({ id }) {
  // Changes arrive by themselves. Asking again now and then tells the server that this project is on the screen, so it looks more often.
  const p = useApi(`project?id=${id}`, [(e) => e.type === 'project' && e.id === id, 'settings'], { every: 20_000 });
  const [busy, setBusy] = useState(false);
  const reload = async () => { setBusy(true); await attempt(() => call('project/reload', { id })); await p.reload(); setBusy(false); };
  const chats = useApi(`chats?project=${id}&limit=8`, ['chats']);
  const [edit, setEdit] = useState(false), [gone, setGone] = useState(false);
  if (p.error && !p.data) return html`<${Empty} icon="warn" title="This project can’t be shown" text=${p.error}><button type="button" class="button" onClick=${p.reload}>Try again</button><//>`;
  const d = p.data;
  if (!d) return html`<div class="project"><${Skeleton} rows=${4} /></div>`;
  const g = d.git, h = d.github, s = d.site;
  return html`<div class="project"><header class="project-head"><a class="icon-button back" href="#/projects" aria-label="All projects"><${Icon} name="left" /></a><h1>${d.name}<small class="live-line"><${Live} />${d.checkedAt ? `Checked ${since(d.checkedAt)}` : ''}</small></h1><button type="button" class="icon-button" aria-label="Check again now" title="Check again now" aria-busy=${busy} disabled=${busy} onClick=${reload}><${Icon} name="refresh" /></button><button type="button" class="button" onClick=${() => setEdit(true)}>Edit</button>
      ${d.path && html`<a class="button primary" href=${`#/groups/new?project=${id}`}>Start group chat</a>`}</header>
    <section class="inset"><h2>Folder</h2><div>${!d.path ? html`<div class="line"><span>No folder chosen</span><button type="button" class="link" onClick=${() => setEdit(true)}>Choose folder</button></div>` : html`<div class="line"><span class="path">${d.path}</span></div>
        ${!g ? html`<div class="line"><small>Checking</small></div>` : g.missing ? html`<div class="line error-text">This folder can’t be found. It may have been moved.</div>` : g.error ? html`<div class="line error-text">${g.error}</div>` : g.git ? html`<${LitLine} value=${`${g.branch}${g.changed}${g.ahead}${g.behind}`}><span><${Logo} name="git" size=${17} label="Git" />${g.branch}</span><span>${[g.changed ? `${plural(g.changed, 'file')} changed` : 'No changes', g.ahead && `${plural(g.ahead, 'commit')} to push`, g.behind && `${plural(g.behind, 'commit')} to pull`].filter(Boolean).join(', ')}</span><//>${g.commits.slice(0, 3).map((c) => html`<div class="line" key=${c.hash}><span class="cut">${c.title}</span><small>${ago(c.at)}</small></div>`)}` : html`<div class="line">Not a Git folder</div>`}`}</div></section>
    <section class="inset"><h2><${Logo} name="github" size=${18} />GitHub</h2><div>${!d.repo ? html`<div class="line"><span>No repository linked</span><button type="button" class="link" onClick=${() => setEdit(true)}>Choose repository</button></div>` : !h ? html`<div class="line"><span>${d.repo}</span><small>Checking</small></div>` : h.error ? html`<div class="line"><span>${d.repo}</span></div><div class="line error-text"><span>${h.error}</span><a href="#/settings/github">Open GitHub settings</a></div>` : html`<div class="line"><${Out} href=${h.url}>${d.repo}<//></div>${h.late && html`<div class="line"><small>${h.late} This is the last answer.</small></div>`}${h.run && html`<${LitLine} value=${h.run.state + (h.run.at || '')}><span>Last build</span><${Badge} state=${h.run.state} /><//>`}
        <${LitLine} value=${h.pulls?.length}><span>Pull requests</span><span>${h.pulls ? h.pulls.length || 'None open' : 'Not allowed by the token'}</span><//>${h.pulls?.slice(0, 5).map((x) => html`<div class="line sub" key=${x.number}><${Out} href=${x.url}>${x.title}<//><small>#${x.number}${x.draft ? ', draft' : ''}</small></div>`)}
        <${LitLine} value=${h.issues?.length}><span>Issues</span><span>${h.issues ? h.issues.length || 'None open' : 'Not allowed by the token'}</span><//>${h.issues?.slice(0, 5).map((x) => html`<div class="line sub" key=${x.number}><${Out} href=${x.url}>${x.title}<//><small>#${x.number}</small></div>`)}`}</div></section>
    <section class="inset"><h2><${Logo} name="cloudflare" size=${18} />Cloudflare</h2><div>${!s ? html`<div class="line"><span>Nothing linked</span><button type="button" class="link" onClick=${() => setEdit(true)}>Choose from Cloudflare</button></div>` : html`<div class="line"><span><${Logo} name=${s.kind} size=${18} />${s.name}</span><span>${KIND[s.kind]}</span></div>${s.error ? html`<div class="line error-text">${s.error}</div>` : html`${s.state && html`<${LitLine} value=${s.state + (s.at || '')}><span>Last deployment</span><span class="pair"><${Badge} state=${s.state} words=${{ ...STATE, success: ['check', 'Live'] }} /><small>${ago(s.at)}</small></span><//>`}${s.url && html`<div class="line"><${Out} href=${s.url}>${s.url.replace('https://', '')}<//></div>`}`}`}</div></section>
    ${d.path && html`<section class="inset"><h2>Chats in this folder</h2><div>${!chats.data ? html`<${Skeleton} rows=${2} />` : chats.data.chats.length ? chats.data.chats.map((c) => html`<a class="line link-line" key=${c.id} href=${`#/chats/${encodeURIComponent(c.id)}`}><span><${Avatar} ai=${c.provider} size=${24} /><span class="cut">${c.title}</span></span><small>${{ working: 'Working', waiting: 'Your turn', done: 'Done', quiet: ago(c.updatedAt) }[c.status]}</small></a>`) : html`<div class="line">None yet</div>`}</div></section>`}
    <button type="button" class="link danger apart" onClick=${() => setGone(true)}>Remove project</button>
    ${edit && html`<${Edit} project=${d} onClose=${() => setEdit(false)} onSaved=${() => { setEdit(false); p.reload(); }} />`}
    ${gone && html`<${Confirm} title=${`Remove ${d.name}?`} text="It disappears from this app only. The folder, the repository and the site stay as they are." action="Remove project" cancel="Keep project" onClose=${() => setGone(false)} onConfirm=${async () => { await call('project/delete', { id }); go('#/projects'); toast('Project removed.'); }} />`}</div>`;
}

function Edit({ project, onClose, onSaved }) {
  const [v, setV] = useState({ name: project?.name || '', path: project?.path || '', repo: project?.repo || '', cloudflare: project?.cloudflare || null });
  const [pick, setPick] = useState(null), [error, setError] = useState(null), [busy, setBusy] = useState(false);
  const set = (patch) => { setV((o) => ({ ...o, ...patch })); setError(null); setPick(null); };
  const chooseFolder = async () => { if (!desktop) return setPick('folder'); const p = await desktop.pickFolder(); if (p) set({ path: p }); };
  const save = async () => { setBusy(true); try { const r = await call('projects', { id: project?.id, name: v.name.trim(), path: v.path || null, ...(v.repo || project ? { repo: v.repo } : {}), cloudflare: v.cloudflare }); onSaved(r.id); } catch (e) { setError(e.message); setBusy(false); } };
  if (pick === 'folder') return html`<${PickFolder} start=${v.path} onPick=${(path) => set({ path })} onClose=${() => setPick(null)} />`;
  if (pick === 'repo') return html`<${PickRepo} onPick=${(repo) => set({ repo })} onClose=${() => setPick(null)} />`;
  if (pick === 'cloudflare') return html`<${PickSite} onPick=${(i) => set({ cloudflare: { account: i.account, kind: i.kind, name: i.name } })} onClose=${() => setPick(null)} />`;
  const line = (name, value, onPick, onClear, verb) => html`<div class="line tall"><span><b>${name}</b><small class="cut">${value || 'None'}</small></span><span class="pair">${value && html`<button type="button" class="link" onClick=${onClear}>Clear</button>`}<button type="button" class="button" onClick=${onPick}>${value ? 'Change' : verb}</button></span></div>`;
  return html`<${Sheet} title=${project ? 'Edit project' : 'Add project'} onClose=${onClose} footer=${html`<button type="button" class="button" onClick=${onClose}>Cancel</button><button type="button" class="button primary" disabled=${busy} onClick=${save}>${project ? 'Save changes' : 'Add project'}</button>`}>
    <div class="inset flat"><div>${line('Folder', v.path, chooseFolder, () => set({ path: '' }), 'Choose folder')}${line('GitHub repository', v.repo, () => setPick('repo'), () => set({ repo: '' }), 'Choose repository')}${line('Cloudflare', v.cloudflare && `${v.cloudflare.name}, ${KIND[v.cloudflare.kind]}`, () => setPick('cloudflare'), () => set({ cloudflare: null }), 'Choose site')}</div></div>
    <label class="stack"><span>Name (optional)</span><input class="field" value=${v.name} placeholder=${folder(v.path) || v.repo.split('/')[1] || v.cloudflare?.name || 'Taken from the folder'} onInput=${(e) => setV({ ...v, name: e.target.value })} /></label>${error && html`<p class="error-text" role="alert">${error}</p>`}<//>`;
}
function PickFolder({ start, onPick, onClose }) {
  const [at, setAt] = useState(start || '');
  const b = useApi(`browse?path=${encodeURIComponent(at)}`);
  const d = b.data;
  return html`<${Sheet} title="Choose folder" onClose=${onClose} footer=${html`<button type="button" class="button" onClick=${onClose}>Back</button><button type="button" class="button primary" disabled=${!d} onClick=${() => onPick(d.path)}>Choose ${d?.name || ''}</button>`}>
    ${d && html`<p class="path">${d.path}</p>`}${b.error && html`<${Failed} error=${b.error} retry=${() => setAt('')} />`}
    <ul class="rows picker">${d?.parent && html`<li><button type="button" class="row slim" onClick=${() => setAt(d.parent)}><${Icon} name="left" /><span class="row-main"><b>${folder(d.parent) || d.parent}</b></span></button></li>`}${d?.folders.map((f) => html`<li key=${f.path}><button type="button" class="row slim" onClick=${() => setAt(f.path)}><${Icon} name="projects" /><span class="row-main"><b>${f.name}</b></span>${f.git && html`<${Logo} name="git" size=${17} label="Git" />`}<${Icon} name="right" size=${16} /></button></li>`)}</ul>${d && !d.folders.length && html`<p class="quiet center">No folders inside.</p>`}${b.loading && html`<${Skeleton} rows=${4} />`}<//>`;
}
function PickRepo({ onPick, onClose }) {
  const r = useApi('github/repos'), [s, setS] = useState('');
  const rows = (r.data || []).filter((x) => `${x.name} ${x.description || ''}`.toLowerCase().includes(s.toLowerCase()));
  return html`<${Sheet} title="Choose repository" onClose=${onClose}>${r.error ? html`<p>${r.error}</p><p class="gap"><a class="button primary" href="#/settings/github" onClick=${onClose}>Connect GitHub</a></p>` : html`<input class="field" type="search" placeholder="Search" aria-label="Search repositories" autofocus value=${s} onInput=${(e) => setS(e.target.value)} />
    ${r.loading && html`<${Skeleton} rows=${5} />`}<ul class="rows picker">${rows.slice(0, 100).map((x) => html`<li key=${x.name}><button type="button" class="row slim" onClick=${() => onPick(x.name)}><span class="row-main"><span class="row-top"><b>${x.name}</b><time>${ago(x.pushedAt)}</time></span><span class="row-text">${[x.private ? 'Private' : 'Public', x.language, x.description].filter(Boolean).join(', ')}</span></span></button></li>`)}</ul>${r.data && !rows.length && html`<p class="quiet center">No repository matches “${s}”.</p>`}`}<//>`;
}
function PickSite({ onPick, onClose }) {
  const c = useApi('cloudflare', ['cloudflare']), d = c.data;
  return html`<${Sheet} title="Choose from Cloudflare" onClose=${onClose}>${c.loading ? html`<${Skeleton} rows=${4} />` : c.error || !d?.connected ? html`<p>${c.error || d?.error || 'Cloudflare isn’t connected.'}</p><p class="gap"><a class="button primary" href="#/settings/cloudflare" onClick=${onClose}>Connect Cloudflare</a></p>`
    : html`<ul class="rows picker">${d.items.map((i) => html`<li key=${i.kind + i.name}><button type="button" class="row slim" onClick=${() => onPick(i)}><${Logo} name=${i.kind} size=${22} /><span class="row-main"><span class="row-top"><b>${i.name}</b><time>${ago(i.at)}</time></span><span class="row-text">${KIND[i.kind]}</span></span></button></li>`)}</ul>${!d.items.length && html`<p class="quiet center">This account has nothing deployed yet.</p>`}${d.gaps?.length > 0 && html`<p class="quiet">The token can’t list ${d.gaps.join(', ')}.</p>`}`}<//>`;
}
