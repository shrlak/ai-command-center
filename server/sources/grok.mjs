// Grok Build sessions (SuperGrok): ~/.grok/sessions/<folder>/<id>/. updates.jsonl holds every step of the chat, summary.json its name, folder and model.
// From version 2 on, a chat is kept in ~/.grok/agent-host/sessions/<id>/, in a database of its own. Grok's service plays it back, in the same steps.
import fs from 'node:fs';
import path from 'node:path';
import { converse, providerBin, whenReady } from '../cli.mjs';
import { HOME, SCRATCH_DIR } from '../config.mjs';
import { kvGet, kvSet, q, tx } from '../db.mjs';
import { grokWindows, recordLimits } from '../limit-store.mjs';
import { repoName } from '../places.mjs';
import { repoNow } from '../repos.mjs';
import { addMessages, addUsage, attached, images, summarize, upsertChat } from '../store.mjs';
import { grokStep } from '../steps.mjs';
import { breathe, named, readNew, remember, same, saved, walk } from './jsonl.mjs';

export const grokRoot = () => process.env.GROK_HOME || path.join(HOME, '.grok');
export const grokSessions = () => path.join(grokRoot(), 'sessions');
export const grokHosted = () => path.join(grokRoot(), 'agent-host', 'sessions');
const SUMMARY = 'summary.json', STEPS = 'updates.jsonl', META = 'meta.json', RUNS = 'grok-started-run', SPENT = 'usage.json';
const PACE = Number(process.env.ACC_PACE) || 1;

// ---- What this app asked by itself ----
/** Questions in a group make a session of their own. It's deleted right afterwards and never belongs in the list. */
export const ownSessions = () => kvGet('grok-own') || [];
export const own = (id) => kvSet('grok-own', [...ownSessions(), id].slice(-500));
export const notOwn = (id) => kvSet('grok-own', ownSessions().filter((x) => x !== id));

