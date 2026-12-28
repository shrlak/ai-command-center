// Claude Duet: its seat in a group, and its own chats. Duet has no program of its own that the app could ask. What it does have, officially: it can write to your
// Claude Code sessions, and once you've allowed that in Duet, a session can write back. So the app keeps one small Claude Code session just for this.
// Passing words on costs one very small message of your Claude plan. What comes in is taken before a model reads it, so that costs nothing here.
import { createHash, randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { launch, lastLine, parseLine, providerBin, stopTree, use, whenReady } from './cli.mjs';
import { SCRATCH_DIR } from './config.mjs';
import { kvGet, kvSet, q } from './db.mjs';
import { takeNotes } from './mailbox.mjs';

const MIN = 60_000, ROOM = path.join(SCRATCH_DIR, 'duet'), KEY = 'duet'; // { bridge: the session as claude.ai knows it, from: Duet's address, at: in groups since, chats: its own chats come here, met: its first message for them }
/** The name Duet knows this session by. */
export const SESSION = 'AI Command Center';
/** Tests let another session on this computer play Duet. */
const TEST = !!process.env.ACC_OTHER_SERVICE;
const time = { idle: 5 * MIN, answer: 10 * MIN, setUp: 20 * MIN, send: 3 * MIN, again: 5000 * (Number(process.env.ACC_PACE) || 1) };

// Claude Code's own model only presses the button. The app puts in who gets the message and every word of it.
const GO = 'Your user wrote in the group chat of their AI Command Center app, where Duet has a seat, and wants Duet to get that message. Call SendMessage now, with to "Duet", the summary "Group chat" and the message "(the app puts it in)". If it asks for a confirmation, call it once more. Write nothing else.';
const ARGS = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--replay-user-messages', '--strict-mcp-config', '--name', SESSION, '--tools', 'SendMessage',
  '--settings', JSON.stringify({ crossSessionInbound: 'accept' }), '--permission-mode', 'default', '--model', 'haiku', '--effort', 'low', '--system-prompt', 'You pass messages on for your user. Do exactly what they ask, once, and add nothing.'];
const HOOKS = { PreToolUse: [{ matcher: 'SendMessage', hookCallbackIds: ['send'] }], PostToolUse: [{ matcher: 'SendMessage', hookCallbackIds: ['sent'] }], UserPromptSubmit: [{ hookCallbackIds: ['in'] }] };

const TRUST = /trusted.?device/i;
const NOT_YET = 'Duet isn’t connected yet. Settings, AIs shows how.', NO_WAY_BACK = 'Duet doesn’t let this app write to it right now. Settings, AIs shows how to allow it.';
const stopped = () => Object.assign(new Error('Stopped'), { code: 'stopped' });

let link = null; // the session, while it runs
let setup = null; // while you connect Duet: { step: starting, waiting, other, back, oneway or failed, detail, trust, other: { from, name } }
let changed = () => {};
/** fn is called whenever something about the connection is different. */
export const whenDuet = (fn) => { changed = fn; };
const saved = () => kvGet(KEY) || {}, save = (patch) => kvSet(KEY, { ...saved(), ...patch });
export function duetState() {
  if (setup) return { state: 'not-connected', ...setup };
  return saved().at ? { state: 'ready' } : { state: 'not-connected' };
}
/** Connected again, it may be another chat, which has to be told everything once more. */
export const duetSince = () => saved().at || null;
/** This session among your cloud chats. It isn't a chat, so it doesn't belong there. */
export const ownSession = () => saved().bridge?.replace(/^cse_/, 'session_');
const step = (s) => { setup = s; changed(); };

// ---- The session ----
const write = (l, x) => { if (l.child?.stdin.writable) l.child.stdin.write(`${JSON.stringify(x)}\n`); };
function ask(l, request, wait = 30_000) {
  const id = `app-${++l.n}`;
  return new Promise((ok, no) => {
    const t = setTimeout(() => { l.asked.delete(id); no(new Error('Claude Code didn’t answer.')); }, wait);
    l.asked.set(id, (e, r) => { clearTimeout(t); l.asked.delete(id); if (e) no(e); else ok(r); });
    write(l, { type: 'control_request', request_id: id, request });
  });
}
function shut(l, why = new Error('The connection to Duet was closed.')) {
  const was = link === l;
  if (was) link = null;
  clearTimeout(l.rest); clearTimeout(l.raw?.timer);
  for (const done of [...l.asked.values()]) done(why);
  l.out?.done(why); l.broke?.(why);
  if (l.child) stopTree(l.child);
  if (was) retry(why);
}
/** It runs as long as someone needs it, and a few minutes more. For Duet's own chats it stays. */
function rest(l) { clearTimeout(l.rest); if (!l.wait && !setup && !saved().chats) l.rest = setTimeout(() => shut(l), time.idle).unref(); }

