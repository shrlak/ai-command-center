// Files and pictures on a message: how you add them, and how they look in a chat.
import { useEffect, useRef, useState } from '/lib/preact.js';
import { call } from './data.js';
import { Icon, Sheet, attempt, html } from './ui.js';

const HEAD = '\n\nAttached files:\n', MOST = 100 * 2 ** 20;
const PICTURE = /\.(png|jpe?g|gif|webp)$/i;
const nameOf = (p) => p.split(/[\\/]/).pop();
/** A message ends with the paths of its files, because that's what the AIs read. On the page they're pictures and names. */
export function apart(text) {
  const s = String(text || ''), i = s.lastIndexOf(HEAD);
  if (i < 0) return { text: s, files: [] };
  const files = s.slice(i + HEAD.length).trim().split('\n').map((r) => /^- (.+?[\\/]attachments[\\/][0-9a-f]{8}[\\/].+?)(?: \(only its text: .+\))?$/.exec(r)?.[1]);
  return files.every(Boolean) ? { text: s.slice(0, i), files } : { text: s, files: [] };
}
const src = (p) => `/api/attachment?path=${encodeURIComponent(p)}`;

function Picture({ path }) {
  const [gone, setGone] = useState(false);
  if (gone) return html`<${Name} name=${nameOf(path)} />`;
  return html`<button type="button" class="shot pressable" aria-label=${`Open ${nameOf(path)}`} onClick=${() => look?.(path)}><img src=${src(path)} alt="" loading="lazy" onError=${() => setGone(true)} /></button>`;
}
let look = null;
/** The picture you opened. It's drawn once for the whole app, so it stays open when the chat behind it changes. */
export function Viewer() {
  const [path, set] = useState(null), close = () => set(null);
  useEffect(() => { look = set; addEventListener('hashchange', close); return () => { look = null; removeEventListener('hashchange', close); }; }, []);
  return path && html`<${Sheet} wide title=${nameOf(path)} onClose=${close}><img class="shot-large" src=${src(path)} alt=${nameOf(path)} /><//>`;
}
const Name = ({ name, children }) => html`<span class="file" title=${name}><${Icon} name="file" size=${18} /><span class="cut">${name}</span>${children}</span>`;
/** Under your message. */
export const Attached = ({ files }) => files.length > 0 && html`<span class="attached">${files.map((p) => (PICTURE.test(p) ? html`<${Picture} key=${p} path=${p} />` : html`<${Name} key=${p} name=${nameOf(p)} />`))}</span>`;

let count = 0;
/** What stands in the message box before you send it. kept: under which name a draft survives. */
export function useFiles(kept) {
  const [files, set] = useState(() => { try { return (JSON.parse((kept && localStorage[kept]) || '[]')).map((f) => ({ ...f, key: ++count })); } catch { return []; } });
  const now = useRef(files); now.current = files;
  // Kept at once, not after the next drawing: you may already be on another page then.
  const keep = (list) => { if (!kept) return; const done = list.filter((f) => f.path).map(({ name, path, image }) => ({ name, path, image })); if (done.length) localStorage[kept] = JSON.stringify(done); else delete localStorage[kept]; };
  const put = (list) => { now.current = list; keep(list); set(list); };
  const patch = (key, p) => put(now.current.map((f) => (f.key === key ? { ...f, ...p } : f)));
  return {
    files, busy: files.some((f) => !f.path && !f.error),
    add: (list) => {
      for (const file of [...list].slice(0, 20 - now.current.length)) {
        const key = ++count, name = file.name || 'Picture.png';
        put([...now.current, { key, name, ...(file.size > MOST && { error: 'Larger than 100 MB' }) }]);
        if (file.size > MOST) continue;
        // A folder that was dropped can't be read as a file.
        call('attach', undefined, { raw: file, headers: { 'x-file-name': encodeURIComponent(name) } }).then((r) => patch(key, r), (e) => patch(key, { error: e.message }));
      }
    },
    remove: (f) => { put(now.current.filter((x) => x.key !== f.key)); if (f.path) attempt(() => call('attach/drop', { path: f.path })); },
    /** Takes them out of the box, for a message on its way. back(list): it wasn't sent. */
    take: () => { const list = now.current.filter((f) => f.path); put([]); return list; },
    back: (list) => put([...list, ...now.current]),
  };
}
export const Tray = ({ files, onRemove }) => files.length > 0 && html`<ul class="tray" aria-label="Attached files">${files.map((f) => html`<li key=${f.key} data-error=${!!f.error}>
    ${f.path && f.image ? html`<img src=${src(f.path)} alt="" />` : html`<${Icon} name=${f.error ? 'warn' : 'file'} size=${20} />`}<span class="tray-text"><b class="cut">${f.name}</b>${(f.error || !f.path) && html`<small role=${f.error ? 'alert' : 'status'}>${f.error || 'Adding'}</small>`}</span>
    <button type="button" class="token-x" aria-label=${`Remove ${f.name}`} onClick=${() => onRemove(f)}><${Icon} name="close" size=${13} stroke-width="2.4" /></button></li>`)}</ul>`;

const has = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
/** Files can be dropped anywhere on the chat, not only on the small box. on: null while nothing can be added. */
export function useDrop(area, on) {
  const [over, setOver] = useState(false), add = useRef(on); add.current = on;
  useEffect(() => {
    const at = area.current?.closest('.thread, .home, .ask-window');
    if (!at) return undefined;
    let depth = 0;
    const events = {
      dragenter: (e) => { if (has(e) && add.current) { depth++; setOver(true); } },
      dragleave: (e) => { if (has(e) && add.current && --depth <= 0) { depth = 0; setOver(false); } },
      dragover: (e) => { if (!has(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = add.current ? 'copy' : 'none'; },
      drop: (e) => { if (!has(e)) return; e.preventDefault(); depth = 0; setOver(false); add.current?.(e.dataTransfer.files); },
    };
    for (const [k, fn] of Object.entries(events)) at.addEventListener(k, fn);
    return () => { for (const [k, fn] of Object.entries(events)) at.removeEventListener(k, fn); };
  }, []);
  return over;
}
