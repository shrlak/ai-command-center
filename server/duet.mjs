// Claude Duet's seat in a group. Duet has no program of its own that the app could ask. What it does have, officially: it can write to your
// Claude Code sessions, and once you've allowed that in Duet, a session can write back. So the app keeps one small Claude Code session just for this.
// Passing words on costs one very small message of your Claude plan. What comes in is taken before a model reads it, so that costs nothing here.
import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { launch, lastLine, parseLine, providerBin, stopTree, whenReady } from './cli.mjs';
import { SCRATCH_DIR } from './config.mjs';
import { kvGet, kvSet } from './db.mjs';

const MIN = 60_000, ROOM = path.join(SCRATCH_DIR, 'duet'), KEY = 'duet'; // { bridge: the session as claude.ai knows it, from: Duet's address, at: connected since }
/** The name Duet knows this session by. */
export const SESSION = 'AI Command Center';
/** Tests let another session on this computer play Duet. */
const TEST = !!process.env.ACC_OTHER_SERVICE;
const time = { idle: 5 * MIN, answer: 10 * MIN, setUp: 20 * MIN, send: 3 * MIN };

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
  if (link === l) link = null;
  clearTimeout(l.rest); clearTimeout(l.raw?.timer);
  for (const done of [...l.asked.values()]) done(why);
  l.out?.done(why); l.broke?.(why);
  if (l.child) stopTree(l.child);
}
/** It runs as long as someone needs it, and a few minutes more. */
function rest(l) { clearTimeout(l.rest); if (!l.wait && !setup) l.rest = setTimeout(() => shut(l), time.idle).unref(); }

/** again: Duet's permission belongs to one session. Only while you connect Duet may a new one take its place. */
function open({ again } = {}) {
  if (!link) {
    const l = link = { asked: new Map(), n: 0, had: new Set() };
    l.up = start(l, again).then(() => l);
    l.up.catch((e) => shut(l, e));
  }
  rest(link);
  return link.up;
}
async function start(l, again) {
  const bin = providerBin('claude');
  if (!bin) throw new Error('Claude Code isn’t installed on this computer. Settings shows how to set it up.');
  await whenReady(bin);
  fs.mkdirSync(ROOM, { recursive: true });
  const child = l.child = launch(bin, ARGS, { cwd: ROOM });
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
  if (r.bridge_session_id && r.bridge_session_id !== bridge) save({ bridge: r.bridge_session_id, at: null });
}

function hear(l, d) {
  if (d.type === 'control_response') { const r = d.response || {}; l.asked.get(r.request_id)?.(r.subtype === 'success' ? null : new Error(String(r.error || 'Claude Code refused.')), r.response || {}); }
  else if (d.type === 'control_request') {
    const hook = d.request?.subtype === 'hook_callback';
    write(l, { type: 'control_response', response: { request_id: d.request_id, ...(hook ? { subtype: 'success', response: answer(l, d.request.callback_id, d.request.input || {}) } : { subtype: 'error', error: 'This app doesn’t answer that.' }) } });
  } else if (d.type === 'user' && !d.origin && d.tool_use_result !== undefined && l.out) l.out.said = d.tool_use_result?.message || textOf(d.message?.content);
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
  l.had.add(id);
  const duet = /^(claude )?duet$/i.test(o.name || ''), who = { from: o.from || null, name: o.name || 'A session without a name' };
  if (setup) { if (setup.step === 'back') return; if (duet) welcome(who); else step({ step: 'other', other: who }); }
  else if (duet || (o.from && o.from === saved().from)) l.wait?.(text);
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
      if (/limit|credits/i.test(e.message)) throw e;
      // Where a name isn't clear enough, Claude Code says which one it would take: “Duet [f36311]”.
      const exact = /\bDuet \[\w+\]/.exec(e.message)?.[0];
      if (exact && !ways.includes(exact)) ways.push(exact);
    }
  }
  throw Object.assign(new Error(NO_WAY_BACK), { said: last.message });
}
const once = (l, to, text) => new Promise((ok, no) => {
  const t = setTimeout(() => l.out?.done(new Error('Claude Code didn’t pass the message on.')), time.send);
  l.out = { to, text, done: (e) => { clearTimeout(t); l.out = null; if (e) no(e); else ok(); } };
  l.busy = true;
  write(l, { type: 'user', message: { role: 'user', content: GO } });
});

// ---- A turn in a group ----
const RE = /^\W*re:?\s*#?(\d{4})\b[^\n]*\n*/i;
let turn = Promise.resolve();
/** Duet is one chat, so it gets one question at a time. */
export function askDuet(opts) { const mine = turn.then(() => talk(opts)); turn = mine.catch(() => {}); return mine; }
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
    l.wait = (text) => { const re = RE.exec(text); if (re && Number(re[1]) !== number) return; const said = text.slice(re?.[0].length || 0).trim(); if (said) end(ok, { text: said, usage: { input: 0, cached: 0, output: 0 } }); };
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
/** Duet's first message is here. Now the other direction has to work as well. */
async function welcome({ from: address }) {
  save({ from: address, at: null });
  step({ step: 'back' });
  try {
    await pass(link, `This works. You have a seat in your user’s group chats in the app “${SESSION}” now, together with other AIs. The app writes to you when it’s your turn. There’s nothing to do until then, so please don’t answer this message.`);
    save({ at: Date.now() });
    step(null);
    if (link) rest(link);
  } catch (e) { if (setup) step({ step: 'oneway', detail: e.said ? null : e.message }); }
}
/** You say that the session which wrote is Duet, whatever its name is. */
export function thisIsDuet() { if (setup?.other) welcome(setup.other); }
export function cancelDuet() { step(null); if (link && !link.wait) shut(link); }
export function forgetDuet() { kvSet(KEY, { bridge: saved().bridge }); cancelDuet(); }