/** again: Duet's permission belongs to one session. Only while you connect Duet may a new one take its place. */
function open({ again } = {}) {
  if (!link) {
    const l = link = { asked: new Map(), n: 0, had: new Set() };
    l.up = busy(() => start(l, again)).then(() => { l.ready = true; return l; });
    l.up.catch((e) => shut(l, e));
  }
  rest(link);
  return link.up;
}
/** While it only listens, the app and Claude Code may update. While it starts or passes something on, they wait. */
async function busy(work) { const leave = use(providerBin('claude')); try { return await work(); } finally { leave(); } }
async function start(l, again) {
  const bin = providerBin('claude');
  if (!bin) throw new Error('Claude Code isn’t installed on this computer. Settings shows how to set it up.');
  await whenReady(bin);
  if (link !== l) throw stopped(); // cancelled in the meantime
  fs.mkdirSync(ROOM, { recursive: true });
  const child = l.child = launch(bin, ARGS, { cwd: ROOM, resting: true });
  let err = '';
  child.stdin.on('error', () => { /* it has just ended */ });
  child.stderr.setEncoding('utf8').on('data', (d) => { err = (err + d).slice(-4000); });
  child.on('error', (e) => shut(l, e)).on('close', () => shut(l, new Error(lastLine(err) || 'Claude Code stopped.')));
  createInterface({ input: child.stdout }).on('line', (line) => { const d = parseLine(line); if (d) hear(l, d); });
  await ask(l, { subtype: 'initialize', hooks: HOOKS });
  // Remote Control is what makes a session reachable for Duet. It stays the same session for Claude, however often it starts here.
  const on = (id) => ask(l, { subtype: 'remote_control', enabled: true, name: SESSION, keep_session_on_exit: true, ...(id && { reattach_session_id: id }) }, MIN);
  const { bridge } = saved();
  let r;
  try { r = await on(bridge); } catch (e) { if (!bridge || !again || TRUST.test(e.message)) throw e; r = await on(); }
  if (r.bridge_session_id && r.bridge_session_id !== bridge) save({ bridge: r.bridge_session_id, at: null, met: null });
}

function hear(l, d) {
  if (d.type === 'control_response') { const r = d.response || {}; l.asked.get(r.request_id)?.(r.subtype === 'success' ? null : new Error(String(r.error || 'Claude Code refused.')), r.response || {}); }
  else if (d.type === 'control_request') {
    const hook = d.request?.subtype === 'hook_callback';
    write(l, { type: 'control_response', response: { request_id: d.request_id, ...(hook ? { subtype: 'success', response: answer(l, d.request.callback_id, d.request.input || {}) } : { subtype: 'error', error: 'This app doesn’t answer that.' }) } });
  } else if (d.type === 'user' && !d.origin && d.tool_use_result !== undefined && l.out) l.out.said = d.tool_use_result?.message || textOf(d.message?.content);
  else if (d.type === 'system' && d.subtype === 'bridge_state' && d.state === 'failed') shut(l, new Error(d.detail || 'Claude Code lost the connection to claude.ai.'));
  else if ((d.type === 'user' || d.type === 'result') && from(d.origin)) took(l, d.origin, d.origin.body ?? opened(l.raw?.prompt || textOf(d.message?.content)).body);
  else if (d.type === 'result') {
    l.busy = false; l.free?.();
    l.out?.done(new Error(d.is_error ? String(d.result || d.errors?.[0]) : l.out.said || NO_WAY_BACK));
  }
}
/** Claude Code asks before it sends, after it has sent, and when something comes in. */
function answer(l, id, input) {
  if (id === 'in') {
    if (input.prompt === GO) return {};
    // Normally the message follows in a cleaner form right away. If not, this one counts.
    clearTimeout(l.raw?.timer);
    const o = opened(input.prompt);
    l.raw = { prompt: input.prompt, timer: setTimeout(() => took(l, o, o.body), 2000) };
    return { decision: 'block', reason: 'The app has this message.' };
  }
  if (id === 'sent') {
    const r = input.tool_response;
    if (l.out && (r?.success === true || /"success":\s*true/.test(JSON.stringify(r ?? '')))) { l.out.done(); return { continue: false, stopReason: 'Sent.' }; }
    return {};
  }
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', ...(l.out ? { permissionDecision: 'allow', updatedInput: { to: l.out.to, summary: 'Group chat', message: l.out.text } } : { permissionDecision: 'deny', permissionDecisionReason: 'There’s nothing to send.' }) } };
}
const textOf = (c) => (typeof c === 'string' ? c : (Array.isArray(c) ? c : []).map((b) => b.text ?? textOf(b.content)).join('\n'));
/** A message as Claude Code hands it to a model: in an envelope with the sender on it. */
function opened(text) {
  const [, on = '', body = String(text || '')] = /<cross-session-message\b([^>]*)>\n?([\s\S]*?)\n?<\/cross-session-message>/.exec(text || '') || [];
  const at = (k) => new RegExp(`(?:^|\\s)${k}="([^"]*)"`).exec(on)?.[1];
  return { kind: 'peer', from: at('from'), name: at('from-name'), body };
}
const from = (o) => o?.kind === 'peer' || /^(peer-send-message|session-inbox)$/.test(o?.subkind);

