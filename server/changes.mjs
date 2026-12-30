// Which files an AI changed in a chat, line by line. That stands in the chat's own record on this computer, which is read when somebody asks.
// Nothing of it is saved in the app, and the changed files themselves are never opened. A record that grew is read on from where it ended last time.
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import zlib from 'node:zlib';
import { HOME, PROVIDERS } from './config.mjs';
import { q } from './db.mjs';
import { guarded } from './repos.mjs';
import { antigravityRoot } from './sources/antigravity.mjs';
import { coworkRoot } from './sources/claude-app.mjs';
import { claudeCodeRoot } from './sources/claude-code.mjs';
import { codexRoot } from './sources/codex.mjs';
import { grokHosted, grokSessions, replay } from './sources/grok.mjs';
import { breathe, named, walk } from './sources/jsonl.mjs';
import { CLOUD, mainFolder } from './store.mjs';

/** So much is shown at most: lines of one change, of one file and of one chat, characters of a line, and files. What's left out is counted. */
const PART = 500, FILE = 3000, ALL = 12_000, WIDE = 400, FILES = 300;
/** A longer line of a record holds a picture or a whole archive, and isn't read. */
const LONGEST = 32 * 1024 * 1024;

const json = (s) => { if (s && typeof s === 'object') return s; try { return JSON.parse(s); } catch { return null; } };
const array = (v) => { const a = json(v); return Array.isArray(a) ? a : []; };
const split = (s) => { const l = String(s ?? '').split('\n').map((x) => x.replace(/\r$/, '')); if (l.at(-1) === '') l.pop(); return l; };

/** Only which files, and when: for the library, which has no use for the lines. */
let light = false;

// ---- Lines ----
// A part of a change: from: the line of the new file it starts at, if that's known. near: the function it's in. lines: each with its sign in front.
const all = (sign, text) => ({ from: 1, lines: split(text).map((l) => sign + l) });
const AROUND = 3;
/** What's different between two texts, with a few lines around it. from: where the texts start in the file, or null if nobody knows. */
export function diff(a, b, from = null) {
  if (light) return a === b ? [] : [{ from, lines: ['+'] }];
  const A = split(a), B = split(b); let top = 0, end = 0;
  while (top < A.length && top < B.length && A[top] === B[top]) top++;
  while (end < A.length - top && end < B.length - top && A.at(-1 - end) === B.at(-1 - end)) end++;
  const x = A.slice(top, A.length - end), y = B.slice(top, B.length - end), n = x.length, m = y.length, mid = [];
  if (n * m > 1_500_000) mid.push(...x.map((l) => `-${l}`), ...y.map((l) => `+${l}`));
  else {
    // The longest run of lines that both have stays, everything else went or came.
    const w = m + 1, best = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i * w + j] = x[i] === y[j] ? best[(i + 1) * w + j + 1] + 1 : Math.max(best[(i + 1) * w + j], best[i * w + j + 1]);
    for (let i = 0, j = 0; i < n || j < m;) {
      if (i < n && j < m && x[i] === y[j]) { mid.push(` ${x[i]}`); i++; j++; } else if (i < n && (j === m || best[(i + 1) * w + j] >= best[i * w + j + 1])) mid.push(`-${x[i++]}`); else mid.push(`+${y[j++]}`);
    }
  }
  const lines = [...A.slice(0, top).map((l) => ` ${l}`), ...mid, ...A.slice(A.length - end).map((l) => ` ${l}`)], spans = [];
  let now = from ?? 1;
  const at = lines.map((l) => (l[0] === '-' ? now : now++));
  lines.forEach((l, i) => { if (l[0] === ' ') return; const span = spans.at(-1); if (span && i - span[1] <= AROUND * 2 + 1) span[1] = i; else spans.push([i, i]); });
  return spans.map(([a, z]) => { const start = Math.max(0, a - AROUND); return { from: from === null ? null : at[start], lines: lines.slice(start, z + AROUND + 1) }; });
}
/** Parts as “diff -u” writes them. */
function unified(text) {
  const parts = [];
  for (const l of split(text)) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(l);
    if (h) parts.push({ from: Math.max(1, +h[1]), near: h[2], lines: [] }); else if (parts.length && l[0] !== '\\') parts.at(-1).lines.push(l || ' ');
  }
  return parts;
}
/** The files in a patch the way Codex writes one. It names the function around a change, but no line numbers. */
function patched(text) {
  const out = []; let f = null, part = null;
  for (const l of split(text)) {
    const h = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(l), to = /^\*\*\* Move to: (.+)$/.exec(l);
    if (h) { f = { path: h[2].trim(), kind: { Add: 'added', Update: 'changed', Delete: 'deleted' }[h[1]], parts: [] }; part = h[1] === 'Add' ? { from: 1, lines: [] } : null; if (part) f.parts.push(part); out.push(f); }
    else if (!f || l.startsWith('*** ')) { if (f && to) { f.was = f.path; f.path = to[1].trim(); } }
    else if (l.startsWith('@@')) f.parts.push(part = { from: null, near: l.slice(2).trim(), lines: [] });
    else if (/^[-+ ]/.test(l) || !l) { if (!part) f.parts.push(part = { from: null, lines: [] }); part.lines.push(l || ' '); }
  }
  for (const c of out) c.parts = c.parts.filter((p) => p.lines.length);
  return out;
}

