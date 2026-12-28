// Stands in for Claude Code's chats in the cloud: the list, bringing a chat over, and writing into one. Same screens and files as the real tool.
// ACC_FAKE_CLOUD is a file with { shelf, chats: [{ id, title, repo, branch, archived, trusted, listed (archived, and still in the list), remote, updated, cut, lines: [{ by, text, at, midway, cut }], next }] }. next: what Claude answers next.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { print, put, readAll, record, signedOut, world } from './script.mjs';

const read = () => { try { return JSON.parse(fs.readFileSync(process.env.ACC_FAKE_CLOUD, 'utf8')); } catch { return { chats: [] }; } };
const save = (c) => put(process.env.ACC_FAKE_CLOUD, c);
/** trusted: true is a computer that isn't one yet. 'here': this one is, but Claude Code can only show it while it may ask which features are on. */
/** refusal: Claude Code's own words, if it's another case than a computer that isn't one yet. */
const refusal = (c) => c.refusal || 'elevated session requires a trusted device';
const locked = (c) => c.trusted === true || (c.trusted === 'here' && !!process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC);
const past = (c) => c.lines.filter((l) => l.at <= Date.now()), moved = (c) => Math.max(c.updated || 0, ...past(c).map((l) => l.at));
const after = (args, name) => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1] || ''; };
export const here = (args) => args.includes('--teleport') || args.includes('--cloud');

/** What Claude Code answers a program that asks for the archive. shelf in its file: 'old' doesn't know the question, 'plain' answers with all chats, a number is how many fit on a page. */
export function shelf({ only_archived, cursor }) {
  const how = read().shelf, row = (c) => ({ id: c.id, title: c.title, status: 'idle', lifecycle_status: c.archived ? 'archived' : 'active', environment_kind: c.remote ? 'bridge' : 'anthropic_cloud', last_event_at: new Date(moved(c)).toISOString() });
  if (how === 'old') return { subtype: 'error', error: 'Unsupported control request subtype: list_cloud_sessions' };
  if (how === 'plain' || !only_archived) return { subtype: 'success', response: { status: 'ok', sessions: read().chats.filter((c) => !c.archived).map(row), truncated: false } };
  const rows = read().chats.filter((c) => c.archived).map(row), from = Number(cursor) || 0, to = from + (how > 0 ? how : 1000), more = rows.length > to;
  return { subtype: 'success', response: { status: 'ok', only_archived: true, sessions: rows.slice(from, to), truncated: more, ...(more && { next_cursor: String(to) }) } };
}

/** The list rounds down: “3h ago”. */
function ago(ms) {
  const s = Math.floor(ms / 1000), steps = [[31536000, 'y'], [2592000, 'mo'], [604800, 'w'], [86400, 'd'], [3600, 'h'], [60, 'm'], [1, 's']];
  if (s < 0) return `in ${-s}s`;
  const [per, unit] = steps.find(([n]) => s >= n) || [1, 's'];
  return `${Math.floor(s / per)}${unit} ago`;
}
const elsewhere = (c) => `Run claude --teleport ${c.id.replace(/^session_/, 'cse_')} from a checkout of ${c.repo}.`;
const repoHere = () => { try { return /url = https:\/\/github\.com\/(\S+?)(\.git)?\s/.exec(fs.readFileSync(path.join('.git', 'config'), 'utf8'))?.[1] || null; } catch { return null; } };

