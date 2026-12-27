import { useEffect, useRef, useState } from '/lib/preact.js';
import { NAME, ago, call, desktop, facts, folder, go, plural, since, useApi } from './data.js';
import { Avatar, Confirm, Empty, Failed, Icon, LitLine, Live, Logo, ProjectIcon, Sheet, Skeleton, attempt, html, toast, useLit } from './ui.js';

const KIND = { worker: 'Worker', pages: 'Pages', d1: 'D1 database', r2: 'R2 bucket' };
const STATE = { success: ['check', 'Passed'], failure: ['warn', 'Failed'], cancelled: ['close', 'Cancelled'], timed_out: ['warn', 'Timed out'], in_progress: ['refresh', 'Running'], queued: ['refresh', 'Waiting to run'], active: ['refresh', 'Deploying'], canceled: ['close', 'Cancelled'], idle: ['refresh', 'Waiting'] };
const Out = ({ href, children }) => html`<a class="out" href=${href} target="_blank" rel="noopener noreferrer">${children}<${Icon} name="out" size=${15} /></a>`;
const Badge = ({ state, words = STATE }) => { const [icon, text] = words[state] || ['info', String(state || 'Unknown').replace(/_/g, ' ')]; return html`<span class="state" data-state=${state}><${Icon} name=${icon} size=${15} stroke-width="2.2" />${text}</span>`; };