const pick = (i, ...keys) => { for (const k of keys) if (typeof i?.[k] === 'string') return i[k]; };
/** What a tool was told to change, when its answer doesn't say more: one file with its old and new text, several such pieces, or everything that's in it now. */
function told(i) {
  const file = pick(i, 'file_path', 'notebook_path', 'target_file', 'TargetFile', 'AbsolutePath', 'File', 'path'), many = array(i?.edits ?? i?.ReplacementChunks);
  if (!file) return null;
  const swap = (e) => {
    const old = pick(e, 'old_string', 'old_str', 'old_text', 'TargetContent'), now = pick(e, 'new_string', 'new_str', 'new_text', 'ReplacementContent'), first = +e?.StartLine;
    return old === undefined && now === undefined ? null : { old: old || '', parts: diff(old, now, first > 0 && +e.EndLine - first + 1 === split(old).length ? first : null) };
  };
  const pieces = (many.length ? many : [i]).map(swap).filter(Boolean), text = pick(i, 'content', 'contents', 'file_text', 'CodeContent');
  if (pieces.length) return { path: file, kind: pieces.length === 1 && !pieces[0].old ? 'added' : 'changed', parts: pieces.flatMap((p) => p.parts) };
  return { path: file, kind: 'changed', parts: text === undefined ? [] : [all('+', text)] };
}

// ---- Adding them up ----
const fresh = (cwd) => ({ files: new Map(), queue: [], held: 0, open: new Map(), known: new Set(), cwd, turn: -1, ran: false, helped: false });
const tidy = (l) => { const text = l.slice(1).toWellFormed(), cut = text.length > WIDE; return { t: l[0], text: cut ? `${text.slice(0, WIDE).toWellFormed()}…` : text, ...(cut && { cut }) }; };
const drop = (s, f, c) => { if (!c.parts) return; s.held -= c.held; f.held -= c.held; f.before++; c.parts = null; };
/** Writes down one change. What came first makes room when there's too much. */
function put(s, c, at, cwd = s.cwd) {
  if (!c?.path) return;
  const full = (p) => (path.isAbsolute(p) || !cwd ? path.normalize(p) : path.join(cwd, p)).toWellFormed(), file = full(c.path), was = c.was && full(c.was);
  const count = (sign) => c.parts.reduce((n, p) => n + p.lines.reduce((m, l) => m + (l[0] === sign), 0), 0);
  const one = { kind: c.kind, at: at || null, turn: s.turn, plus: count('+'), minus: count('-'), parts: c.parts.map((p) => ({ from: p.from ?? null, ...(p.near && { near: tidy(` ${p.near}`).text }), lines: p.lines.slice(0, PART).map(tidy), ...(p.lines.length > PART && { cut: p.lines.length - PART }) })) };
  one.held = one.parts.reduce((n, p) => n + p.lines.length, 0);
  if (was && was !== file && s.files.has(was)) { s.files.set(file, s.files.get(was)); s.files.delete(was); }
  const f = s.files.get(file) || { log: [], held: 0, before: 0 };
  s.files.set(file, f); if (was) f.was = path.basename(was);
  f.log.push(one); s.queue.push([f, one]); s.held += one.held; f.held += one.held;
  for (let i = 0; f.held > FILE && i < f.log.length - 1; i++) drop(s, f, f.log[i]);
  while (s.held > ALL && s.queue.length > 1) drop(s, ...s.queue.shift());
}
/** You went back to an earlier message. What came after it is gone from the chat. */
function rewind(s, turn) { for (const [file, f] of s.files) { for (const c of f.log) if (c.turn >= turn) { drop(s, f, c); f.before--; } f.log = f.log.filter((c) => c.turn < turn); if (!f.log.length) s.files.delete(file); } }