// ---- One step ----
const time = (d) => d.params?._meta?.agentTimestampMs || (d.timestamp_us ? Math.floor(d.timestamp_us / 1000) : d.timestamp ? d.timestamp * 1000 : null);
/** Grok also writes notes to itself in your name. Its own window leaves those out too, and shows only the task of a planned run. */
function plain(text) {
  const t = text.trim(), planned = /^<system-reminder>[\s\S]*?scheduled task execution[\s\S]*?<\/system-reminder>([\s\S]*)$/.exec(t);
  if (planned) return planned[1].trim();
  if (/^(<system-reminder>|<monitor-event)/.test(t) || t === '---' || /^\d.* monitor events from .* \(use /.test(t.split('\n', 1)[0])) return '';
  // A command such as /loop comes with its whole instructions. What you typed was only the command.
  const command = /^# (\/\S+)[\s\S]*?(?:^## Input\n([\s\S]*))?$/m.exec(t);
  return command && t.startsWith('# /') ? [command[1], command[2]?.trim()].filter(Boolean).join(' ') : t;
}
function part(c = {}) {
  if (c.type === 'image') return { pictures: 1 };
  if (c.type === 'resource_link' || c.type === 'resource') { const name = c.name || path.basename(c.uri || c.resource?.uri || ''); return name ? { file: name } : {}; }
  if (c.type !== 'text') return {};
  const several = c._meta?.combinedDisplayTexts;
  return { text: Array.isArray(several) && several.length > 1 ? several.join('\n\n') : plain(c._meta?.displayText || c.text || '') };
}
function whole(m) {
  if (m.role !== 'user') return m.texts.join('').trim();
  const n = /\[Image #\d+\]/.test(m.texts.join()) ? 0 : m.pictures;
  return [...m.texts, attached(n && m.files.length ? [...m.files, images(n)] : m.files, n)].filter(Boolean).join('\n\n').trim();
}

function messagesOf(id, state, lines) {
  let messages = [];
  const put = (m) => { const text = whole(m); if (text) messages.push({ mid: m.mid, role: m.role, text, ts: m.ts }); };
  const close = () => { if (state.open) put(state.open); state.open = null; };
  for (const [d, at] of lines) {
    const u = d.params?.update, ts = time(d);
    if (!u) continue;
    if (ts) state.created ??= ts;
    const kind = u.sessionUpdate, meta = u._meta || {};
    if (kind === 'user_message_chunk') {
      const p = part(u.content), aside = !!meta.interjection, key = `${meta.promptIndex}:${aside}`;
      const goesOn = state.open?.role === 'user' && state.open.key === key && !(aside && u.content?.type === 'text');
      if (!goesOn) {
        close();
        if (Number.isInteger(meta.promptIndex)) { state.at = meta.promptIndex; state.counted = true; } else if (!state.counted && !aside) state.at += 1;
      }
      state.turn = 'working'; state.updated = ts || state.updated;
      if (meta.hideFromScrollback) continue;
      state.open = goesOn ? state.open : { mid: `${state.at}@${at}`, role: 'user', key, ts, texts: [], files: [], pictures: 0 };
      if (p.text) state.open.texts.push(p.text);
      if (p.file) state.open.files.push(p.file);
      state.open.pictures += p.pictures || 0;
    } else if (kind === 'agent_message_chunk') {
      if (state.open?.role !== 'assistant') { close(); state.open = { mid: `${state.at}@${at}`, role: 'assistant', ts, texts: [] }; }
      if (u.content?.type === 'text') state.open.texts.push(u.content.text || '');
      state.updated = ts || state.updated;
    } else if (kind === 'tool_call') {
      close(); state.updated = ts || state.updated;
      const step = grokStep({ toolName: meta['x.ai/tool']?.name, title: u.title, rawInput: u.rawInput });
      messages.push({ mid: `${state.at}@${at}`, role: 'step', text: step === 'Working' && typeof u.title === 'string' && u.title.trim() ? u.title.trim().slice(0, 140) : step, ts });
    } else if (kind === 'plan') {
      const steps = Array.isArray(u.entries) ? u.entries : [];
      state.plan = [steps.filter((s) => s.status === 'completed').length, steps.length];
    } else if (kind === 'turn_completed') {
      close(); state.turn = 'waiting'; state.updated = ts || state.updated;
      // What helpers used is part of it, so their own sessions aren't counted.
      const all = u.usage || {}, by = Object.entries(all.modelUsage || {});
      for (const [model, n] of by.length ? by : [[null, all]]) {
        if (!ts || !(n.inputTokens || n.outputTokens)) continue;
        addUsage({ id: `gk:${u.prompt_id || `${id}:${at}`}:${model || ''}`, provider: 'grok', source: 'grok', chatId: id, model, ts, input: Math.max(0, (n.inputTokens || 0) - (n.cachedReadTokens || 0)), cached: n.cachedReadTokens || 0, output: n.outputTokens || 0 });
      }
    } else if (kind === 'rewind_marker' && Number.isInteger(u.target_prompt_index)) {
      // You went back to an earlier message. What came after it is gone in Grok too.
      close();
      const to = u.target_prompt_index;
      messages = messages.filter((m) => parseInt(m.mid, 10) < to);
      for (const t of ['messages', 'steps']) q(`DELETE FROM ${t} WHERE chat_id = ? AND CAST(mid AS INTEGER) >= ?`).run(id, to);
      state.at = to - 1; state.turn = 'waiting';
    }
  }
  if (state.open) put(state.open); // it may still grow, and is written again then
  return messages;
}
function add(id, messages) {
  if (!messages.length) return;
  upsertChat({ id, provider: 'grok', source: 'grok', nativeId: id.slice(5) });
  addMessages(id, messages);
}

// ---- The list ----
function about(file) {
  let d;
  try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } // being written right now
  const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined), when = (v) => Date.parse(v) || undefined;
  return {
    hidden: d.hidden ?? String(d.session_kind || '').startsWith('subagent'), title: text(d.generated_title) || text(d.session_summary), cwd: text(d.info?.cwd), branch: text(d.head_branch),
    repo: (Array.isArray(d.git_remotes) ? d.git_remotes : []).map((r) => repoName(r)).find(Boolean), model: text(d.current_model_id), level: text(d.reasoning_effort) || null, created: when(d.created_at), updated: when(d.last_active_at) || when(d.updated_at),
  };
}
/** The old Grok's chats. */
async function readFiles(folders, mine) {
  let changed = 0;
  for (const [file, stat] of folders ? named(folders.map((d) => path.join(d, SUMMARY))) : walk(grokSessions(), 2, (n) => n === SUMMARY)) {
    const dir = path.dirname(file), sid = path.basename(dir), id = `grok:${sid}`, old = saved(file), renewed = !same(old, stat);
    if (mine.has(sid) || !/^[\w-]+$/.test(sid)) continue;
    await breathe();
    if (movedOn(sid, path.join(dir, STEPS))) continue;
    const now = renewed ? about(file) : old.state;
    if (!now) continue;
    if (now.hidden) { if (renewed) remember(file, stat, now); continue; }
    let s = null;
    const [steps] = named([path.join(dir, STEPS)]);
    const grew = !!steps && readNew(steps[0], steps[1], () => ({ at: -1 }), (state, lines) => { s = state; add(id, messagesOf(id, state, lines)); });
    if (!grew && !renewed) continue;
    s ||= saved(path.join(dir, STEPS))?.state || {};
    remember(file, stat, now);
    if (!s.created) continue; // nothing was said yet
    upsertChat({ id, provider: 'grok', source: 'grok', nativeId: sid, title: now.title, cwd: now.cwd, repo: repoNow(now.cwd, now.repo), branch: now.branch, model: now.model, level: now.level, turn: s.turn, createdAt: now.created || s.created, updatedAt: s.updated || now.updated, tasksDone: s.plan?.[0], tasksTotal: s.plan?.[1] });
    summarize(id);
    changed++;
  }
  return changed;
}