/** A message from another session arrived. */
function took(l, o, body) {
  clearTimeout(l.raw?.timer); l.raw = null;
  const text = String(body || '').trim(), id = o.msg_id || `${o.from}\n${text}`;
  if (!text || l.had.has(id) || (!TEST && (o.verifiedPeerPid || /^uds:/.test(o.from || '')))) return;
  l.had.add(id); if (l.had.size > 500) l.had.delete(l.had.values().next().value);
  // Until you allow the way back, what Duet writes comes with neither a name nor an address. Other sessions give their name.
  const nameless = !o.name && !o.from, duet = nameless || /^(claude )?duet$/i.test(o.name || '') || (!!o.from && o.from === saved().from), notes = duet ? notesOf(text) : [], note = notes.length > 0;
  seen = { at: Date.now(), name: !!o.name, address: !!o.from, duet, note };
  if (saved().chats !== false) for (const n of notes) keep(n, id, o.from); // false: you turned it off, and Duet may not know yet
  if (setup) { if (setup.step === 'back') return; if (duet) welcome({ from: o.from }); else step({ step: 'other', other: { from: o.from || null, name: o.name || 'A session without a name' } }); }
  else if (note || !duet) return;
  else if (l.wait) l.wait(text, nameless);
  else if (saved().chats && !saved().met) greet(l, o.from);
}

/** Hands one text over. Resolves once Claude has delivered it. */
async function pass(l, text) {
  // Its last turn may still be ending. That end isn't an answer to this one.
  if (l.busy) await new Promise((go) => { l.free = go; setTimeout(go, MIN).unref(); });
  const ways = [...new Set([saved().from, 'Duet'].filter(Boolean))];
  let last;
  for (let i = 0; i < ways.length; i++) {
    try { return await once(l, ways[i], text); } catch (e) {
      last = e;
      if (link !== l || /limit|credits/i.test(e.message)) throw e;
      // Where a name isn't clear enough, Claude Code says which one it would take: “Duet [f36311]”.
      const exact = /\bDuet \[\w+\]/.exec(e.message)?.[0];
      if (exact && !ways.includes(exact)) ways.push(exact);
    }
  }
  throw Object.assign(new Error(NO_WAY_BACK), { said: last.message });
}
const once = (l, to, text) => new Promise((ok, no) => {
  if (link !== l) { no(new Error('The connection to Duet was closed.')); return; }
  const t = setTimeout(() => l.out?.done(new Error('Claude Code didn’t pass the message on.')), time.send);
  l.out = { to, text, done: (e) => { clearTimeout(t); l.out = null; if (e) no(e); else ok(); } };
  l.busy = true;
  write(l, { type: 'user', message: { role: 'user', content: GO } });
});