// ---- What each tool writes down ----
const claudeEdits = /^(Edit|Write|MultiEdit|NotebookEdit)$/;
/** Claude Code: a step with what should change, and its answer with what did, as a finished comparison. */
function claude(s, d) {
  const content = d.message?.content, answers = Array.isArray(content) ? content.filter((b) => b?.type === 'tool_result') : [];
  for (const b of Array.isArray(content) ? content : []) if (b?.type === 'tool_use' && claudeEdits.test(b.name) && b.input && !s.known.has(b.id)) { s.known.add(b.id); s.open.set(b.id, { ...b.input, name: b.name }); }
  for (const b of answers) {
    const i = s.open.get(b.tool_use_id), said = typeof b.content === 'string' ? b.content : array(b.content).map((x) => x?.text || '').join('\n');
    if (!i) continue;
    s.open.delete(b.tool_use_id);
    const more = answers.length === 1 ? d.toolUseResult : null, r = more && typeof more === 'object' ? more : {};
    if (b.is_error || r.error || /^\s*<tool_use_error>/.test(said) || (typeof more === 'string' && /^Error/.test(more))) continue;
    const c = told(i), known = r.structuredPatch?.length ? r.structuredPatch.map((h) => ({ from: Math.max(1, h.newStart || 1), lines: (h.lines || []).filter((l) => l[0] !== '\\') })) : null;
    if (!c) continue;
    if (i.name === 'NotebookEdit') {
      const cell = json(r.original_file)?.cells?.find((x) => x.id && x.id === i.cell_id), old = i.edit_mode === 'insert' || !cell ? '' : [cell.source].flat().join('');
      Object.assign(c, { kind: 'changed', parts: diff(old, i.edit_mode === 'delete' ? '' : i.new_source) });
    } else if (known) c.parts = known;
    else if (i.name === 'Write' && typeof r.originalFile === 'string') c.parts = diff(r.originalFile, i.content, 1);
    if (i.name === 'Write') c.kind = r.type ? (r.type === 'create' ? 'added' : 'changed') : /created successfully/.test(said) ? 'added' : 'changed'; else if (r.originalFile) c.kind = 'changed';
    if (c.parts.length || r.type !== 'update') put(s, c, Date.parse(d.timestamp)); // the same text once more changes nothing
  }
}