// ---- The new Grok ----
/** Its service, reached the way editors do. It names its models when it says hello, and no chat starts. */
export const GROK_SERVICE = { args: ['agent', '--no-leader', 'stdio'], name: 'Grok Build', timeout: 30_000, hello: { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } } };
/** What's left of the plan. */
export const GROK_PLAN = '_x.ai/account/usage';
const LIST = '_x.ai/session/list', PLAY = '_x.ai/session/updates', PAGE = 200, HOUR = 3600_000;

let service = null, old = null;
/** Which program that is right now. An update leaves another one in the same place. */
const mark = (bin) => { try { const s = fs.statSync(bin); return `${bin}:${s.ino}:${s.mtimeMs}`; } catch { return bin; } };
/** The next question usually follows soon, so the service stays a few seconds. It takes a lot of memory, so not longer. Null if this Grok is an old one, which has no such chats. */
async function ask(method, params) {
  const bin = providerBin('grok');
  if (!bin) throw new Error('Grok Build isn’t installed on this computer.');
  await whenReady(bin);
  const of = mark(bin);
  if (old === of) return null;
  if (!service || service.of !== of || service.talk.over) { const { args, ...how } = GROK_SERVICE; service = { of, open: 0, talk: converse(bin, args, { cwd: SCRATCH_DIR, ...how }) }; }
  const s = service;
  clearTimeout(s.idle); s.open++;
  try {
    if (parseInt((await s.talk.hello)?._meta?.agentVersion, 10) < 2) { old = of; return null; }
    const r = await s.talk.ask(method, params);
    return r?.result ?? r ?? {};
  } finally { if (!--s.open) { s.idle = setTimeout(() => s.talk.end(), old === of ? 0 : 15_000 * PACE); s.idle.unref(); } }
}