// ---- A turn in a group ----
const RE = /^\W*re:?\s*#?(\d{4})\b[^\n]*\n*/i;
let turn = Promise.resolve();
/** Duet is one chat, so it gets one question at a time. */
export function askDuet(opts) { const mine = turn.then(() => busy(() => talk(opts))); turn = mine.catch(() => {}); return mine; }
async function talk({ prompt, signal, onActivity = () => {} }) {
  if (signal?.aborted) throw stopped();
  if (!saved().at) throw new Error(NOT_YET);
  const l = await open(), number = randomInt(1000, 10_000);
  if (!saved().at) { changed(); throw new Error(NOT_YET); }
  return new Promise((ok, no) => {
    const end = (fn, x) => { clearTimeout(t); signal?.removeEventListener('abort', halt); l.wait = l.broke = null; rest(l); fn(x); }, halt = () => end(no, stopped());
    const t = setTimeout(() => end(no, new Error('Duet hasn’t answered within 10 minutes. It may be busy, or waiting for you in its own window.')), time.answer);
    signal?.addEventListener('abort', halt, { once: true });
    // An answer to an earlier question may come late. It isn't the answer to this one.
    l.wait = (text, strict) => { const re = RE.exec(text); if (re ? Number(re[1]) !== number : strict) return; const said = text.slice(re?.[0].length || 0).trim(); if (said) end(ok, { text: said, usage: { input: 0, cached: 0, output: 0 } }); };
    l.broke = (e) => end(no, e);
    clearTimeout(l.rest);
    onActivity('Handing it to Duet');
    pass(l, `${prompt}\n\nSend your answer as one message to this Claude Code session, “${SESSION}”. The app shows it in the group. Begin it with the line “Re ${number}”, so the app knows what it belongs to.`)
      .then(() => { if (l.wait) onActivity('Waiting for Duet’s message'); }, (e) => { if (e.said) { save({ at: null }); changed(); } if (l.broke) end(no, e); });
  });
}

// ---- Connecting it, once ----
export async function connectDuet() {
  if (setup && setup.step !== 'failed') return;
  step({ step: 'starting' });
  const mine = setup, over = () => setup === null;
  try {
    const l = await open({ again: true });
    if (over()) return;
    clearTimeout(l.rest);
    if (setup === mine) step({ step: 'waiting' });
    setTimeout(() => { if (setup && !['failed', 'back'].includes(setup.step)) cancelDuet(); }, time.setUp).unref();
  } catch (e) { if (!over()) step({ step: 'failed', detail: e.message, trust: TRUST.test(e.message) }); }
}
const WELCOME = `This works. Your notes show up in your user’s app “${SESSION}”. It takes each one without a word, so no answer means it has arrived. You also have a seat in the group chats there, together with other AIs. The app writes to you when it’s your turn. There’s nothing to do until then, so please don’t answer this message.`;
/** Duet's first message is here. Now the other direction has to work as well. */
async function welcome({ from: address }) {
  save({ from: address || saved().from, at: null, met: saved().met || Date.now() });
  step({ step: 'back' });
  try {
    await busy(() => pass(link, WELCOME));
    save({ at: Date.now() });
    step(null);
    if (link) rest(link);
  } catch (e) {
    if (setup) step({ step: 'oneway', detail: e.said ? null : e.message });
  }
}
/** You say that the session which wrote is Duet, whatever its name is. */
export function thisIsDuet() { if (setup?.other) welcome(setup.other); }
export function cancelDuet() { step(null); if (link && !link.wait && !saved().chats) shut(link); }
export function forgetDuet() { kvSet(KEY, { bridge: saved().bridge }); cancelDuet(); }

// ---- Duet's own chats ----
// You ask Duet once to write here after each of its replies. That needs no answer, so only this direction has to work.
let tries = 0, later = null, trouble = null;
let seen = null; // what the last message looked like, without a word of it. It says where to look when nothing comes in
/** What you send Duet, once. */
export const DUET_TEXT = `Message my Claude Code session “${SESSION}” and say hello. It’s an app on my Mac that shows my chats with every AI.

That session never answers. It takes your message and ends its turn without a word. That’s how it should be, and it means your message arrived. So don’t tell me about it, and don’t send anything twice.

From now on, after every reply you give me in this chat, send that session one message. If you need my OK, show me the card. I’ll turn on “Always allow messages” there, so you don’t have to ask each time.

If you have something to catch up on, put several notes into one message, one below the other. Write each note exactly like this, with these English words at the start of the lines and the rest in the language we’re using:

Note for ${SESSION}
Chat: the name of the channel, or Main thread
You: what I wrote, in one or two sentences
Duet: what you answered or did, in a few sentences
Status: waiting if it’s my turn, working if you’re still on it, done if nothing is left

Send none for messages that come from that session, and leave out passwords, codes and card numbers.`;

