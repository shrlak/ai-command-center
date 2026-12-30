// Goes on with a chat from here. Claude Code, Codex, Antigravity and Grok Build chats continue as the same chat, in their own folder.
// A chat at chatgpt.com that listens to this app takes your message as well (ears.mjs).
// No other chat can be written back to, so it carries on as a new chat that this app keeps and that starts from the synced text.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { place } from './turns.mjs';
import { cancel, later, limitStop, passing, stoppedAtLimit, waitingFor, whenDue } from './again.mjs';
import { askAgent, refusedModel } from './agents.mjs';
import { CliError } from './cli.mjs';
import { MAY, PROVIDERS, SCRATCH_DIR, settings } from './config.mjs';
import { kvGet, kvSet, q, tx } from './db.mjs';
import { answerTo, earOf, listens, tell } from './ears.mjs';
import { emit } from './events.mjs';
import { readyExtras } from './extras.mjs';
import { readyOrWhy } from './limits.mjs';
import { choice, known, nextOf, noModel } from './models.mjs';
import { isDir } from './places.mjs';
import { syncAntigravity } from './sources/antigravity.mjs';
import { cloudView, sendToCloud, wantCloud } from './sources/claude-cloud.mjs';
import { claudeCodeRoot, syncClaudeCode } from './sources/claude-code.mjs';
import { codexRoot, syncCodex } from './sources/codex.mjs';
import { grokFiles, grokWindow, syncGrok } from './sources/grok.mjs';
import { walk } from './sources/jsonl.mjs';
import { CLOUD, addMessages, addUsage, arrived, asking, atWork, lastStep, statusOf, summarize, titleFrom, upsertChat } from './store.mjs';

/** The chats that can be written back to, and how to read what the tool saved. */
const SAME = { 'claude-code': (f) => syncClaudeCode(f), codex: (f) => syncCodex(f), antigravity: () => syncAntigravity(), grok: (f) => syncGrok(f), [CLOUD]: () => {} };
/** What the AI may do in this chat: your choice for it, or the one in Settings. */
const mayOf = (id) => kvGet(`may:${id}`) || settings().may;
/**
 * The model for the next reply: your choice, or the one the chat was last written with, or the usual one. In the cloud it can't be changed from here.
 * A chat that can't go on itself hands its model on to the new one, if that's still there.
 */
const modelOf = (c) => ({ picked: kvGet(`pick:${c.id}`), noted: goesOn(c) || known(c.provider, c.model) ? { model: c.model, level: c.level } : null });
const fixed = (c) => (c.source === CLOUD || listens(c.id)) && goesOn(c);
/** A choice has done its job once the chat itself says the same. From then on the chat leads, also when you change the model in another window. */
const settle = (c) => { const { picked, noted } = modelOf(c); if (picked && noted) kvSet(`pick:${c.id}`, choice(c.provider, picked, noted)); };

const live = new Map(); // chat id → the turn in progress
/** Is an answer being written right now? */
export const working = () => live.size > 0;
let questions = 0;

// Turns that were running when the app closed. Your message is kept, so you can send it again.
q("UPDATE chats SET turn = 'waiting' WHERE turn = 'working' AND id IN (SELECT chat_id FROM turns WHERE state = 'working')").run();
q("UPDATE turns SET state = 'stopped', error = 'The app was closed before the answer was finished.' WHERE state = 'working'").run();

const chatOf = (id) => { const c = q('SELECT * FROM chats WHERE id = ?').get(id); if (!c) throw new Error('This chat no longer exists.'); return c; };
const lastSeq = (id) => q('SELECT COALESCE(MAX(seq), 0) n FROM messages WHERE chat_id = ?').get(id).n;
const since = (id, seq) => q('SELECT mid, seq, role, text FROM messages WHERE chat_id = ? AND seq > ? ORDER BY seq').all(id, seq);
const rows = (id) => q('SELECT * FROM turns WHERE chat_id = ? ORDER BY id').all(id);
const forget = (turnId) => q('DELETE FROM turns WHERE id = ?').run(turnId);