/** The patch in what Codex runs: alone, within a command, or within a small script. */
function patchIn(p) {
  const i = p.type === 'custom_tool_call' ? p.input : json(p.arguments) || p.action || {}, text = typeof i === 'string' ? i : [i.input, i.patch, i.command, i.cmd].flat().filter((x) => typeof x === 'string').join('\n');
  if (!/apply_?patch/i.test(`${p.name} ${text}`)) return null;
  const found = (text.match(/\*\*\* Begin Patch[\s\S]*?\*\*\* End Patch/g) || []).map((m) => (m.includes('\n') ? m : json(`"${m.replace(/\\(['`$])/g, '$1')}"`) || ''));
  return found.length ? { files: found.flatMap(patched), dir: typeof i === 'object' ? i.workdir || i.cwd : null } : null;
}
function worked(p) {
  const o = p.output, text = typeof o === 'string' ? o : Array.isArray(o) ? o.map((x) => x?.text || '').join('\n') : o?.content || '', r = json(text), code = r?.metadata?.exit_code ?? /^(?:Process exited with|Exit) code:? (\d+)/m.exec(text)?.[1];
  if (o?.success === false) return false;
  return /Success\. Updated the following files/.test(text) || (code !== undefined ? +code === 0 : !/verification failed|rejected|aborted|invalid patch|^\s*(error|failed)/im.test(text));
}
/** Codex: the patch it wrote and whether it went through. Newer versions also write down what came of it, with line numbers, and then that counts. */
function codex(s, d) {
  const p = d.payload || {}, at = Date.parse(d.timestamp);
  if (/^(turn_context|session_meta)$/.test(d.type)) { s.cwd = p.cwd || s.cwd; return; }
  if (p.type === 'patch_apply_end') {
    const files = Object.entries(p.changes || {}), names = new Set(files.map(([f]) => path.basename(f)));
    s.known.add(p.call_id); s.open.delete(p.call_id);
    for (const [id, o] of s.open) if (o.files.some((f) => names.has(path.basename(f.was || f.path)))) s.open.delete(id);
    if (p.success === false || /failed|declined/.test(p.status)) return;
    for (const [file, c] of files) {
      const kind = c.type || Object.keys(c)[0], v = c.type ? c : c[kind] || {}, to = v.move_path;
      put(s, kind === 'update' ? { path: to || file, ...(to && { was: file }), kind: 'changed', parts: unified(v.unified_diff) } : { path: file, kind: kind === 'add' ? 'added' : 'deleted', parts: v.content ? [all(kind === 'add' ? '+' : '-', v.content)] : [] }, at);
    }
  } else if (/^(function_call|custom_tool_call|local_shell_call)$/.test(p.type)) {
    const found = !s.known.has(p.call_id) && patchIn(p);
    if (found) s.open.set(p.call_id, found); else if (p.name === 'spawn_agent') s.helped = true; else if (p.type === 'local_shell_call' || /shell|exec/.test(p.name)) s.ran = true;
  } else if (/_output$/.test(p.type) && s.open.has(p.call_id)) {
    const { files, dir } = s.open.get(p.call_id); s.open.delete(p.call_id);
    if (worked(p)) for (const f of files) put(s, f, at, dir ? path.resolve(s.cwd || '/', dir) : s.cwd);
  }
}

/** Grok Build: a step, then how it went. Some steps bring the old and the new text along. */
function grok(s, d) {
  const u = d.params?.update, turn = u?._meta?.promptIndex, id = u?.toolCallId;
  if (u?.sessionUpdate === 'user_message_chunk' && Number.isInteger(turn)) s.turn = turn;
  if (u?.sessionUpdate === 'rewind_marker' && Number.isInteger(u.target_prompt_index)) rewind(s, u.target_prompt_index);
  if (!/^tool_call(_update)?$/.test(u?.sessionUpdate) || !id) return;
  const was = s.open.get(id) || {}, c = { ...was, ...Object.fromEntries(Object.entries(u).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length))) }, name = String(c.tool = u._meta?.['x.ai/tool']?.name || was.tool || c.kind || c.title || '');
  s.open.set(id, c);
  if (c.kind === 'execute' || /command|bash/i.test(name)) s.ran = true;
  if (c.status !== 'completed' && c.status !== 'failed') return;
  s.open.delete(id);
  if (c.status === 'failed') return;
  const at = d.params._meta?.agentTimestampMs || (d.timestamp ? d.timestamp * 1000 : null), i = json(c.rawInput), diffs = array(c.content).filter((x) => x?.type === 'diff' && x.path);
  // Of a piece of a file nobody says where it stands. A whole file starts at its first line.
  for (const x of diffs) { const old = x.oldText ?? '', piece = old && old === pick(i, 'old_string', 'old_str', 'old_text'); put(s, { path: x.path, kind: old ? 'changed' : 'added', parts: old ? diff(old, x.newText, piece ? null : 1) : [all('+', x.newText)] }, at); }
  if (diffs.length) return;
  if (c.kind === 'delete' || /delete/i.test(name)) put(s, { path: pick(i, 'target_file', 'file_path', 'path') || c.locations?.[0]?.path, kind: 'deleted', parts: [] }, at);
  else if (c.kind === 'edit' || /write|edit|replace/i.test(name)) put(s, told(i) || { path: c.locations?.[0]?.path, kind: 'changed', parts: [] }, at);
}

