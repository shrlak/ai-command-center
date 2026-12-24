// Keeps everything up to date by itself. Chats are read the moment a file changes; services that can't call us are asked at a steady pace.
import fs from 'node:fs';
import path from 'node:path';
import { IMPORT_DIR, PROVIDERS } from './config.mjs';
import { emit, onArrival, watching } from './events.mjs';
import { limitsFor } from './limit-store.mjs';
import { mailboxState } from './mailbox.mjs';
import * as limits from './limits.mjs';
import * as projects from './projects.mjs';
import { antigravityRoot, syncAntigravity } from './sources/antigravity.mjs';
import { claudeInfoRoot, coworkFile, coworkRoot, syncClaudeInfo, syncCowork } from './sources/claude-app.mjs';
import { claudeCodeRoot, syncClaudeCode } from './sources/claude-code.mjs';
import { codexRoot, isSession, syncCodex } from './sources/codex.mjs';
import { downloadsFolder, maybeExport, syncDownloads } from './sources/downloads.mjs';
import { syncImportFolder } from './sources/imports.mjs';
import { listChats } from './store.mjs';
import { sample, systemNow } from './system.mjs';
import { watchFolder } from './watch.mjs';

// The sample data and the tests ask more often, so there's something to see.
const PACE = Number(process.env.ACC_PACE) || 1;
const SEC = 1000, MIN = 60 * SEC;

// Opening a database can touch its side files, so an event counts only if the data itself moved.
const agyMark = () => ['', '-wal'].map((x) => { try { const s = fs.statSync(path.join(antigravityRoot(), `conversation_summaries.db${x}`)); return `${s.size}:${s.mtimeMs}`; } catch { return ''; } }).join();
let agyRead = '';

// ---- Chats: watched folders ----
/** only(name): 'file' if that one file can be read alone, 'all' if the whole folder needs a look, null if it doesn't matter. */
const sources = [
  { key: 'claude-code', name: 'Claude Code', provider: 'claude', folders: () => [claudeCodeRoot(), claudeInfoRoot()], read: async (only) => await syncClaudeCode(only) + await syncClaudeInfo(), only: (n) => (/^[^/]+\/[^/]+\.jsonl$/.test(n) || /^([^/]+\/){2}(local|deleted)_[^/]+$/.test(n) ? 'file' : /^[^/]+$/.test(n) ? 'all' : null) },
  { key: 'cowork', name: 'Claude Cowork', provider: 'claude', folders: () => [coworkRoot()], read: syncCowork, only: (n) => (coworkFile(n) ? 'file' : n.split('/').length <= 3 && !/\.[a-z]+$/i.test(n) ? 'all' : null) },
  { key: 'codex', name: 'Codex', provider: 'chatgpt', folders: () => ['sessions', 'archived_sessions'].map((d) => path.join(codexRoot(), d)), read: syncCodex, only: (n) => (isSession(n) ? 'file' : /\.[a-z]+$/i.test(n) ? null : 'all') },
  { key: 'antigravity', name: 'Antigravity', provider: 'gemini', folders: () => [antigravityRoot()], read: () => { try { return syncAntigravity(); } finally { agyRead = agyMark(); } }, only: (n) => (/conversation_summaries\.db/.test(n) ? agyRead !== agyMark() && 'all' : /transcript\.jsonl$/.test(n) || !/\.[a-z]+$/i.test(n) ? 'all' : null) },
  { key: 'imports', name: 'Import folder', folders: () => [IMPORT_DIR], read: syncImportFolder, only: () => 'all', settle: 2.5 * SEC },
  { key: 'downloads', name: 'Downloads', folders: downloadsFolder, read: syncDownloads, only: (n) => (maybeExport(n) ? 'all' : null), settle: 2.5 * SEC },
].map((s) => ({ ...s, watchers: new Map(), files: new Set(), all: false, busy: false, error: null, changedAt: null, checkedAt: null }));

const activeAt = {}; // when an AI last did something on this computer