function view(r) {
  const now = live.get(r.chat_id), t = now?.id === r.id ? now : null;
  const ask = t?.asks[0];
  return { id: r.id, state: r.state, text: r.text, afterSeq: r.after_seq, at: r.created_at, error: r.error, gone: !!r.gone, exact: /^(claude-cloud|chatgpt-live|chatgpt-export):/.test(r.chat_id), parts: t ? t.parts : JSON.parse(r.parts), read: t ? t.read : r.parts !== '[]', activity: t?.activity || null, ask: ask ? { id: ask.id, verb: ask.verb, what: ask.what, why: ask.why } : null };
}
const show = (id, turnId) => { const r = q('SELECT * FROM turns WHERE id = ?').get(turnId); if (r) emit('chat-delta', { id, turn: view(r) }); };

/** What the chat page needs besides the messages. */
/** What the AI is doing in this chat right now, as far as it says. */
export const doing = (id) => live.get(id)?.activity || (live.get(id)?.asks.length ? null : lastStep(id));
export function continued(id) {
  const c = chatOf(id);
  const turns = rows(id).map(view).filter((t) => {
    if (t.state !== 'done') return true;
    // Finished, and everything has arrived in the chat itself.
    const p = place(t, since(id, t.afterSeq));
    if (p.you && !p.left.length) { forget(t.id); return false; }
    return true;
  });
  const next = kvGet(`next:${id}`), again = waitingFor('chat', id);
  const from = c.source === 'app' ? kvGet(`from:${id}`) : null;
  if (c.source === CLOUD) wantCloud(id);
  return {
    same: goesOn(c), cloud: c.source === CLOUD ? cloudView(id) : null, archived: c.source === 'codex' && walk(path.join(codexRoot(), 'archived_sessions'), 0, (n) => n.includes(c.native_id)).length > 0, turns, may: mayOf(id), model: fixed(c) ? null : modelOf(c), elsewhere: live.has(id) ? null : openElsewhere(c),
    next: next && q('SELECT 1 FROM chats WHERE id = ?').get(next.id) ? next.id : null,
    from: from && { ...from, gone: !q('SELECT 1 FROM chats WHERE id = ?').get(from.id), clipped: tooLong(id) },
    ear: earOf(c), again, stopped: again || turns.length ? null : stoppedAtLimit(c.source, c.native_id),
  };
}