const EDITS = /write|edit|replace/, bare = (v) => (typeof v === 'string' && /^"[\s\S]*"$/.test(v) ? json(v) ?? v : v);
/** Antigravity: its tools in a line of its own words, then a line for how each went, some with a finished comparison. */
function antigravity(s, d) {
  const at = Date.parse(d.created_at), settle = () => { for (const [, c] of s.open) put(s, c, c.at); s.open.clear(); };
  if (d.type === 'PLANNER_RESPONSE' || d.type === 'USER_INPUT') {
    settle();
    array(d.tool_calls).forEach((t, n) => {
      const i = json(t?.args);
      if (/command|bash/.test(t?.name)) s.ran = true;
      if (!i || !EDITS.test(t.name) || /todo/.test(t.name)) return;
      const given = Object.fromEntries(Object.entries(i).map(([k, v]) => [k, bare(v)])), c = told(given);
      if (c) s.open.set((d.step_index ?? 0) + 1 + n, { ...c, at, kind: pick(given, 'CodeContent') !== undefined && String(given.Overwrite) !== 'true' ? 'added' : c.kind });
    });
    return;
  }
  const text = String(d.content || ''), of = s.open.has(d.step_index) ? d.step_index : [...s.open].find(([, c]) => text.includes(c.path))?.[0], c = s.open.get(of);
  if (!c) return;
  s.open.delete(of);
  if (/ERROR|FAIL|CANCEL/.test(`${d.status} ${d.type}`) || /^\s*(?:(?:Created|Completed) At:.*\s+)*(?:Encountered error|Error\b|failed)/i.test(text)) return;
  const found = [...text.matchAll(/\[diff_block_start\]\n?([\s\S]*?)\[diff_block_end\]/g)].flatMap((m) => unified(m[1]));
  put(s, found.length ? { ...c, parts: found } : c, at);
}

// ---- Finding and reading a record ----
const under = (dir) => [`${dir}${path.sep}`.length, `${dir}${path.sep}`], rows = (dir, more, ...args) => named(q(`SELECT path FROM files WHERE substr(path, 1, ?) = ? AND ${more}`).all(...under(dir), ...args).map((r) => r.path)), ends = (dir, end) => rows(dir, 'substr(path, -length(?)) = ?', end, end);
/** What a helper of Claude did stands in a file of its own, next to the chat's. */
const helpers = (files) => files.flatMap((x) => [x, ...walk(path.join(x[0].slice(0, -'.jsonl'.length), 'subagents'), 2, (n) => /^agent-.*\.jsonl$/.test(n))]);
function grokFile(sid) {
  const dirs = (() => { try { return fs.readdirSync(grokSessions()); } catch { return []; } })(), [old] = named(dirs.map((d) => path.join(grokSessions(), d, sid, 'updates.jsonl'))), [now] = named([path.join(grokHosted(), sid, 'meta.json')]);
  return [now && !(old?.[1].mtimeMs > now[1].mtimeMs) ? now : old].filter(Boolean); // a chat is in both when it moved to the new Grok, and the one written last is right
}
/** Codex names its files after the chat, but not always. Once found, it's looked for again only when it moved. */
const spots = new Map();
function codexFile(sid) {
  let found = named([spots.get(sid)].filter(Boolean));
  if (!found.length) found = rows(codexRoot(), "json_valid(state) AND json_extract(state, '$.sid') = ?", sid).slice(0, 1);
  if (found.length) spots.set(sid, found[0][0]);
  return found;
}
/** Is this the answer to a step that's still open? */
const waited = (l, s) => { for (const id of s.open.keys()) if (l.includes(id)) return true; return false; };
/** wants: the lines worth a closer look, by a word in them. whole: this record can also change where it was read before. */
const READ = {
  'claude-code': { files: (c) => helpers(ends(claudeCodeRoot(), `/${c.native_id}.jsonl`)), line: claude, wants: (l, s) => { if (/"name":\s*"Bash"/.test(l)) s.ran = true; return /"name":\s*"(Edit|Write|MultiEdit|NotebookEdit)"/.test(l) || waited(l, s); } },
  codex: { files: (c) => codexFile(c.native_id), line: codex, wants: (l, s) => /"(session_meta|turn_context|patch_apply_end|function_call|custom_tool_call|local_shell_call)"/.test(l) || waited(l, s) },
  grok: { files: (c) => grokFile(c.native_id), line: grok, wants: (l) => /"(tool_call|tool_call_update|rewind_marker|user_message_chunk)"/.test(l) },
  antigravity: { whole: true, files: (c) => { const dir = path.join(antigravityRoot(), 'brain', c.native_id, '.system_generated', 'logs'); return named(['transcript_full.jsonl', 'transcript.jsonl'].map((n) => path.join(dir, n))).slice(0, 1); }, line: antigravity, wants: () => true },
};
READ.cowork = { ...READ['claude-code'], files: (c) => helpers(rows(coworkRoot(), "instr(path, ?) > 0 AND substr(path, -6) = '.jsonl'", `/local_${c.native_id}/`)) };