const eventOf = (d) => String(d?.params?._meta?.eventId || '').split('-').pop();
/** The steps of a chat from the turn on that was the newest last time. Everything before that stays as it is, unless you went back to an earlier message there. */
async function play(id, sid, cwd, newest) {
  const page = (offset) => ask(PLAY, { sessionId: sid, cwd, offset, limit: PAGE });
  let from = newest?.from || 0, p = await page(from);
  if (newest && eventOf(p?.updates?.[0]) !== newest.event) { newest = null; from = 0; p = await page(0); }
  if (!p) return null;
  const state = { at: newest ? newest.turn : -1, counted: !!newest }, messages = new Map(), first = newest ? newest.turn : null;
  for (;;) {
    const steps = p.updates || [];
    for (const m of messagesOf(id, state, steps.map((d) => [d, eventOf(d)]))) messages.set(m.mid, m);
    steps.forEach((d, i) => { const u = d.params?.update, turn = u?.sessionUpdate === 'user_message_chunk' && u._meta?.promptIndex; if (Number.isInteger(turn) && turn > (newest?.turn ?? -1)) newest = { from: from + i, event: eventOf(d), turn }; });
    from += steps.length;
    if (!p.hasMore || !steps.length) return { state, messages: [...messages.values()], first, newest };
    await breathe();
    p = await page(from);
  }
}
/** Every step of a chat, one after the other, without keeping any. */
export async function replay(sid, cwd, each) {
  for (let from = 0, p; (p = await ask(PLAY, { sessionId: sid, cwd, offset: from, limit: PAGE }))?.updates?.length; from += p.updates.length) { p.updates.forEach(each); if (!p.hasMore) return; await breathe(); }
}
/** Puts what was played back in the place of what the app had from that turn on. */
function replace(id, messages, first) {
  // What you sent again was in the old Grok's file under another name. It's the same turn, so its first try stays out here too.
  for (const { mid } of q("SELECT mid FROM replaced WHERE chat_id = ? AND mid NOT LIKE '%@h%'").all(id)) {
    const same = messages.find((m) => m.role === 'user' && parseInt(m.mid, 10) === parseInt(mid, 10));
    if (same) q('UPDATE OR REPLACE replaced SET mid = ? WHERE chat_id = ? AND mid = ?').run(same.mid, id, mid);
  }
  add(id, messages);
  const kept = new Set(messages.map((m) => m.mid)), turnOf = 'CAST(mid AS INTEGER)', from = first ?? Math.min(...[...kept].map((mid) => parseInt(mid, 10)));
  // A chat that comes from the old Grok has no times there. This app read it back then and knows them.
  q(`UPDATE messages SET ts = (SELECT o.ts FROM messages o WHERE o.chat_id = messages.chat_id AND o.role = messages.role AND o.text = messages.text AND CAST(o.mid AS INTEGER) = CAST(messages.mid AS INTEGER) AND o.ts IS NOT NULL) WHERE chat_id = ? AND ts IS NULL`).run(id);
  for (const { mid } of q(`SELECT mid FROM messages WHERE chat_id = ? AND ${turnOf} >= ?`).all(id, from)) if (!kept.has(mid)) q('DELETE FROM messages WHERE chat_id = ? AND mid = ?').run(id, mid);
}
const words = (file) => { try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; } }, json = (file) => { try { return JSON.parse(words(file)); } catch { return null; } };
/** The level stands in a small file of its own, below the model. */
const levelOf = (dir) => /^\S+\n(none|minimal|low|medium|high|xhigh|max)$/.exec(words(path.join(dir, 'grok-session-effort')))?.[1] || null;
/** A chat that Grok's list doesn't have. What its helpers did among themselves is part of the chat that sent them, and nobody ever had it open. Anything else still counts. */
function unlisted(dir, file) {
  const m = words(path.join(dir, 'grok-last-active-at')) && json(file);
  return m?.workspacePaths?.[0] ? { cwd: m.workspacePaths[0], title: m.title, createdAt: m.createdAtMs, modelId: words(path.join(dir, 'grok-session-model')).split('\n')[0] } : null;
}

/** A turn that failed says no reason. If nothing is left of the plan right after it, that was it. */
async function limitAfter(ended) {
  if (!(Date.now() - ended < HOUR)) return null;
  const windows = grokWindows(await ask(GROK_PLAN).catch(() => null));
  if (windows.length) recordLimits('grok', windows, 'Grok Build', Date.now(), { replace: true });
  const full = windows.find((w) => w.key === 'grok' && w.used >= 100);
  return full ? { at: full.resetsAt } : null;
}