/** Several changes in a row are read together. */
function soon(s, file) {
  if (file) s.files.add(file); else s.all = true;
  s.timer ??= setTimeout(() => { s.timer = null; read(s); }, 80);
}
async function read(s) {
  if (s.busy) return;
  s.busy = true;
  const only = s.all ? null : [...s.files];
  s.files.clear(); s.all = false;
  const failed = s.error;
  try {
    const n = await s.read(only);
    s.checkedAt = Date.now(); s.error = null;
    if (n) { s.changedAt = s.checkedAt; if (s.provider) activeAt[s.provider] = s.checkedAt; emit('chats'); }
  } catch (e) { s.error = e.message; }
  if (failed !== s.error) emit('sync');
  s.busy = false;
  if (s.all || s.files.size) soon(s, [...s.files][0]);
}
function watch(s) {
  const folders = s.folders();
  for (const [dir, stop] of s.watchers) if (!folders.includes(dir)) { s.watchers.delete(dir); stop(); }
  for (const dir of folders) {
    if (s.watchers.has(dir)) continue;
    const stop = watchFolder(dir, (raw) => {
      const name = raw?.split(path.sep).join('/'), what = name ? s.only(name) : 'all';
      if (!what) return;
      soon(s, what === 'file' ? `${dir}/${name}` : null);
      // One more look after things calm down catches anything the system didn't mention.
      clearTimeout(s.settling);
      s.settling = setTimeout(() => soon(s), s.settle || SEC);
    }, { onEnd: () => { s.watchers.delete(dir); emit('sync'); } });
    if (stop) { s.watchers.set(dir, stop); soon(s); emit('sync'); }
  }
}

// ---- Plan limits ----
const asked = {}, fails = {};
function readLimits(who) {
  const now = Date.now();
  for (const id of Object.keys(PROVIDERS)) {
    const last = asked[id] || 0;
    const used = (activeAt[id] || 0) > last;
    const restarted = limitsFor(id).some((l) => l.resetsAt && l.resetsAt < now && l.resetsAt > last);
    const pace = (used ? 1.5 : who === 'main' ? 3 : 10) * MIN * PACE * 2 ** Math.min(3, fails[id] || 0);
    if (now - last < (restarted ? 20 * SEC : pace)) continue;
    asked[id] = now;
    limits.checkProvider(id, { full: false }).then((s) => { fails[id] = s.state === 'error' || s.limitsError ? (fails[id] || 0) + 1 : 0; }).catch(() => {});
  }
}

// ---- Things that change because time passes ----
let last = '';
function readClock() {
  limits.readStatusLine();
  const now = JSON.stringify([listChats({ limit: 0 }).counts, Object.keys(PROVIDERS).map((id) => limitsFor(id).map((l) => l.expired))]);
  if (last && now !== last) { emit('chats'); emit('limits'); }
  last = now;
}
async function readSystem() { const now = await sample(); emit('system', { now }); }

const due = {};
const every = (key, ms, fn) => { const now = Date.now(); if (now < (due[key] || 0)) return; due[key] = now + ms - 50; Promise.resolve(fn()).catch((e) => console.error(e)); };
function tick() {
  const who = watching();
  every('folders', 4 * SEC, () => sources.forEach(watch));
  every('look', MIN, () => sources.forEach((s) => soon(s)));
  every('system', who === 'main' ? 2 * SEC : who ? 4 * SEC : 15 * SEC, readSystem);
  every('clock', 3 * SEC, readClock);
  readLimits(who);
  if (who === 'main') projects.refresh();
}

/** Looks at one source right now, for example because it was just turned on. */
export function lookAgain(key) { const s = sources.find((x) => x.key === key); watch(s); soon(s); }

export function startLive() {
  sources.forEach(watch);
  sources.forEach((s) => soon(s));
  tick();
  setInterval(tick, SEC).unref();
  // Someone just opened the app, so nothing waits for its turn.
  onArrival((kind) => { if (kind !== 'main') return; for (const k of ['system', 'clock', 'look']) due[k] = 0; for (const id in asked) if (Date.now() - asked[id] > MIN) asked[id] = 0; });
}

/** What each source is doing, for Settings. */
export const syncState = () => ({
  sources: sources.map((s) => ({ key: s.key, name: s.name, provider: s.provider || null, state: s.error ? 'error' : s.watchers.size ? 'live' : s.folders().length ? 'missing' : 'off', error: s.error, changedAt: s.changedAt, checkedAt: s.checkedAt, folder: s.folders()[0] || null })),
  limits: Object.keys(PROVIDERS).map((id) => ({ provider: id, checkedAt: Math.max(0, ...limitsFor(id).map((l) => l.checkedAt)) || null })),
  mailbox: mailboxState(), ...projects.checked(), system: systemNow()?.at || null,
});