/** Hands on every whole line from a place on, and returns where the last one ended. A half-written one waits for the next time. */
async function lines(file, from, each, { longest = LONGEST, rest = breathe } = {}) {
  const src = fs.createReadStream(file, { start: from, highWaterMark: 1 << 20 }), stream = file.endsWith('.zst') ? pipeline(src, zlib.createZstdDecompress(), () => {}) : src;
  let held = [], size = 0, at = from;
  for await (const b of stream) {
    let start = 0, i;
    while ((i = b.indexOf(10, start)) >= 0) {
      size += i - start;
      if (size && size <= longest) each(Buffer.concat([...held, b.subarray(start, i)]).toString('utf8'));
      at += size + 1; held = []; size = 0; start = i + 1;
    }
    size += b.length - start;
    if (size > longest) held = []; else if (start < b.length) held.push(b.subarray(start));
    await rest();
  }
  return at;
}
const edits = (id) => !!q("SELECT 1 FROM steps WHERE chat_id = ? AND text LIKE 'Editing%' LIMIT 1").get(id);
/** The last few chats somebody asked about, so a chat that's being written to doesn't start over with every new line. */
const kept = new Map(), KEEP = 5;
async function read(c) {
  const r = READ[c.source], files = r.files(c), was = kept.get(c.id), marks = was?.marks || {};
  if (!files.length) return null;
  const now = new Map(files), news = files.filter(([f, stat]) => marks[f]?.size !== stat.size || marks[f].mtime !== stat.mtimeMs), hosted = files[0][0].endsWith('.json');
  const over = !was || Object.keys(marks).some((f) => !now.has(f)) || news.some(([f, stat]) => marks[f] && (r.whole || hosted || f.endsWith('.zst') || stat.size < marks[f].at));
  const k = over ? { marks: {}, s: fresh(c.cwd) } : was, take = (l) => { if (!r.wants(l, k.s)) return; const d = json(l); if (d) r.line(k.s, d); };
  kept.delete(c.id);
  // The new Grok keeps its chats to itself and plays them back. That takes a program of its own, so it's only asked when it did change files.
  if (hosted && !edits(c.id)) return k.s;
  for (const [f, stat] of over ? files : news) {
    let at = k.marks[f]?.at || 0;
    if (hosted) await replay(c.native_id, c.cwd, (d) => grok(k.s, d)); else at = await lines(f, at, take);
    k.marks[f] = { size: stat.size, mtime: stat.mtimeMs, at };
  }
  kept.set(c.id, k); if (kept.size > KEEP) kept.delete(kept.keys().next().value);
  return k.s;
}
const reading = new Map();
/** Each record is read by one at a time. The page asks for the number and for the lines almost at once. */
async function alone(c) {
  const before = reading.get(c.id), now = (async () => { await before?.catch(() => {}); return read(c); })();
  reading.set(c.id, now);
  try { return await now; } catch (e) { if (e.code !== 'ENOENT') throw e; return null; } finally { if (reading.get(c.id) === now) reading.delete(c.id); }
}

/**
 * For the library, which goes through all chats in the background: which files a chat made, changed or deleted, and when it last did. Nothing of it is kept here.
 * marks: how far each record was read the last time, so that only what's new is read. rest: called between two pieces, so that nothing waits for this.
 * Null if this chat has no record on this computer. all: it was read from the start, so what isn't in the answer isn't in the chat any more.
 */