const reading = new Map();
/** Each chat is read by one at a time. Otherwise an older answer could be written last. */
async function alone(sid, read) {
  while (reading.has(sid)) await reading.get(sid).catch(() => { /* whoever asked for it hears about it */ });
  const now = read();
  reading.set(sid, now);
  try { return await now; } finally { reading.delete(sid); }
}
async function readHosted(folders, mine) {
  const due = [], news = (was, stat, runs) => !(same(was, stat) && !!was.state.runs === runs);
  for (const [file, stat] of folders ? named(folders.map((d) => path.join(d, META))) : walk(grokHosted(), 1, (n) => n === META)) {
    const dir = path.dirname(file), sid = path.basename(dir), was = saved(file), runs = fs.existsSync(path.join(dir, RUNS));
    if (!mine.has(sid) && /^[\w-]+$/.test(sid) && news(was, stat, runs)) due.push({ file, stat, dir, sid, runs, was });
  }
  if (!due.length) return 0;
  const list = await ask(LIST, { limit: 100_000 });
  if (!list) return 0;
  const chats = new Map((list.sessions || []).map((s) => [s.sessionId, s]));
  let changed = 0;
  for (const chat of due.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)) {
    changed += await alone(chat.sid, async () => {
      const now = saved(chat.file);
      if (!news(now, chat.stat, chat.runs) || (now && now.mtime !== chat.was?.mtime && now.mtime > chat.stat.mtimeMs)) return 0; // somebody else read it meanwhile
      return readOne(chat, chats.get(chat.sid) || unlisted(chat.dir, chat.file), now?.state || {});
    });
  }
  return changed;
}
async function readOne({ file, stat, dir, sid, runs }, c, was) {
  const id = `grok:${sid}`;
  if (!c?.cwd || /^subagent/.test(c.sessionKind)) { remember(file, stat, { runs }); return 0; }
  const p = await play(id, sid, c.cwd, was.newest);
  if (!p) return 0;
  const turns = json(path.join(dir, SPENT))?.turns || [], last = turns.at(-1), ended = Date.parse(last?.endedAt) || 0, failed = !runs && /^failed:/.test(last?.turnId || '');
  const stop = failed ? (was.stop?.of === last.turnId ? was.stop : { of: last.turnId, ...(await limitAfter(ended)) }) : undefined, said = p.messages.length || was.newest;
  tx(() => {
    if (p.messages.length) replace(id, p.messages, p.first);
    if (said) {
      const title = /^\(untitled\)$/.test(c.title || '') ? undefined : c.title || undefined, s = p.state;
      upsertChat({ id, provider: 'grok', source: 'grok', nativeId: sid, title, cwd: c.cwd, repo: repoNow(c.cwd), model: c.modelId || undefined, level: levelOf(dir), turn: runs ? 'working' : 'waiting', createdAt: new Date(c.createdAt).getTime() || s.created, updatedAt: Math.max(s.updated || 0, runs ? Math.floor(stat.mtimeMs) : ended) || undefined, tasksDone: s.plan?.[0], tasksTotal: s.plan?.[1] });
      for (const t of turns) for (const [model, n] of Object.entries(t.modelUsage || {})) if (n.inputTokens || n.outputTokens) addUsage({ id: `gk:${t.turnId}:${model}`, provider: 'grok', source: 'grok', chatId: id, model, ts: Date.parse(t.endedAt), input: Math.max(0, (n.inputTokens || 0) - (n.cachedReadTokens || 0)), cached: n.cachedReadTokens || 0, output: n.outputTokens || 0 });
      summarize(id);
    }
    remember(file, stat, { runs, newest: p.newest, stop });
  });
  return said ? 1 : 0;
}

/** A chat that went on in the new Grok is no longer written to its old file, and the other way round. The one that was written last is right. */
function movedOn(sid, steps) {
  const at = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
  const there = at(path.join(grokHosted(), sid, META));
  return there > 0 && there >= at(steps);
}

/** Reads every chat, or only those with files in `only`. Returns how many changed. */
export async function syncGrok(only) {
  const mine = new Set(ownSessions()), hosted = grokHosted(), folders = only && [...new Set(only.map((f) => path.dirname(f)))], there = (d) => path.dirname(d) === path.normalize(hosted);
  return await readFiles(folders?.filter((d) => !there(d)), mine) + await readHosted(folders?.filter(there), mine);
}

/** Where one chat is saved. */
export function grokFiles(sid) {
  const dirs = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
  return [...dirs(grokSessions()).map((d) => path.join(grokSessions(), d, sid, SUMMARY)), path.join(grokHosted(), sid, META)].filter((f) => fs.existsSync(f));
}
/** Grok's windows write down which chat they have open. One that crashed is still in that list, but no longer running. */
export function grokWindow(sid) {
  try { return JSON.parse(fs.readFileSync(path.join(grokRoot(), 'active_sessions.json'), 'utf8')).find((w) => w.session_id === sid) || null; } catch { return null; }
}
