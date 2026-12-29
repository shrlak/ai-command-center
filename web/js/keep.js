// Keeps an answer: in the clipboard, as a file, or as an issue on GitHub.
import { useState } from '/lib/preact.js';
import { call, desktop, useApi } from './data.js';
import { Icon, Logo, Sheet, copy, html, toast } from './ui.js';

/** The first heading of the answer says best what it's about. */
export const titleOf = (text, fallback) => (/^#{1,3}\s+(.+)$/m.exec(text)?.[1] || fallback || 'Answer').replace(/[*_`#]/g, '').trim().slice(0, 100);
const fileName = (title) => `${title.replace(/[/\\:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Answer'}.md`;

async function saveFile(title, text) {
  const name = fileName(title);
  if (desktop) { const saved = await desktop.saveFile(name, text); if (saved) toast(`Saved as “${saved}”.`); return; }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type: 'text/markdown' })), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  toast(`“${name}” is in your downloads.`);
}

function NewIssue({ title: given, text, repo: first, onClose }) {
  const repos = useApi('github/repos'), list = repos.data || [];
  const [repo, setRepo] = useState(first || localStorage.issueRepo || ''), [title, setTitle] = useState(given), [body, setBody] = useState(text), [busy, setBusy] = useState(false), [error, setError] = useState(null);
  const picked = list.some((r) => r.name === repo) ? repo : '';
  const send = async (e) => {
    e.preventDefault();
    if (!picked) return setError('Pick a repository.');
    if (!title.trim()) return setError('Give the issue a title.');
    setBusy(true); setError(null);
    try { const i = await call('github/issue', { repo: picked, title, body }); localStorage.issueRepo = picked; onClose(); toast(`Issue ${i.number} is in ${picked}.`, { label: 'Open', run: () => { window.open(i.url, '_blank', 'noopener'); } }); } catch (x) { setError(x.message); setBusy(false); }
  };
  return html`<${Sheet} wide title="Create a GitHub issue" onClose=${onClose} footer=${html`<button type="button" class="button" onClick=${onClose}>Cancel</button><button type="submit" form="new-issue" class="button primary" disabled=${busy}>${busy ? 'Creating' : 'Create issue'}</button>`}>
    <form id="new-issue" onSubmit=${send}><label class="stack"><span>Repository</span><select class="field" value=${picked} onChange=${(e) => { setRepo(e.target.value); setError(null); }}><option value="">${repos.loading ? 'Loading' : 'Choose a repository'}</option>${list.map((r) => html`<option key=${r.name} value=${r.name}>${r.name}</option>`)}</select></label>
      <label class="stack"><span>Title</span><input class="field" value=${title} maxlength="250" onInput=${(e) => setTitle(e.target.value)} /></label>
      <label class="stack"><span>Text</span><textarea class="field" rows="9" value=${body} onInput=${(e) => setBody(e.target.value)} /></label></form>
    ${(error || repos.error) && html`<p class="error-text" role="alert">${error || repos.error}</p>`}
    <p class="quiet">Everyone who can see the repository can read the issue.</p><//>`;
}

/** small: only the icons, where three answers stand next to each other. */
export function Keep({ text, title, repo, small, children }) {
  const [issue, setIssue] = useState(false), name = titleOf(text, title);
  const button = (label, icon, run) => html`<button type="button" class=${small ? 'icon-button' : 'button'} aria-label=${small ? label : null} title=${small ? label : null} onClick=${run}>${icon}${!small && label}</button>`;
  return html`<div class=${small ? 'keep' : 'msg-actions'}>${button('Copy', html`<${Icon} name="copy" size=${17} />`, async () => { await copy(text); toast('Answer copied.'); })}${button('Save as file', html`<${Icon} name="save" size=${17} />`, () => saveFile(name, text).catch((e) => toast(e.message)))}${button('Create issue', html`<${Logo} name="github" size=${16} />`, () => setIssue(true))}${children}</div>
    ${issue && html`<${NewIssue} title=${name} text=${text} repo=${repo} onClose=${() => setIssue(false)} />`}`;
}