async function list(args) {
  const log = after(args, '--debug-file'), w = world().cloud || {}, note = (s) => { if (log) fs.appendFileSync(log, `${new Date().toISOString()} [DEBUG] ${s}\n`); };
  const draw = (...lines) => process.stdout.write(`\x1b[2J\x1b[H${lines.join('\r\n')}\r\n`);
  let trust = w.trust ? 2 : 0, at = 0, sent = false;
  process.stdin.setRawMode?.(true);
  if (w.screen) { draw(...w.screen); setInterval(() => {}, 1000); return; }
  const rows = read().chats.filter((c) => !c.archived || c.listed).sort((a, b) => moved(b) - moved(a)).slice(0, 20), names = rows.map((c) => ago(Date.now() - moved(c))), far = rows.some((c) => c.remote);
  const show = () => {
    if (trust) return draw('─'.repeat(process.stdout.columns || 80), ' Trust this folder?', '', ` ${process.cwd()}`, '', ' Files here can run code without asking.', '', ` ${trust === 2 ? '❯' : ' '} No, exit`, ` ${trust === 2 ? ' ' : '❯'} Yes, I trust this folder`, '', ' enter to confirm · esc to cancel');
    if (w.fails) return draw('', '  ✘ Couldn’t load cloud sessions'.replace('’', '\''), '    Unable to connect. Check your internet connection.', '  r to retry · esc to cancel');
    if (!rows.length) return draw('', '  No cloud sessions yet.', '  esc to cancel');
    draw('─'.repeat(process.stdout.columns || 80), '  Teleport', `        Updated  ${far ? 'Origin          ' : ''}Session title`, ...rows.map((c, i) => `  ${i === at ? '❯' : ' '} ${`${i + 1}.`.padEnd(4)}${names[i].padEnd(8)} ${far ? (c.remote ? 'Remote Control' : '').padEnd(16) : ''}${c.title}`), '  ↑/↓ to navigate · enter to resume · esc to cancel');
  };
  show();
  process.stdin.on('data', (d) => {
    for (const [k] of String(d).matchAll(/\x1b\[[AB]|\r|\x1b/g)) {
      if (k === '\x1b' || sent) return process.exit(0);
      if (trust) { if (k === '\r') { if (trust === 2) process.exit(1); trust = 0; } else trust = k.endsWith('B') ? 1 : 2; if (w.trust && !trust) put(process.env.ACC_FAKE_WORLD, { ...world(), cloud: { ...w, trust: false } }); continue; }
      if (k !== '\r') { at = Math.max(0, Math.min(rows.length - 1, at + (k.endsWith('B') ? 1 : -1))); continue; }
      const c = rows[at];
      sent = true;
      if (c.remote) { const all = read(); all.chats.find((x) => x.id === c.id).opened = true; save(all); return process.exit(1); }
      note(`Resuming code session ID: ${c.id}`);
      if (w.silent) { note('No git remote URL found'); return draw('', c.repo ? elsewhere(c) : '❯ '); }
      note(c.repo ? `Session is for repository: ${c.repo}, current repo: none` : 'Session has no repo requirement and not in git directory, proceeding');
      return c.repo ? draw('', ' ✘ Couldn\'t resume the session', `   ${elsewhere(c)}`, '', ' esc to cancel') : draw(' ∷ Session resumed', '', '❯ ');
    }
    show();
  });
}

function bring(id, args) {
  const fail = (m) => { process.stderr.write(`${m}\n`); process.exit(1); };
  const c = read().chats.find((x) => x.id === id), w = world().cloud || {}, at = repoHere();
  if (w.fails) return fail('Error: Unable to connect to API');
  if (!c) return fail(`Error: Session not found: ${id}`);
  if (locked(c)) return fail(`Error: ${refusal(c)}`);
  if (c.repo && at !== c.repo) return fail(`Error: ${elsewhere(c)}${at ? `\nThis repo is ${at}.` : ''}`);
  const sid = randomUUID(), file = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', process.cwd().replace(/[^a-z\d]/gi, '-'), `${sid}.jsonl`);
  const of = (o, more) => JSON.stringify({ ...o, sessionId: sid, cwd: process.cwd(), gitBranch: 'HEAD', version: '2.1.358', ...more });
  const lines = past(c).map((l, i) => {
    const base = { uuid: `${id}-${i}`, timestamp: new Date(l.at).toISOString(), remoteSourced: true };
    if (l.cut) return of({ type: 'user', isCompactSummary: true, message: { role: 'user', content: 'This session is being continued from a previous conversation.' }, ...base });
    if (l.steps) return of({ type: 'assistant', message: { id: `m${i}`, role: 'assistant', model: 'claude-sample', content: [{ type: 'tool_use', id: `t${i}`, name: 'TodoWrite', input: { todos: l.steps.map(([content, status]) => ({ content, status, activeForm: content })) } }] }, ...base });
    if (l.midway) return of({ type: 'attachment', attachment: { type: 'queued_command', prompt: l.text, commandMode: 'prompt', origin: { kind: 'human' } }, ...base });
    return of(l.by === 'you' ? { type: 'user', message: { role: 'user', content: l.text }, ...base } : { type: 'assistant', message: { id: `m${i}`, role: 'assistant', model: 'claude-sample', stop_reason: l.more ? 'tool_use' : 'end_turn', content: [{ type: 'text', text: l.text }] }, ...base });
  });
  // After a reply that was cut off, the real tool adds a line with the time of right now that looks like it came from the cloud.
  if (c.lines.at(-1).more) lines.push(of({ type: 'user', isMeta: true, uuid: randomUUID(), remoteSourced: true, timestamp: new Date().toISOString(), message: { role: 'user', content: 'Continue from where you left off.' } }));
  // What the real tool adds by itself when it brings a chat over. It isn't part of the chat.
  lines.push(of({ type: 'user', isMeta: true, uuid: randomUUID(), timestamp: new Date().toISOString(), message: { role: 'user', content: 'This session is being continued from another machine.' } }), of({ type: 'user', uuid: randomUUID(), timestamp: new Date().toISOString(), message: { role: 'user', content: '<command-name>/usage</command-name>' } }));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  if (c.branch) process.stderr.write(`Branch '${c.branch}' wasn't checked out: Command failed with exit code 128\n`);
  print({ type: 'result', subtype: 'success', is_error: false, num_turns: 0, total_cost_usd: 0, session_id: sid, result: 'sample' });
}

async function write(id, args) {
  const text = await readAll(), all = read(), c = all.chats.find((x) => x.id === id), w = world().cloud || {};
  await record('claude', args, text);
  const no = (error) => { print({ ok: false, session_id: id, error }); process.exit(1); };
  if (w.fails) return no(`failed to send message to cloud session ${id}: Unable to connect`);
  if (!c) return no(`Session not found: ${id}`);
  if (locked(c)) return no(refusal(c));
  if (c.archived) return no(`cloud session ${id} is archived and cannot accept new messages`);
  const now = Date.now(), slow = Number(process.env.ACC_FAKE_SPEED ?? 1);
  c.lines.push({ by: 'you', text, at: now + 1500 * slow }, { by: 'claude', text: c.next?.shift() || 'This is the sample version, so I’m not connected to Claude. Once you start the app normally and sign in, my real answer appears here.', at: now + 14_000 * slow });
  save(all);
  print({ ok: true, session_id: id, url: `https://claude.ai/code/${id}` });
}

export async function claude(args) {
  if (signedOut('claude')) { process.stderr.write('Not logged in. Run claude auth login.\n'); process.exit(1); }
  if (args.includes('--cloud')) return write(after(args, '--cloud'), args);
  const id = after(args, '--teleport');
  return id && !id.startsWith('--') ? bring(id, args) : list(args);
}