const LINE = /^[\s>*_-]*(chat|you|duet)[\s*_]*:[\s*_]*(.*)$/i, STATUS = /^[\s>*_-]*status[\s*_]*:[\s*_]*(waiting|working|done)\b/i, HEAD = /^[\s>*_#-]*note for ai command center\b/i;
/** One message may hold several notes, one below the other. */
export function notesOf(text) {
  const lines = String(text || '').split(/\r?\n/), parts = [[]];
  for (const l of lines) { if (HEAD.test(l)) parts.push([]); parts.at(-1).push(l); }
  return (parts.length > 1 ? parts.slice(1) : parts).map((p) => noteOf(p.join('\n'))).filter(Boolean);
}
/** Duet's message, if it's a note: { chat, you, reply, status }. What Duet said may hold such a line too, so each word counts once, in its order. */
export function noteOf(text) {
  const lines = String(text || '').trim().split(/\r?\n/), order = ['chat', 'you', 'duet'], got = {}, head = lines.findIndex((l) => HEAD.test(l));
  if (head >= 0) lines.splice(0, head + 1); else if (!/^[\s>*_-]*chat[\s*_]*:/i.test(lines[0])) return null;
  while (lines.length && /^\s*(<\/?[\w-]+[^>]*>)?\s*$/.test(lines.at(-1))) lines.pop();
  const status = STATUS.exec(lines.at(-1) || '')?.[1].toLowerCase();
  if (status) lines.pop();
  let at = -1;
  for (const line of lines) {
    const m = LINE.exec(line), i = m ? order.indexOf(m[1].toLowerCase()) : -1;
    if (i > at) { at = i; got[order[i]] = [m[2]]; } else if (at >= 0) got[order[at]].push(line);
  }
  const said = (k) => (got[k] || []).join('\n').trim();
  return said('duet') ? { chat: said('chat').split('\n')[0].slice(0, 200), you: said('you'), reply: said('duet'), status } : null;
}
const short = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
let count = 0;
function keep({ chat, you, reply, status }, id, address) {
  const title = !chat || /^(the )?main( thread| chat| channel)?$/i.test(chat) ? 'Main thread' : chat;
  // From here on Duet writes by itself, so the session has to be there.
  if (!saved().chats || !saved().met || (address && address !== saved().from)) { save({ chats: true, met: saved().met || Date.now(), ...(address && { from: address }) }); changed(); }
  takeNotes([{ ai: 'claude', from: 'duet', chat: short(title.normalize('NFC').toLowerCase()), title, you, reply, status, at: Date.now(), n: ++count, mid: short(id + reply) }]);
}
/** Duet said hello. If it lets the app write, it hears that this works. If not, its notes come in all the same. */
async function greet(l, address) {
  save({ met: Date.now(), ...(address && { from: address }) }); changed();
  try { await busy(() => pass(l, WELCOME)); save({ at: Date.now() }); changed(); } catch { /* only its seat in groups needs that */ }
}
/** Keeps the session open while the app runs. What Duet sends in between, Claude holds until it's back. */
function listen({ again = !saved().met } = {}) {
  clearTimeout(later); later = null;
  if (saved().chats) open({ again }).then(() => { tries = 0; trouble = null; changed(); }, () => { /* shut() tries again */ });
}
function retry(why) {
  if (!saved().chats || later) return;
  trouble = why?.message || null; changed();
  later = setTimeout(() => listen(), Math.min(time.again * 2 ** tries++, 5 * MIN)).unref();
}
export const startDuet = () => listen();
/** Claude Code has a new version. The session goes on with that one. */
export function renewDuet() { if (link?.ready && !link.wait && !link.out && !setup) shut(link, new Error('Claude Code was updated.')); }
export function duetChats() { save({ chats: true }); tries = 0; trouble = null; listen({ again: true }); changed(); }
export function quietDuet() { save({ chats: false }); clearTimeout(later); later = null; trouble = null; if (link) { if (setup) cancelDuet(); else rest(link); } changed(); }
/** For Settings, Sync. */
export function duetSync() {
  const { chats: on = false, met } = saved(), trust = on && TRUST.test(trouble || ''), error = on && (tries > 1 || trust) ? trouble : null, c = q("SELECT id, title, updated_at at FROM chats WHERE source = 'duet-live' ORDER BY updated_at DESC LIMIT 1").get();
  return { on, state: !on ? 'off' : link?.ready ? (met ? 'live' : 'waiting') : error ? 'error' : 'connecting', error, trust, met: met || null, seen, last: c?.at || null, chat: c ? { id: c.id, title: c.title } : null, text: DUET_TEXT };
}