const GROUP = { repo: 'Repositories', folder: 'Folders', claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini', grok: 'Grok', site: 'Cloudflare' };
const FEW = 8;
const opened = new Set(); // groups that show all their projects, until this window closes

export function Projects({ state, id, query }) {
  const [adding, setAdding] = useState(!!query.add);
  const projects = state?.projects, groups = Object.keys(GROUP).map((kind) => [kind, projects?.filter((p) => p.kind === kind) || []]);
  return html`<div class="split" data-detail=${!!id}><aside class="list" aria-label="Projects"><div class="list-head"><h1>Projects</h1><button type="button" class="icon-button compose" aria-label="Add project" title="Add project" onClick=${() => setAdding(true)}><${Icon} name="plus" size=${22} /></button></div>
      ${!projects ? html`<${Skeleton} rows=${3} />` : html`<div class="rows-scroll">${!projects.length && html`<div class="quiet pad"><p>Every folder and repository that an AI works in shows up here by itself, and so do your projects in Codex, Antigravity and Cowork.</p><p>Projects at claude.ai, chatgpt.com and grok.com come in with an export.</p><a class="link" href="#/settings/sync">Bring them in</a></div>`}
        ${groups.map(([kind, list]) => (list.length ? html`<${Group} key=${kind} kind=${kind} list=${list} id=${id} />` : kind === 'gemini' && state.fromGemini && html`<section key=${kind}><h2 class="rows-title place"><span>Gemini</span></h2><p class="quiet pad">Google’s export doesn’t include notebooks.</p></section>`))}</div>`}</aside>
    <section class="detail">${id ? html`<${Project} key=${id} id=${id} />` : html`<${Empty} icon="projects" title=${projects?.length ? 'Pick a project' : 'Add your first project'} text="See its chats, changes, pull requests and deployments, and let your AIs work in its folder."><button type="button" class="button primary" onClick=${() => setAdding(true)}>Add project</button><//>`}</section>
    ${adding && html`<${Edit} removed=${state?.removed} onClose=${() => { setAdding(false); if (query.add) go('#/projects'); }} onSaved=${(pid) => { setAdding(false); go(`#/projects/${pid}`); }} />`}</div>`;
}

/** One kind of project: the ones used last and those you added, and all of them on request. */
function Group({ kind, list, id }) {
  const [, redraw] = useState(0), all = opened.has(kind), top = useRef(), few = list.filter((p, i) => i < FEW || !p.auto || p.id === id), rest = list.length > few.length + 1, shown = all || !rest ? list : few;
  const turn = () => { if (all) { opened.delete(kind); requestAnimationFrame(() => top.current?.scrollIntoView({ block: 'nearest' })); } else opened.add(kind); redraw((n) => n + 1); };
  return html`<section ref=${top}><h2 class="rows-title place"><span>${GROUP[kind]}</span><span class="num">${list.length}<span class="sr"> ${list.length === 1 ? 'project' : 'projects'}</span></span></h2>
    <ul class="rows">${shown.map((p) => html`<${Row} key=${p.id} p=${p} on=${p.id === id} />`)}</ul>
    ${rest && html`<button type="button" class="link all" onClick=${turn}>${all ? 'Show fewer' : `Show all ${list.length}`}<span class="sr"> in ${GROUP[kind]}</span></button>`}</section>`;
}

function Row({ p, on }) {
  const ref = useRef(), words = facts(p), run = p.now?.run, site = p.now?.site?.state;
  useLit(ref, words);
  const mark = [run, site].includes('failure') ? 'failure' : [run, site].some((s) => ['in_progress', 'queued', 'active'].includes(s)) ? 'active' : null;
  return html`<li><a class="row" ref=${ref} href=${`#/projects/${p.id}`} aria-current=${on ? 'true' : null}><${ProjectIcon} p=${p} big /><span class="row-main"><span class="row-top"><b>${!NAME[p.kind] && p.owner && html`<span class="owner">${p.owner}/</span>`}${p.name}</b><time>${ago(p.at)}</time></span><span class="row-low"><span class="row-text">${words}</span>${mark && html`<span class="state" data-state=${mark}>${mark === 'failure' ? html`<${Icon} name="warn" size=${18} />` : html`<i class="pulse" />`}</span>`}</span></span></a></li>`;
}

const HOME = { claude: 'claude.ai', chatgpt: 'chatgpt.com', gemini: 'Gemini', grok: 'grok.com' };
/** Servers whose pages have the same address as the repository. Others may not have one. */
const PUBLIC = /^(gitlab\.com|bitbucket\.org|codeberg\.org)\//;

function Project({ id }) {
  // Changes arrive by themselves. Asking again now and then tells the server that this project is on the screen, so it looks more often.
  const p = useApi(`project?id=${id}`, [(e) => e.type === 'project' && e.id === id, 'settings'], { every: 20_000 });
  const [busy, setBusy] = useState(false);
  const reload = async () => { setBusy(true); await attempt(() => call('project/reload', { id })); await p.reload(); setBusy(false); };
  const [edit, setEdit] = useState(false), [gone, setGone] = useState(false), [naming, setNaming] = useState(false);
  // It can become part of another one, once its folder turns out to belong to a repository that's here already.
  useEffect(() => { if (p.data?.id && p.data.id !== id) location.replace(`#/projects/${p.data.id}`); }, [p.data?.id]);
  if (p.error && !p.data) return html`<${Empty} icon="warn" title="This project can’t be shown" text=${p.error}><button type="button" class="button" onClick=${p.reload}>Try again</button><//>`;
  const d = p.data;
  if (!d) return html`<div class="project"><${Skeleton} rows=${4} /></div>`;
  const g = d.git, h = d.github, s = d.site, linked = d.path || d.repo || d.cloudflare, hub = d.repo?.split('/').length === 2;
  return html`<div class="project"><header class="project-head"><a class="icon-button back" href="#/projects" aria-label="All projects"><${Icon} name="left" /></a><h1>${d.name}${d.unnamed ? html`<small><span>${NAME[d.web]}’s export doesn’t say what it’s called. <button type="button" class="link" onClick=${() => setNaming(true)}>Name it</button></span></small>` : linked ? html`<small class="live-line"><${Live} />${d.checkedAt ? `Checked ${since(d.checkedAt)}` : ''}</small>` : (d.web || d.app) && html`<small>${d.app ? `Project in ${d.app}` : `Project at ${HOME[d.web]}`}</small>`}</h1>${linked && html`<button type="button" class="icon-button" aria-label="Check again now" title="Check again now" aria-busy=${busy} disabled=${busy} onClick=${reload}><${Icon} name="refresh" /></button>`}<button type="button" class="button" onClick=${() => setEdit(true)}>Edit</button>
      ${d.url && html`<a class=${`button${d.path ? '' : ' primary'}`} href=${d.url} target="_blank" rel="noopener noreferrer"><${Icon} name="out" size=${17} />Open in ${NAME[d.web]}</a>`}${d.path && !g?.missing && html`<a class="button primary" href=${`#/groups/new?project=${id}`}>Start group chat</a>`}</header>
    <${ItsChats} id=${id} none=${linked || !['claude', 'grok'].includes(d.web) ? 'None yet' : `${d.web === 'claude' ? 'Claude’s export doesn’t say which chats belong to a project.' : 'Grok’s export names no chat of this project.'} You can choose the project yourself, at the end of a chat.`} />
    ${d.text && html`<${About} t=${d.text} from=${d.app || `your last ${NAME[d.web]} export`} />`}
    ${linked && html`<section class="inset"><h2>Folder</h2><div>${!d.path ? html`<div class="line"><span>No folder chosen</span><button type="button" class="link" onClick=${() => setEdit(true)}>Choose folder</button></div>` : html`<div class="line"><span class="path">${d.path}</span></div>
        ${!g ? html`<div class="line"><small>Checking</small></div>` : g.missing ? html`<div class="line error-text">This folder can’t be found. It may have been moved.</div>` : g.error ? html`<div class="line error-text">${g.error}</div>` : g.git ? html`<${LitLine} value=${`${g.branch}${g.changed}${g.ahead}${g.behind}`}><span><${Logo} name="git" size=${17} label="Git" />${g.branch}</span><span>${[g.changed ? `${plural(g.changed, 'file')} changed` : 'No changes', g.ahead && `${plural(g.ahead, 'commit')} to push`, g.behind && `${plural(g.behind, 'commit')} to pull`].filter(Boolean).join(', ')}</span><//>${g.commits.slice(0, 3).map((c) => html`<div class="line" key=${c.hash}><span class="cut">${c.title}</span><small>${ago(c.at)}</small></div>`)}` : html`<div class="line">Not a Git folder</div>`}`}</div></section>
    ${d.repo && !hub ? html`<section class="inset"><h2>Repository</h2><div><div class="line">${PUBLIC.test(d.repo) ? html`<${Out} href=${`https://${d.repo}`}>${d.repo}<//>` : html`<span>${d.repo}</span>`}</div></div></section>` : html`<section class="inset"><h2><${Logo} name="github" size=${18} />GitHub</h2><div>${!d.repo ? html`<div class="line"><span>No repository linked</span><button type="button" class="link" onClick=${() => setEdit(true)}>Choose repository</button></div>` : !h ? html`<div class="line"><span>${d.repo}</span><small>Checking</small></div>` : h.error ? html`<div class="line"><span>${d.repo}</span></div><div class="line error-text"><span>${h.error}</span><a href="#/settings/github">Open GitHub settings</a></div>` : html`<div class="line"><${Out} href=${h.url}>${d.repo}<//></div>${h.late && html`<div class="line"><small>${h.late} This is the last answer.</small></div>`}${h.run && html`<${LitLine} value=${h.run.state + (h.run.at || '')}><span>Last build</span><${Badge} state=${h.run.state} /><//>`}
        <${LitLine} value=${h.pulls?.length}><span>Pull requests</span><span>${h.pulls ? h.pulls.length || 'None open' : 'Not allowed by the token'}</span><//>${h.pulls?.slice(0, 5).map((x) => html`<div class="line sub" key=${x.number}><${Out} href=${x.url}>${x.title}<//><small>#${x.number}${x.draft ? ', draft' : ''}</small></div>`)}
        <${LitLine} value=${h.issues?.length}><span>Issues</span><span>${h.issues ? h.issues.length || 'None open' : 'Not allowed by the token'}</span><//>${h.issues?.slice(0, 5).map((x) => html`<div class="line sub" key=${x.number}><${Out} href=${x.url}>${x.title}<//><small>#${x.number}</small></div>`)}`}</div></section>`}
    <section class="inset"><h2><${Logo} name="cloudflare" size=${18} />Cloudflare</h2><div>${!s ? html`<div class="line"><span>Nothing linked</span><button type="button" class="link" onClick=${() => setEdit(true)}>Choose from Cloudflare</button></div>` : html`<div class="line"><span><${Logo} name=${s.kind} size=${18} />${s.name}</span><span>${KIND[s.kind]}</span></div>${s.error ? html`<div class="line error-text">${s.error}</div>` : html`${s.state && html`<${LitLine} value=${s.state + (s.at || '')}><span>Last deployment</span><span class="pair"><${Badge} state=${s.state} words=${{ ...STATE, success: ['check', 'Live'] }} /><small>${ago(s.at)}</small></span><//>`}${s.url && html`<div class="line"><${Out} href=${s.url}>${s.url.replace('https://', '')}<//></div>`}`}`}</div></section>`}
    <button type="button" class="link danger apart" onClick=${() => setGone(true)}>Remove project</button>
    ${edit && html`<${Edit} project=${d} onClose=${() => setEdit(false)} onSaved=${() => { setEdit(false); p.reload(); }} />`}
    ${naming && html`<${GiveName} id=${id} onClose=${() => setNaming(false)} onSaved=${() => { setNaming(false); p.reload(); }} />`}
    ${gone && html`<${Confirm} title=${`Remove ${d.name}?`} text=${`It disappears from this app only. Its chats stay, and so ${linked ? 'do the folder, the repository and the site' : d.app ? `does the project in ${d.app}` : `does the project at ${HOME[d.web] || 'its website'}`}.`} action="Remove project" cancel="Keep project" onClose=${() => setGone(false)} onConfirm=${async () => { const { back } = await call('project/delete', { id }); go('#/projects'); toast(back ? 'Project removed. You can bring it back under “Add project”.' : 'Project removed.'); }} />`}</div>`;
}

/** The chats of a project, with every AI: the newest few, and all of them on request. */
function ItsChats({ id, none }) {
  const [all, setAll] = useState(false), chats = useApi(`chats?project=${id}&limit=${all ? 200 : FEW + 1}`, ['chats']), last = useRef(null);
  if (chats.data) last.current = chats.data;
  const d = last.current, total = d?.counts.all, list = d && (all || total <= FEW + 1 ? d.chats : d.chats.slice(0, FEW));
  return html`<section class="inset"><h2>Chats${total > 0 && html`<span class="many">${total}</span>`}</h2><div>${!d ? html`<${Skeleton} rows=${2} />` : !total ? html`<div class="line quiet">${none}</div>` : list.map((c) => html`<a class="line link-line" key=${c.id} href=${`#/chats/${encodeURIComponent(c.id)}`}><span><${Avatar} ai=${c.provider} size=${24} /><span class="cut">${c.title}</span></span><small>${{ working: 'Working', waiting: 'Your turn', done: 'Done', quiet: ago(c.updatedAt) }[c.status]}</small></a>`)}
    ${d && total > FEW + 1 && html`<div class="line"><button type="button" class="link" onClick=${() => setAll(!all)}>${all ? 'Show fewer' : `Show all ${total}`}</button>${all && total > list.length && html`<small>The newest ${list.length} of ${total}. Search on the Chats page to find older ones.</small>`}</div>`}</div></section>`;
}

/** What an export says about a project at claude.ai. */
function About({ t, from }) {
  const [all, setAll] = useState(false);
  return html`<section class="inset"><h2>About</h2><div>${t.about && html`<div class="line"><${Long} text=${t.about} /></div>`}${t.instructions && html`<div class="line said"><b>Instructions</b><${Long} text=${t.instructions} /></div>`}
      ${t.files.length > 0 && html`<div class="line"><span>Files</span><span>${t.files.length}</span></div>${(all ? t.files : t.files.slice(0, 5)).map((f, i) => html`<div class="line sub" key=${i}><span class="cut">${f}</span></div>`)}${t.files.length > 5 && html`<div class="line sub"><button type="button" class="link" onClick=${() => setAll(!all)}>${all ? 'Show fewer' : `Show all ${t.files.length}`}<span class="sr"> files</span></button></div>`}`}</div>
    <p>From ${from}.</p></section>`;
}
/** Text that may be long: its first lines, and the rest on request. */
function Long({ text }) {
  const [all, setAll] = useState(false), long = text.length > 360 || text.split('\n').length > 6;
  return html`<div class="long"><p data-cut=${long && !all}>${text}</p>${long && html`<button type="button" class="link" onClick=${() => setAll(!all)}>${all ? 'Show less' : 'Show all'}<span class="sr"> of this text</span></button>`}</div>`;
}

function GiveName({ id, onClose, onSaved }) {
  const [name, setName] = useState(''), [error, setError] = useState(null);
  const save = async (e) => { e.preventDefault(); if (!name.trim()) return setError('Type a name first.'); try { await call('projects', { id, name: name.trim() }); onSaved(); } catch (x) { setError(x.message); } };
  return html`<${Sheet} title="Name this project" onClose=${onClose} footer=${html`<button type="button" class="button" onClick=${onClose}>Cancel</button><button class="button primary" form="give-name">Save name</button>`}>
    <form id="give-name" onSubmit=${save}><label class="stack"><span>Name</span><input class="field" autofocus maxlength="80" value=${name} aria-invalid=${!!error} aria-describedby=${error ? 'name-error' : null} onInput=${(e) => { setName(e.target.value); setError(null); }} /></label>${error && html`<p class="error-text" id="name-error" role="alert">${error}</p>`}</form><//>`;
}

function Edit({ project, removed = [], onClose, onSaved }) {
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
    <label class="stack"><span>Name (optional)</span><input class="field" value=${v.name} placeholder=${folder(v.path) || v.repo.split('/')[1] || v.cloudflare?.name || 'Taken from the folder'} onInput=${(e) => setV({ ...v, name: e.target.value })} /></label>${error && html`<p class="error-text" role="alert">${error}</p>`}
    ${removed.length > 0 && html`<section class="inset flat gap"><h2>Removed before</h2><div>${removed.map((r) => html`<div class="line" key=${r.id}><span class="cut">${r.name}</span><button type="button" class="link" onClick=${() => attempt(async () => { await call('project/restore', { id: r.id }); onSaved(r.id); }, 'Project is back.')}>Bring back<span class="sr"> ${r.name}</span></button></div>`)}</div></section>`}<//>`;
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
