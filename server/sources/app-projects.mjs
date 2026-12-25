// Projects in the AI apps on this computer: Codex lists its own, Antigravity keeps a small file for each, and Cowork one file for all.
// Only names, folders and instructions are read, and which chats belong to them. Nothing here is ever changed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { noteApp } from '../found.mjs';

const text = (v) => (typeof v === 'string' ? v.trim() : ''), list = (v) => (Array.isArray(v) ? v : []);
const folderOf = (v) => { try { const s = text(v); return s.startsWith('file:') ? fileURLToPath(s) : path.isAbsolute(s) ? s : ''; } catch { return ''; } };
const foldersIn = (all) => [...new Set(all.map(folderOf).filter(Boolean))];
const json = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const names = (dir) => { try { return fs.readdirSync(dir).sort(); } catch { return []; } };

// ---- Codex ----
const PAGE = 100, MOST = 20;
export const CODEX_PROJECTS = { method: 'project/list', params: { limit: PAGE } };
let asked = '', threads = {};
/**
 * first: the first page of Codex's list. ask(calls): asks Codex for more. A version that has no such list yet answers with an error, and then nothing changes.
 * The chats of a project have to be asked for only if they can't be told by its folder.
 */
export async function noteCodexProjects(first, ask) {
  if (!Array.isArray(first?.data)) return;
  const all = [...first.data];
  for (let next = first.nextCursor, n = 0; next && n < MOST; n++) {
    const r = (await ask([{ ...CODEX_PROJECTS, params: { limit: PAGE, cursor: next } }]))[CODEX_PROJECTS.method];
    if (!Array.isArray(r?.data)) return;
    all.push(...r.data); next = r.nextCursor;
  }
  const projects = all.filter((p) => text(p?.id)).map((p) => ({ id: p.id, name: text(p.name), used: p.recencyAt, folders: foldersIn(list(p.roots).map((r) => r?.path)) }));
  const loose = projects.filter((p) => p.folders.length !== 1 && p.used), mark = JSON.stringify(loose);
  if (loose.length && mark !== asked) { threads = await ask(loose.map((p) => ({ as: p.id, method: 'thread/list', params: { projectId: p.id, limit: PAGE, useStateDbOnly: true } }))); asked = mark; }
  noteApp('codex', projects.map((p) => ({ key: `chatgpt:${p.id}`, name: p.name, folders: p.folders, chats: list(threads[p.id]?.data).map((t) => `codex:${t.id}`) })));
}

// ---- Antigravity ----
/** Chats without a project belong to this one of the command line. It's no project of yours. */
const NONE = 'default-cli-project';
/** root: the folder of the command line. The projects are next to it, because the Antigravity app shares them. */
export function noteAntigravityProjects(root) {
  const dir = path.join(root, '..', 'config', 'projects'), found = [];
  for (const n of names(dir)) {
    const d = n.endsWith('.json') && json(path.join(dir, n)), id = text(d?.id) || path.basename(n, '.json');
    if (d && id !== NONE) found.push({ key: `gemini:${id}`, name: text(d.name), folders: foldersIn(list(d.projectResources?.resources).map((r) => r?.folderUri || r?.gitFolder?.folderUri)) });
  }
  noteApp('antigravity', found);
  return new Set(found.map((p) => p.key));
}

// ---- Cowork ----
/** root: the folder with a folder for each account, in there one for each organization, and in there the chats and spaces.json. */
export function noteCoworkProjects(root) {
  const found = [];
  for (const a of names(root)) for (const b of names(path.join(root, a))) for (const s of list(json(path.join(root, a, b, 'spaces.json'))?.spaces)) {
    if (text(s?.id)) found.push({ key: `claude:${s.id}`, name: text(s.name), folders: foldersIn(list(s.folders).map((f) => f?.path ?? f)), ...(text(s.instructions) && { instructions: text(s.instructions) }) });
  }
  noteApp('cowork', found);
}