// ---- Is the same chat open in another window? ----
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
/** Claude Code writes down which chat each of its windows has open, and what that window is doing. */
function claudeWindows() {
  const dir = path.join(claudeCodeRoot(), '..', 'sessions');
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => /^\d+\.json$/.test(n)); } catch { /* an older version */ }
  return names.flatMap((n) => { try { return [JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'))]; } catch { return []; } }).filter((w) => w.sessionId && w.pid !== process.pid && alive(w.pid));
}
/** Which chats are at work in a window, even if nothing was written for a while. Returns whether that changed. */
export function lookAtWindows() {
  const now = new Set(claudeWindows().filter((w) => w.status === 'busy').map((w) => `claude-code:${w.sessionId}`));
  if (now.size === atWork.size && [...now].every((id) => atWork.has(id))) return false;
  atWork.clear(); for (const id of now) atWork.add(id);
  return true;
}
function claudeWindow(sid) {
  const mine = claudeWindows().filter((w) => w.sessionId === sid);
  return mine.find((w) => w.status && w.status !== 'idle') || mine[0] || null;
}
/** 'busy' while it's working somewhere else, 'open' if a window has it open, otherwise null. */
function openElsewhere(c) {
  // A chat in the cloud takes your message at any time.
  if (!SAME[c.source] || c.source === CLOUD || listens(c.id)) return null;
  const w = c.source === 'claude-code' ? claudeWindow(c.native_id) : null;
  if (w) return w.status && w.status !== 'idle' ? 'busy' : 'open';
  // A window that was closed in the middle leaves its chat “working”, so only a recent sign counts.
  if (statusOf(c) === 'working' && Date.now() - (c.updated_at || 0) < 90_000) return 'busy';
  const g = c.source === 'grok' && grokWindow(c.native_id);
  if (g && g.pid !== process.pid && alive(g.pid)) return 'open';
  return c.source === 'codex' && fs.existsSync(path.join(codexRoot(), 'thread-writer-locks', `${c.native_id}.lock`)) ? 'open' : null;
}
/** A number left behind by a crash can belong to another program by now. */
const isClaude = (pid) => new Promise((done) => { if (process.platform === 'win32') return done(true); execFile('ps', ['-o', 'command=', '-p', String(pid)], { timeout: 2000 }, (e, out) => done(!!e || /claude/i.test(out))); });
async function refuseIfBusy(c) {
  if (openElsewhere(c) !== 'busy') return;
  const w = c.source === 'claude-code' ? claudeWindow(c.native_id) : null;
  if (w && !(await isClaude(w.pid))) return;
  throw new Error(`${PROVIDERS[c.provider].name} is working in this chat in another window. Wait until it’s done there, then send this.`);
}

// ---- Your message ----
/** Sends your message. Returns the chat it went to, which is a new one if the old one can't be written back to. */
/** Can the chat itself go on? Otherwise your message starts a new one that knows everything in it. */
const goesOn = (c) => listens(c.id) || !!SAME[c.source] && !(c.source === CLOUD && cloudView(c.id)?.gone);
export async function say(id, text, { may, fresh } = {}) {
  const c = chatOf(id), t = String(text || '').trim();
  if (!t) throw new Error('Write a message first.');
  if (may !== undefined) allow(id, may);
  busyHere(c);
  if (goesOn(c) && !fresh) { await refuseIfBusy(c); cancel('chat', id); begin(c, t); return { id }; }
  const to = c.source === 'app' ? c : chatOf(carryOn(c));
  busyHere(to); cancel('chat', to.id);
  begin(to, t);
  return { id: to.id };
}
const busyHere = (c) => { if (live.has(c.id)) throw new Error(`${PROVIDERS[c.provider].name} is still answering. Wait for it, or press Stop first.`); };

export function allow(id, may) {
  if (!Object.hasOwn(MAY, may)) throw new Error('Pick what it may do.');
  chatOf(id);
  // The same as in Settings isn't a choice of its own, so the chat keeps following Settings.
  kvSet(`may:${id}`, may === settings().may ? null : may);
}
/** The model and the level, from the next reply on. */
export function pick(id, { model, level }) {
  const c = chatOf(id);
  if (fixed(c)) throw new Error(listens(id) ? 'This chat is at chatgpt.com. Change its model there.' : 'Claude’s model can’t be changed from here while the chat is in the cloud.');
  kvSet(`pick:${id}`, choice(c.provider, { model, level }, modelOf(c).noted));
}
export const stop = (id) => live.get(id)?.ctl.abort();
/** Your answer to “Claude wants to run …”. */
export function answer(id, ask, yes) {
  const t = live.get(id), i = t ? t.asks.findIndex((a) => a.id === ask) : -1;
  if (i < 0) throw new Error('That question is no longer open.');
  const [a] = t.asks.splice(i, 1);
  a.done(!!yes);
  if (!t.asks.length) { asking.delete(id); setTurn(id, 'working'); }
  show(id, t.id);
}

/** Sends a message again after it failed or was stopped. self: nobody pressed anything, the limit has reset. */
export async function retry(id, turnId, { again, self } = {}) {
  const c = chatOf(id), r = q("SELECT * FROM turns WHERE id = ? AND chat_id = ? AND state IN ('failed', 'stopped')").get(turnId, id);
  if (!r) throw new Error('That message can’t be sent again.');
  busyHere(c);
  if (SAME[c.source]) await refuseIfBusy(c);
  if (!again) cancel('chat', id);
  const now = view(r), p = place(now, since(id, r.after_seq));
  // Part of the work is done and in the chat, so it goes on from there instead of starting over.
  if (p.replies.length && SAME[c.source]) { if (!p.left.length) forget(r.id); return begin(c, GO_ON, undefined, self); }
  forget(r.id);
  if (!p.you) return begin(c, r.text, undefined, self);
  if (c.source === 'app') return begin(c, r.text, r.after_seq, self);
  // The tool saved your message before it failed, and saves it again now. It should show once.
  tx(() => {
    for (const m of [p.you, ...p.echo]) {
      q('INSERT OR IGNORE INTO replaced (chat_id, mid) SELECT chat_id, mid FROM messages WHERE chat_id = ? AND seq = ?').run(id, m.seq);
      q('DELETE FROM messages WHERE chat_id = ? AND seq = ?').run(id, m.seq);
    }
  });
  begin(c, r.text, r.after_seq, self);
}
/** A chat from Terminal stopped at the limit, and you want it to go on: at the reset, or now if that has passed. */
export async function goOn(id) {
  const c = chatOf(id), stop = stoppedAtLimit(c.source, c.native_id);
  if (!stop) throw new Error('This chat didn’t stop at a limit, or somebody already went on with it.');
  busyHere(c);
  if (stop.at && stop.at <= Date.now()) return say(id, GO_ON);
  later({ kind: 'chat', id, out: { [stop.provider]: stop.at ? { at: stop.at } : { at: Date.now() + 15 * 60_000, guess: true } }, data: {}, asked: true });
}
whenDue('chat', async ({ id, data }, { self }) => {
  if (data.turn) await retry(id, data.turn, { again: true, self });
  else { const c = chatOf(id); busyHere(c); await refuseIfBusy(c); if (stoppedAtLimit(c.source, c.native_id)) begin(c, GO_ON, undefined, self); }
  await live.get(id)?.over;
});
/** Removes a message that never went out. */
export function drop(id, turnId) { if (waitingFor('chat', id)?.turn === +turnId) cancel('chat', id); q("DELETE FROM turns WHERE id = ? AND chat_id = ? AND state != 'working'").run(turnId, id); emit('chats'); }

/** A new chat in this app that starts with everything synced so far. */
function carryOn(c, to = c.provider) {
  const seq = lastSeq(c.id), before = kvGet(`next:${c.id}`), other = to !== c.provider;
  if (!other && before && before.seq >= seq && q('SELECT 1 FROM chats WHERE id = ?').get(before.id)) return before.id;
  const nativeId = randomUUID(), id = `app:${nativeId}`, now = Date.now(), { picked, noted } = modelOf(c), m = other ? {} : nextOf(c.provider, picked, noted);
  // Who wrote what so far, if the chat has been handed on before.
  const voices = [...(kvGet(`from:${c.id}`)?.voices || []), { upTo: seq, provider: c.provider }];
  tx(() => {
    upsertChat({ id, provider: to, source: 'app', nativeId, ...(other && c.cwd && isDir(c.cwd) && { cwd: c.cwd, repo: c.repo || undefined, branch: c.branch || undefined }), title: c.name || c.title || titleFrom(c.first_text) || undefined, turn: 'waiting', createdAt: now, updatedAt: now });
    q("INSERT INTO messages (chat_id, mid, seq, role, text, ts) SELECT ?, 'e' || seq, seq, role, text, ts FROM messages WHERE chat_id = ?").run(id, c.id);
    q("INSERT INTO steps (chat_id, mid, after, text, detail, ts) SELECT ?, 'e' || n, after, text, detail, ts FROM steps WHERE chat_id = ? ORDER BY n").run(id, c.id);
    summarize(id);
    q('INSERT INTO chat_labels (chat_id, label) SELECT ?, label FROM chat_labels WHERE chat_id = ?').run(id, c.id);
    q('INSERT INTO course_chats (course, chat, how) SELECT course, ?, how FROM course_chats WHERE chat = ?').run(id, c.id);
    kvSet(`from:${id}`, { id: c.id, source: c.source, seq, at: now, ...((other || voices.length > 1) && { voices }) });
    if (!other) kvSet(`next:${c.id}`, { id, seq });
    if (!other) kvSet(`pick:${id}`, m.model ? choice(c.provider, { model: m.model, level: m.level }) : picked);
  });
  return id;
}

/** The same chat with another AI. It reads everything said so far, works in the same folder, and answers your message, or goes on where the first one stopped. */
export function handOver(id, to, text) {
  const c = chatOf(id), t = String(text || '').trim();
  if (!Object.hasOwn(PROVIDERS, to)) throw new Error('Pick an AI.');
  if (to === c.provider) throw new Error(`${PROVIDERS[to].name} is already in this chat.`);
  if (!lastSeq(id)) throw new Error('There’s nothing in this chat to hand over yet.');
  busyHere(c); cancel('chat', id);
  const next = chatOf(carryOn(c, to));
  begin(next, t || 'Please go on from here.');
  return { id: next.id };
}
const voiceOf = (from, seq, c) => PROVIDERS[from?.voices?.find((v) => seq <= v.upTo)?.provider || c.provider].name;

// ---- One turn ----
function setTurn(id, turn) { q('UPDATE chats SET turn = ?, updated_at = ? WHERE id = ?').run(turn, Date.now(), id); emit('chats'); }

const GO_ON = 'Please go on.';
function begin(c, text, afterSeq = lastSeq(c.id), self = false) {
  busyHere(c);
  // Older notes such as “couldn't answer” have done their job once their message is in the chat.
  for (const r of rows(c.id)) { const p = place(view(r), since(c.id, r.after_seq)); if (p.you && !p.left.length) forget(r.id); }
  const id = Number(q("INSERT INTO turns (chat_id, state, text, after_seq, created_at) VALUES (?, 'working', ?, ?, ?)").run(c.id, text, afterSeq, Date.now()).lastInsertRowid);
  if (c.source === 'app' && afterSeq === lastSeq(c.id)) { addMessages(c.id, [{ mid: `u${id}`, role: 'user', text, ts: Date.now() }]); summarize(c.id); }
  const t = { id, text, afterSeq, parts: [], read: false, activity: null, asks: [], ctl: new AbortController(), self };
  live.set(c.id, t);
  setTurn(c.id, 'working');
  t.over = (c.source === CLOUD ? pass : listens(c.id) ? wire : work)(c, t).catch((e) => console.error('Chat:', e));
}

async function work(c, t) {
  const own = !SAME[c.source];
  let timer = null;
  // At most ten updates a second reach the page, however fast the tool writes.
  const push = () => { timer ??= setTimeout(() => { timer = null; show(c.id, t.id); }, 100); };
  const beat = setInterval(() => {
    const { turn, updated_at: at } = chatOf(c.id);
    // An open question means it's your turn, whatever the session file says.
    if (t.asks.length ? turn !== 'waiting' : turn === 'working' && Date.now() - at > 60_000) setTurn(c.id, t.asks.length ? 'waiting' : 'working');
  }, 1000);
  let end, wait = null, now = null;
  try {
    const why = await readyOrWhy(c.provider);
    if (t.ctl.signal.aborted) throw new CliError('Stopped', { code: 'stopped' });
    if (why) throw new Error(why);
    const { picked, noted } = modelOf(chatOf(c.id));
    now = nextOf(c.provider, picked, noted);
    if (!own && c.cwd && !isDir(c.cwd)) throw Object.assign(new Error(`The folder of this chat can’t be found: ${c.cwd}`), { gone: true });
    // With everything allowed, your skills and connectors are there without a question. Otherwise only Claude can ask you first, so only Claude has them.
    const access = MAY[mayOf(c.id)], extras = settings().extras && (access === 'all' || (c.provider === 'claude' && !own)) ? await readyExtras(c.provider) : null, freely = access === 'all' && !!extras;
    const r = await askAgent(c.provider, {
      prompt: own ? conversation(c.id, freely) : asSkill(c.provider, t.text, extras), cwd: own ? (freely ? (c.cwd && isDir(c.cwd) ? c.cwd : SCRATCH_DIR) : null) : c.cwd, access, extras: extras && (freely ? extras : { ...extras, looks: [] }), look: freely, resume: own ? null : c.native_id, ...now.say, signal: t.ctl.signal,
      onRead: () => { if (!t.read) { t.read = true; push(); } },
      onText: (s, part = 0) => { if (!s.trim()) return; t.read = true; t.parts[part] = s; t.activity = null; push(); },
      onActivity: (a) => {
        // The coding tools write down themselves what they do. A chat of this app has only what's heard here.
        if (own && a && a !== t.did) { t.did = a; addMessages(c.id, [{ mid: `${t.id}:${t.n = (t.n || 0) + 1}`, role: 'step', text: a, ts: Date.now() }]); }
        t.activity = a; push();
      },
      onAsk: (a) => new Promise((done) => { t.asks.push({ ...a, id: ++questions, done }); asking.add(c.id); t.activity = null; setTurn(c.id, 'waiting'); show(c.id, t.id); }),
    });
    if (own) {
      if (!r.text.trim()) throw new Error('The answer was empty.');
      addMessages(c.id, [{ mid: `a${t.id}`, role: 'assistant', text: r.text.trim(), ts: Date.now() }]);
      summarize(c.id);
    } else { await arrive(c, t); settle(chatOf(c.id)); }
    // Claude Code, Codex and Grok Build write down what a turn used. For the others it's only known here.
    if (own || c.source === 'antigravity') addUsage({ id: `turn:${t.id}`, provider: c.provider, source: c.source, chatId: c.id, model: now.real, ts: Date.now(), ...r.usage });
    // It ended early, and Grok's own file doesn't say why.
    end = r.cut && !own ? { state: 'failed', error: r.note } : { state: 'done' };
  } catch (e) {
    if (!own) await arrive(c, t, 0).catch(() => {});
    end = e.code === 'stopped' || t.ctl.signal.aborted ? { state: 'stopped' } : { state: 'failed', ...explain(c, e, now) };
    if (end.state === 'failed' && !end.gone) wait = limitStop(c.provider, e.message) || (t.self ? passing(e.message) : null);
  }
  clearTimeout(timer); clearInterval(beat);
  finish(c, t, end, 'waiting', wait);
}
/** In the cloud a chat only takes your message. Claude answers there, and the answer arrives the way everything from the cloud does. */
async function pass(c, t) {
  let end = { state: 'done' };
  try {
    const why = await readyOrWhy(c.provider);
    if (t.ctl.signal.aborted) throw new CliError('Stopped', { code: 'stopped' });
    if (why) throw new Error(why);
    await sendToCloud(c.native_id, t.text, t.ctl.signal);
    wantCloud(c.id, { sent: true });
  } catch (e) { end = t.ctl.signal.aborted ? { state: 'stopped' } : { state: 'failed', ...explain(c, e) }; }
  finish(c, t, end, end.state === 'done' ? 'working' : c.turn || 'waiting');
}
const LONG = 15 * 60_000;
/** Into the real chat at chatgpt.com. ChatGPT wakes up there, answers in the chat, and its answer comes back as a note. */
async function wire(c, t) {
  let end = { state: 'done' }, timer;
  const answer = answerTo(t.id);
  try {
    await tell(c.id, `m${t.id}`, t.text);
    t.read = true; t.activity = 'Has your message in the chat at chatgpt.com. The answer can take a few minutes'; show(c.id, t.id);
    await new Promise((ok, no) => {
      answer.p.then(ok); t.ctl.signal.addEventListener('abort', () => no(new CliError('Stopped', { code: 'stopped' })), { once: true });
      timer = setTimeout(() => no(new Error('ChatGPT has your message, but its answer hasn’t come back yet. Look in the chat at chatgpt.com. If it answers later, that still shows up here.')), +process.env.ACC_LONG || LONG);
    });
  } catch (e) { end = t.ctl.signal.aborted ? { state: 'stopped' } : { state: 'failed', error: e.message }; }
  clearTimeout(timer); answer.end();
  finish(c, t, end, 'waiting');
}
function finish(c, t, end, turn, wait) {
  for (const a of t.asks) a.done(false);
  asking.delete(c.id);
  live.delete(c.id);
  q('UPDATE turns SET state = ?, parts = ?, error = ?, gone = ? WHERE id = ?').run(end.state, JSON.stringify(t.parts), end.error || null, end.gone ? 1 : 0, t.id);
  arrived(c.id);
  if (wait) later({ kind: 'chat', id: c.id, out: { [c.provider]: wait }, data: { turn: t.id }, progress: t.parts.length > 0 });
  // The chat didn't take it, so nothing happened there. Its time stays, or one that's archived would no longer count as done.
  if (end.gone) { q('UPDATE chats SET turn = ? WHERE id = ?').run(turn, c.id); emit('chats'); } else setTurn(c.id, turn);
}

/** Waits until the tool's own file has the whole turn, so the text on the page and the text in the chat change places without a gap. */
async function arrive(c, t, ms = 3000) {
  const until = Date.now() + ms;
  // Looked up afterwards, because Codex moves a chat when it leaves the archive.
  const [root, depth] = c.source === 'codex' ? [path.join(codexRoot(), 'sessions'), 3] : [claudeCodeRoot(), 1];
  const files = c.source === 'antigravity' ? [] : c.source === 'grok' ? grokFiles(c.native_id) : walk(root, depth, (n) => n.endsWith(`${c.native_id}.jsonl`)).map(([f]) => f);
  for (;;) {
    if (files.length || c.source === 'antigravity') await SAME[c.source](files);
    const p = place({ ...t, state: 'working' }, since(c.id, t.afterSeq));
    if ((p.you && p.replies.length && !p.left.length) || Date.now() > until) return;
    await new Promise((go) => setTimeout(go, 100));
  }
}

const TOOL = { 'claude-code': 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', grok: 'Grok Build' };
function explain(c, e, now) {
  const m = e.message || '', tool = TOOL[c.source], refused = now && !limitStop(c.provider, m) && refusedModel(m);
  if (e.gone) return { error: m, gone: true };
  if (refused) return { error: noModel(c.provider, now, refused) };
  if (tool && /No (?:conversation|session) found|no rollout found|conversation\b.*\bnot found/i.test(m)) return { error: `${tool} no longer has this chat on this computer.`, gone: true };
  if (tool && /model provider .* no longer configured/i.test(m)) return { error: 'This chat was written with another service than ChatGPT.', gone: true };
  if (tool && /already has an active writer/i.test(m)) return { error: `This chat is open in another ${tool} window. Close it there, then try again.` };
  return { error: m };
}

// ---- Chats this app keeps itself ----
const WHOLE = 60_000, ONE = 16_000;
const tooLong = (id) => q('SELECT COALESCE(SUM(MIN(LENGTH(text), ?)), 0) n FROM messages WHERE chat_id = ?').get(ONE, id).n > WHOLE;
const short = (s) => (s.length <= ONE ? s : `${s.slice(0, ONE - 5000)}\n[… part left out …]\n${s.slice(-5000)}`);

/** “/name” at the start of your message calls a skill. Codex calls it “$name”. */
const asSkill = (provider, text, extras) => (provider === 'chatgpt' && extras ? text.replace(/^\/([\w:.-]+)/, (all, n) => (extras.skills.some((x) => x.name === n) ? `$${n}` : all)) : text);
/** Everything the AI gets to read. It remembers nothing by itself, so the chat goes along each time. The newest part wins. */
export function conversation(id, freely = false) {
  const c = chatOf(id), from = kvGet(`from:${id}`), ai = PROVIDERS[c.provider].name, me = settings().name || 'the human';
  let log = '', cut = false;
  for (const m of q('SELECT seq, role, text FROM messages WHERE chat_id = ? ORDER BY seq DESC').iterate(id)) {
    const line = `[${m.role === 'user' ? me : voiceOf(from, m.seq, c)}]\n${short(m.text)}\n\n`;
    if (log && log.length + line.length > WHOLE) { cut = true; break; }
    log = line + log;
  }
  return `You are ${ai}, in a chat with ${me}. The chat began somewhere else and goes on here, in an app on their computer.${from?.voices?.at(-1).provider !== c.provider && from?.voices ? ` Until now ${PROVIDERS[from.voices.at(-1).provider].name} answered. ${me} has handed the chat to you, so go on from what’s there.` : ''}

How to write:
- Write only your next message, with no name in front of it. Never write for ${me}.
- Markdown is fine. Say so when you are unsure.
- ${freely && c.cwd && isDir(c.cwd) ? `The work is in the folder ${c.cwd}, and you’re in it. ` : ''}${freely ? `You may run commands, use the web, and use your own skills and connectors. ${c.cwd && isDir(c.cwd) ? '' : `${me} doesn’t see files you make here, so put everything they need into your answer. `}Send, post, share, book, buy or delete something only if ${me} asked for that.` : 'You can’t open websites or other chats from here, and no files except those attached to a message. If something is missing, ask for it.'}${cut ? '\n- The chat is long, so you see only its newest part.' : ''}${from?.source.endsWith('-live') ? '\n- Earlier messages were saved in a short version, so some may end early.' : ''}

<conversation>
${log.trim()}
</conversation>

Answer the latest message from ${me}.`;
}
