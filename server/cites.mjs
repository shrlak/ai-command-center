// What a chat or a group refers to: websites, papers and files. Read from its messages, so it costs nothing. Only a BibTeX entry has to be fetched, from doi.org, and only when you ask.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';
import { q } from './db.mjs';
import { guarded } from './repos.mjs';
import { must, said } from './things.mjs';

const FENCE = /^([ \t]*)(```+|~~~+)[\s\S]*?(?:^[ \t]*\2[`~]*[ \t]*$|(?![\s\S]))/gm; // addresses in code are part of the code
const LINK = /(!?)\[((?:[^[\]\\]|\\.|\[[^[\]]{0,200}\]){0,400})\]\(\s*(?:<([^<>\n]*)>|((?:[^\s<>()]|\([^\s()]*\))*))(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g;
const NOTE = /^[ \t]*\[([^\]\n]{1,200})\]:[ \t]*<?(https?:\/\/[^\s<>]+)>?(?:[ \t]+["'(]([^"'()\n]+)["')])?[ \t]*$/gm;
const BARE = /\bhttps?:\/\/[^\s<>"`\\]+/gi;
const DOI = /(?<![\w.])10\.\d{4,9}\/[^\s"<>`|\\]+/g;
const ARXIV = /\barXiv:\s?(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?/gi;

/** Without what the sentence around it added at its end. A bracket stays if it was opened inside, as in “…/Stress_(mechanics)”. */
export function trimmed(s) {
  for (;;) {
    const last = s.at(-1), open = { ')': '(', ']': '[', '}': '{' }[last];
    if (open ? s.split(last).length > s.split(open).length : last && /[.,;:!?'"’”»*_~|…、。]/.test(last)) s = s.slice(0, -1); else return s;
  }
}
const TRACK = /^(?:utm_\w+|gclid|gbraid|wbraid|fbclid|msclkid|dclid|yclid|igshid|mc_[ce]id|srsltid|_hs(?:enc|mi)|ref_src|ref_url)$/i;
const LOCAL = /^(?:localhost|.*\.(?:localhost|local|internal|lan|home|test|invalid)|0\.0\.0\.0|127\..*|10\..*|192\.168\..*|169\.254\..*|172\.(?:1[6-9]|2\d|3[01])\..*|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\..*|\[.*\]|[^.]*)$/i;
/** A web address without what only tracks you, or null if it's none, or one on this computer or in your own network. */
export function webAddress(raw) {
  let u;
  // Korean writes its particles right behind an address.
  try { u = new URL(trimmed(raw).replace(/^(https?:\/\/[\w.-]+(?::\d+)?)[^\x00-\x7f].*$/i, '$1')); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || LOCAL.test(u.hostname.replace(/\.$/, ''))) return null;
  for (const k of [...u.searchParams.keys()]) if (TRACK.test(k)) u.searchParams.delete(k);
  if (u.hash.startsWith('#:~:')) u.hash = '';
  return u;
}
/** The same page, however it was written. */
const pageOf = (u) => `${u.hostname.replace(/^www\./, '')}${u.port ? `:${u.port}` : ''}${u.pathname.replace(/\/+$/, '')}${u.search}`;

/** Words that name a link but not what's behind it. */
const EMPTY = /^(?:[\W\d_]*|source|sources|link|here|website|site|page|read more|more|doi|pdf|paper|arxiv|url|\[?\d+\]?)$/i;
const titled = (s) => { const t = String(s || '').replace(/[*`]|(?<!\w)_|_(?!\w)/g, '').replace(/\\(.)/g, '$1').replace(/\s+/g, ' ').trim(); return EMPTY.test(t) || /^(?:https?:\/\/|www\.|10\.\d{4,9}\/)/i.test(t) || /^[\w-]+(?:\.[\w-]+)+(?:\/\S*)?$/.test(t) ? null : t.slice(0, 300); };

const arxiv = (id) => `10.48550/arXiv.${id}`;
/** The paper an address leads to, if it says so itself. */
function paperAt(u) {
  const p = (() => { try { return decodeURIComponent(u.pathname); } catch { return u.pathname; } })(), host = u.hostname.replace(/^(?:www|export)\./, '');
  if (host === 'arxiv.org') { const id = /^\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?(?:\.pdf)?\/?$/i.exec(p)?.[1]; return id ? arxiv(id) : null; }
  const d = /(?<![\w.])10\.\d{4,9}\/.+$/.exec(p)?.[0];
  return d ? trimmed(/(?:^|\.)doi\.org$/.test(host) ? d : d.replace(/\/(?:full|pdf|epdf|abstract|html|meta|summary|fulltext)(?:\/.*)?$|\.pdf$/i, '').replace(/\/+$/, '')) : null;
}

const KINDS = 'pdf|docx?|pptx?|xlsx?|csv|tsv|txt|md|rtf|tex|bib|json|ya?ml|toml|xml|html?|css|js|mjs|cjs|jsx|tsx?|py|ipynb|c|cc|cpp|h|hpp|ino|rs|go|java|kt|swift|m|mat|r|jl|rb|php|sh|zsh|sql|v|vhd|sv|asm|s|ld|png|jpe?g|gif|webp|svg|heic|tiff?|mp[34]|mov|wav|m4a|zip|step|stp|stl|3mf|dxf|dwg|sldprt|f3d|gcode|npy|npz|parquet|h5|log|env|ini|cfg|conf|lock|plist|xcodeproj|numbers|pages|key';
const PATH = /^(?:~|\/[^/\s][^/]*)\/.+$/, RELATIVE = new RegExp(`^(?!\\.\\.?$)(?:\\./)?(?:[\\w@+-][\\w@+. -]*/)*[\\w@+.-]+\\.(?:${KINDS})$`, 'i');
const CODE = /`([^`\n]{2,400})`/g, PLAIN = /(?<![\w:/.~`(])(?:~|\/(?:Users|home|private|Volumes|Applications|tmp|var|opt))\/[^\s`"'<>|:*?]+/g, GIVEN = /^- (\/.+?)(?: \(only its text: .+\))?$/gm;
/** The files a message names, each with its whole path. In a folder only what looks like a file counts, because `np.array` is none. Those come as [path]: they're a guess. */
function* filesOf(text, cwd) {
  if (/^Attached files:$/m.test(text)) for (const [, p] of text.slice(text.lastIndexOf('Attached files:')).matchAll(GIVEN)) yield p;
  const whole = (p) => path.normalize(p.replace(/^~(?=\/)/, HOME));
  for (const [, , , a, b] of text.matchAll(LINK)) { let to = a ?? b ?? ''; if (!/^(?:file:\/\/)?\//.test(to) || to.startsWith('//')) continue; try { to = decodeURIComponent(to); } catch { /* as it is */ } yield whole(to.replace(/^file:\/\//, '').replace(/(?::\d+|#L\d+.*)$/, '')); }
  for (const [, c] of text.matchAll(CODE)) { const s = c.trim().replace(/:\d+(?::\d+)?$/, ''); if (PATH.test(s) && path.extname(s) && !/[<>|*?"$;&]/.test(s) && !/\s-/.test(s)) yield whole(s); else if (cwd && RELATIVE.test(s)) yield [path.join(cwd, s)]; }
  for (const [p] of text.replace(CODE, ' ').replace(LINK, ' ').matchAll(PLAIN)) { const s = trimmed(p); if (path.extname(s)) yield whole(s); }
}
/** Whether it's still there. null: macOS would ask you first, so the app doesn't look. */
const isThere = (p) => { if (guarded(path.dirname(p))) return null; try { return fs.statSync(p).isFile(); } catch { return false; } };

export function sourcesOf(id) {
  const t = must(id), links = new Map(), papers = new Map(), files = new Map();
  const paper = (doi, title, message) => { const key = doi.toLowerCase(), was = papers.get(key); if (was) was.title ??= title; else papers.set(key, { doi, title, message }); };
  const add = (raw, title, message) => {
    const u = webAddress(raw), doi = u && paperAt(u);
    if (!u) return;
    if (doi) return paper(doi, title, message);
    const key = pageOf(u), was = links.get(key);
    if (was) { was.count++; was.title ??= title; } else links.set(key, { url: u.href, title, host: u.hostname.replace(/^www\./, ''), count: 1, message });
  };
  for (const m of said(t)) {
    let text = m.text.replace(FENCE, '\n');
    for (const f of filesOf(text, t.cwd)) { const p = String(f), was = files.get(p); if (!was) files.set(p, { path: p, name: path.basename(p), message: m.id, guess: Array.isArray(f) }); else if (!Array.isArray(f)) was.guess = false; }
    text = text.replace(LINK, (all, picture, label, a, b) => { if (!picture) add(a ?? b, titled(label), m.id); return ' '; });
    text = text.replace(NOTE, (all, label, url, title) => { add(url, titled(title) || titled(label), m.id); return ' '; });
    text = text.replace(BARE, (url) => { add(url, null, m.id); return ' '; });
    for (const [d] of text.matchAll(DOI)) paper(trimmed(d), null, m.id);
    for (const [, a] of text.matchAll(ARXIV)) paper(arxiv(a), null, m.id);
  }
  const list = [...files.values()].slice(0, 500).map(({ guess, ...f }) => ({ ...f, there: isThere(f.path), guess })).filter((f) => f.there !== false || !f.guess).map(({ guess, ...f }) => f);
  return { links: [...links.values()], papers: [...papers.values()].map((p) => ({ ...p, title: p.title || titleIn(kept(p.doi)), url: `https://doi.org/${inUrl(p.doi)}` })), files: list };
}

// ---- BibTeX ----
const MOST = 50, AT_ONCE = 4, WAIT = Number(process.env.ACC_DOI_WAIT) || 10_000;
const inUrl = (doi) => doi.split('/').map(encodeURIComponent).join('/');
const kept = (doi) => q('SELECT bib FROM bibs WHERE doi = ?').get(doi.toLowerCase())?.bib || null;
const titleIn = (bib) => { const s = bib && /\btitle\s*=\s*(?:\{((?:[^{}]|\{[^{}]*\})*)\}|"([^"]*)")/i.exec(bib); return (s && (s[1] ?? s[2]).replace(/<[^>]+>|[{}]/g, '').replace(/\s+/g, ' ').trim()) || null; };
async function fetchBib(doi) {
  let r, text;
  try {
    r = await fetch(`${process.env.ACC_DOI_API || 'https://doi.org'}/${inUrl(doi)}`, { headers: { accept: 'application/x-bibtex' }, signal: AbortSignal.timeout(WAIT) });
    text = (await r.text()).trim();
  } catch (e) { throw new Error(e.name === 'TimeoutError' ? 'doi.org took too long to answer. Try again later.' : 'doi.org can’t be reached right now. Check your internet connection, then try again.'); }
  if (r.status === 404) throw new Error('doi.org doesn’t know this one.');
  if (!r.ok) throw new Error('doi.org couldn’t answer. Try again later.');
  if (!/^@\w+\s*\{/.test(text) || text.length > 100_000) throw new Error('doi.org has no BibTeX entry for this one.');
  q('INSERT OR REPLACE INTO bibs (doi, bib, at) VALUES (?, ?, ?)').run(doi.toLowerCase(), text, Date.now());
  return text;
}
/** The entries in the order you gave. What was fetched once is kept. Only the numbers of the papers go to doi.org. */
export async function bibFor(dois) {
  const list = [...new Map((Array.isArray(dois) ? dois : []).map((d) => String(d).trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '')).map((d) => [d.toLowerCase(), d])).values()];
  if (!list.length) throw new Error('Pick at least one paper.');
  if (list.length > MOST) throw new Error(`Pick up to ${MOST} papers at a time.`);
  const out = new Map(), failed = [], todo = [...list];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let doi; (doi = todo.shift());) {
      try { if (!/^10\.\d{4,9}\/\S+$/.test(doi)) throw new Error('That isn’t a DOI.'); out.set(doi, kept(doi) || await fetchBib(doi)); } catch (e) { failed.push({ doi, error: e.message }); }
    }
  }));
  // Two papers by the same author from the same year get the same name there. BibTeX wants each once.
  const names = new Set(), entries = list.filter((d) => out.has(d)).map((d) => out.get(d).replace(/^(@\w+\s*\{\s*)([^,\s]*)/, (all, head, name) => { let n = name; for (let i = 0; names.has(n); i++) n = `${name}${String.fromCharCode(97 + i)}`; names.add(n); return `${head}${n}`; }));
  return { bib: entries.length ? `${entries.join('\n\n')}\n` : '', failed: failed.sort((a, b) => list.indexOf(a.doi) - list.indexOf(b.doi)) };
}
