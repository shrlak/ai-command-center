// The Claude app on this computer. It keeps Cowork chats in its own folder, and a small file about each Claude Code chat: its name and whether you archived it.
// Only the few fields named in `about` are read. Nothing here is ever changed.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from '../config.mjs';
import { kvGet, kvSet, q, tx } from '../db.mjs';
import { readAgain } from '../store.mjs';
import { noteCoworkProjects } from './app-projects.mjs';
import { readSession, saveSession } from './claude-code.mjs';
import { breathe, walk } from './jsonl.mjs';

const appFolder = () => process.env.ACC_CLAUDE_APP_DIR || (process.platform === 'darwin' ? path.join(HOME, 'Library', 'Application Support', 'Claude') : process.platform === 'win32' ? path.join(process.env.APPDATA || HOME, 'Claude') : path.join(HOME, '.config', 'Claude'));
export const coworkRoot = () => path.join(appFolder(), 'local-agent-mode-sessions');
export const claudeInfoRoot = () => path.join(appFolder(), 'claude-code-sessions');

const saved = (file) => { const r = q('SELECT size, mtime, state FROM files WHERE path = ?').get(file); return r && { ...r, state: JSON.parse(r.state || '{}') }; };
const remember = (file, stat, state) => q('INSERT INTO files (path, offset, size, mtime, state) VALUES (?, 0, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, state = excluded.state').run(file, stat.size, Math.floor(stat.mtimeMs), JSON.stringify(state));
const same = (old, stat) => old && old.size === stat.size && old.mtime === Math.floor(stat.mtimeMs);

function about(file) {
  let d;
  try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } // being written right now
  const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  return { session: text(d.cliSessionId), title: text(d.title), chosen: d.titleSource !== 'auto', archived: !!d.isArchived, folder: text(d.userSelectedFolders?.[0]), space: text(d.spaceId), createdAt: Number(d.createdAt) || null };
}
/** A chat you archive or delete in Claude counts as done here. It stays findable, and it comes back by itself when something new happens in it. */
function mark(id, archived, before) {
  if (archived && !before) q('UPDATE chats SET done_at = ? WHERE id = ?').run(Date.now(), id);
  if (!archived && before) q('UPDATE chats SET done_at = NULL WHERE id = ?').run(id);
}

// ---- Claude Code: names and the archive ----
/** Returns how many chats changed. */
export async function syncClaudeInfo() {
  let changed = 0;
  for (const [file, stat] of walk(claudeInfoRoot(), 2, (n) => /^(local|deleted)_/.test(n))) {
    const old = saved(file), gone = path.basename(file).startsWith('deleted_');
    if (same(old, stat)) continue;
    await breathe();
    if (gone) {
      // What's left of a deleted chat is a mark with the same name. Its old file said which chat it was.
      const last = saved(path.join(path.dirname(file), `${path.basename(file).replace(/^deleted_/, 'local_').replace(/\.json$/, '')}.json`))?.state;
      if (last?.session) { mark(`claude-code:${last.session}`, true, last.archived); changed++; }
      remember(file, stat, {});
      continue;
    }
    const now = about(file);
    if (!now) continue;
    const id = `claude-code:${now.session}`, chat = now.session && q('SELECT title FROM chats WHERE id = ?').get(id);
    // Its session may not be read yet, so this file gets another look later. A chat that runs elsewhere never has one.
    if (!chat) continue;
    tx(() => {
      if (now.title && now.title !== chat.title && (now.chosen || !chat.title || chat.title === old?.state.title)) { q('UPDATE chats SET title = ? WHERE id = ?').run(now.title, id); changed++; }
      if (now.archived !== !!old?.state.archived) { mark(id, now.archived, old?.state.archived); changed++; }
      remember(file, stat, now);
    });
  }
  return changed;
}