export async function filesOf(c, marks = {}, rest = breathe) {
  const r = READ[c.source], files = r && /^[\w-]+$/.test(c.native_id) ? r.files(c) : [];
  if (!files.length) return null;
  const s = fresh(c.cwd), next = {}, hosted = files[0][0].endsWith('.json'), whole = r.whole || hosted, take = (d) => { light = true; try { r.line(s, d); } finally { light = false; } };
  const from = (f, stat) => (whole || f.endsWith('.zst') || !(marks[f] <= stat.size) ? 0 : marks[f]);
  if (hosted && !edits(c.id)) return { files: [], marks: {}, all: true };
  for (const [f, stat] of files) {
    const start = from(f, stat), open = s.open.size;
    const end = hosted ? await replay(c.native_id, c.cwd, take) ?? stat.size : start === stat.size ? start : await lines(f, start, (l) => { if (!r.wants(l, s)) return; const d = json(l); if (d) take(d); }, { longest: 4 * 1024 * 1024, rest });
    // A step that's still open is read again next time, together with its answer.
    next[f] = s.open.size > open ? start : end;
  }
  const list = [...s.files].map(([file, f]) => ({ path: file, kind: f.log.at(-1).kind === 'deleted' ? 'deleted' : f.log[0].kind === 'added' ? 'made' : 'changed', at: Math.max(0, ...f.log.map((x) => x.at || 0)) || null }));
  return { files: list, marks: next, all: !files.some(([f, stat]) => from(f, stat)) };
}

// ---- The answer ----
const WHY = { [CLOUD]: 'This chat runs in the cloud, so its changes are in its repository and at claude.ai, not on this computer.', app: 'The app keeps what was said in this chat, but not which lines were changed.' };
const SITE = 'Only chats with a coding AI on this computer say which files were changed.';
const sum = (f, key) => f.log.reduce((n, c) => n + c[key], 0);
const within = (file, dir) => !!dir && file.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
/** there: whether the file still exists. Null in a folder that macOS would ask you about first. */
async function about(file, f, cwd) {
  const home = [cwd, mainFolder(cwd)].find((d) => within(file, d)), dir = path.dirname(file), parts = [];
  let kind = null;
  for (const c of f.log) kind = c.kind === 'deleted' ? 'deleted' : kind === 'deleted' ? 'changed' : kind || c.kind;
  // Helpers work at the same time as the chat, each in a record of its own, so the time decides what comes first.
  for (const c of f.log.toSorted((a, b) => (a.at || 0) - (b.at || 0))) for (const p of c.parts || []) if (p.lines.length) parts.push(p);
  const there = !home ? false : guarded(dir) ? null : await fs.promises.stat(file).then((s) => s.isFile(), () => false);
  return { id: file, path: file, name: path.basename(file), folder: home ? path.relative(home, dir) : within(`${dir}${path.sep}`, HOME) ? `~${dir.slice(HOME.length)}` : dir, kind, ...(f.was && f.was !== path.basename(file) && { was: f.was }), plus: sum(f, 'plus'), minus: sum(f, 'minus'), times: f.log.length, last: Math.max(...f.log.map((c) => c.at || 0)) || null, before: f.before, inside: !!home, there, parts };
}
/**
 * files: in the order they were first changed. before: how many earlier changes of a file aren't shown. more: how many files aren't. note: what this record can't say.
 * count: only how much there is, for the button.
 */
export async function changes(id, { count } = {}) {
  const c = q('SELECT id, source, provider, native_id, cwd FROM chats WHERE id = ?').get(id);
  if (!c) return null;
  const s = READ[c.source] && /^[\w-]+$/.test(c.native_id) ? await alone(c) : null, list = s ? [...s.files] : [];
  if (count) return { count: list.length, plus: list.reduce((n, [, f]) => n + sum(f, 'plus'), 0), minus: list.reduce((n, [, f]) => n + sum(f, 'minus'), 0) };
  if (!s) return { files: [], more: 0, note: READ[c.source] ? `${PROVIDERS[c.provider].name}’s own record of this chat is no longer on this computer.` : WHY[c.source] || SITE };
  const when = (f) => Math.max(0, ...f.log.map((x) => x.at || 0)), newest = list.length > FILES ? new Set(list.toSorted((a, b) => when(b[1]) - when(a[1])).slice(0, FILES).map(([f]) => f)) : null, files = [];
  for (const [file, f] of list) if (!newest || newest.has(file)) files.push(await about(file, f, c.cwd));
  const who = [s.ran && 'a command', s.helped && 'a helper'].filter(Boolean).join(' or ');
  return { files, more: list.length - files.length, note: who ? `Files that ${who} changed aren’t listed here.` : null };
}