// ---- Cowork ----
// …/local_<chat>.json says what the chat is called. …/local_<chat>/.claude/projects/<folder>/<session>.jsonl holds what was said, in one or several parts.
const CHAT = /^(.*\/local_[^/]+?)(?:\.json|\/.*)?$/;
export const coworkFile = (n) => /^[^/]+\/[^/]+\/local_[^/]+(\.json|\/\.claude\/projects\/[^/]+\/[^/]+\.jsonl)$/.test(n);
function chatsIn(root) {
  const out = new Set();
  const dirs = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
  for (const a of dirs(root)) if (a.isDirectory()) for (const b of dirs(`${root}/${a.name}`)) if (b.isDirectory()) for (const c of dirs(`${root}/${a.name}/${b.name}`)) if (c.name.startsWith('local_')) out.add(`${root}/${a.name}/${b.name}/${c.name}`.match(CHAT)[1]);
  return out;
}
const READER = 1;
/** After an update that reads more of a chat, every one that's still there is read once more. What you marked stays. Returns whether that's due now. */
function startOver(root) {
  if (kvGet('reader:cowork') === READER) return false;
  const chats = new Map();
  for (const { path: f } of q('SELECT path FROM files WHERE substr(path, 1, ?) = ?').all(root.length + 1, `${root}/`)) { const base = f.match(CHAT)?.[1]; if (base) chats.set(base, [...(chats.get(base) || []), f]); }
  tx(() => {
    for (const [base, files] of chats) {
      if (!files.every((f) => fs.existsSync(f))) continue; // the app keeps what Claude no longer has
      readAgain(`cowork:${path.basename(base).slice('local_'.length)}`);
      for (const f of files) q(f.endsWith('.jsonl') ? 'DELETE FROM files WHERE path = ?' : 'UPDATE files SET size = -1 WHERE path = ?').run(f);
    }
    kvSet('reader:cowork', READER);
  });
  return true;
}
/** Reads every Cowork chat, or only those that own the files in `only`. */
export async function syncCowork(only) {
  let changed = 0;
  const root = coworkRoot();
  if (startOver(root)) only = null;
  noteCoworkProjects(root);
  const bases = only ? new Set(only.map((f) => f.match(CHAT)?.[1]).filter(Boolean)) : chatsIn(root);
  // A chat you deleted in Claude leaves nothing in the folder.
  if (!only) for (const { path: f } of q('SELECT path FROM files WHERE substr(path, 1, ?) = ?').all(root.length + 1, `${root}/`)) if (/\/local_[^/]+\.json$/.test(f) && !fs.existsSync(f)) bases.add(f.slice(0, -'.json'.length));
  for (const base of bases) {
    await breathe();
    const nativeId = path.basename(base).slice('local_'.length), chat = { id: `cowork:${nativeId}`, source: 'cowork', nativeId };
    const parts = walk(`${base}/.claude/projects`, 1, (n) => n.endsWith('.jsonl') && !n.startsWith('agent-')).sort((a, b) => a[1].mtimeMs - b[1].mtimeMs);
    let news = false;
    for (const [file, stat] of parts) if (readSession(file, stat, chat)) news = true;
    const info = `${base}.json`;
    let stat = null; try { stat = fs.statSync(info); } catch { /* deleted in Claude */ }
    const old = saved(info), now = !stat ? old && { ...old.state, archived: true } : same(old, stat) ? old.state : about(info) || old?.state;
    const moved = stat ? !same(old, stat) && !!now : old && !old.state.archived;
    if (!news && !moved) continue;
    if (!q('SELECT 1 FROM chats WHERE id = ?').get(chat.id)) continue; // nothing said yet
    const all = parts.map(([f]) => saved(f)?.state).filter((s) => s && !s.own && s.updated).sort((a, b) => a.updated - b.updated), last = all.at(-1);
    tx(() => {
      if (last) saveSession(chat, { ...last, notes: all.findLast((s) => s.notes)?.notes }, { title: now?.title || last.title, cwd: now?.folder || null, projectKey: now?.space ? `claude:${now.space}` : null, createdAt: Math.min(...all.map((s) => s.created), now?.createdAt || Infinity) });
      if (now && now.archived !== !!old?.state.archived) mark(chat.id, now.archived, old?.state.archived);
      if (moved) remember(info, stat || { size: old.size, mtimeMs: old.mtime }, now);
    });
    changed++;
  }
  return changed;
}
