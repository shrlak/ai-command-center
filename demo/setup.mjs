// Builds a complete set of sample data in a temporary folder and points the app at it.
// Nothing of yours is read or changed: the sample sessions are written in the same file formats the real tools use.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sampleCloud } from './cloud.mjs';
import { KEY, startFakeApis } from './fake-apis.mjs';
import { startFakeMailbox } from './fake-mailbox.mjs';
import { available, numbers } from './fakes/system/numbers.mjs';
import { GROK } from './fakes/models.mjs';
import { grokEnd, grokSummary, grokText, grokUser } from './fakes/resume.mjs';
import { LOGGER, NAME as AI, answer } from './fakes/script.mjs';
import things from './things.mjs';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const lines = (list) => list.map((o) => JSON.stringify(o)).join('\n') + '\n';

/** Each run gets its own folder, so two samples open at once don't mix. Folders of runs that have ended are removed. */
const NAME = 'ai-command-center-sample-';
const running = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
function ownFolder() {
  for (const n of fs.readdirSync(os.tmpdir())) {
    const pid = n.startsWith(NAME) && /^\d+$/.test(n.slice(NAME.length)) && Number(n.slice(NAME.length));
    const old = path.join(os.tmpdir(), n);
    if (pid && !running(pid) && fs.existsSync(path.join(old, 'sample-data.txt'))) fs.rmSync(old, { recursive: true, force: true });
  }
  return path.join(os.tmpdir(), NAME + process.pid);
}

export async function prepare({ dir = ownFolder(), live = true } = {}) {
  const marker = path.join(dir, 'sample-data.txt');
  if (fs.existsSync(dir) && !fs.existsSync(marker)) throw new Error(`${dir} exists and isn’t this app’s sample data. Move it, then start the sample again.`);
  fs.rmSync(dir, { recursive: true, force: true });
  write(marker, 'Sample data for AI Command Center. Safe to delete.\n');
  const at = (...p) => path.join(dir, ...p);
  const now = Date.now();
  const apis = await startFakeApis(), mail = live ? await startFakeMailbox() : null;
  Object.assign(process.env, { ACC_DEMO: '1', ...(live && { ACC_PACE: '0.2' }), ACC_HOME: at('home'), CLAUDE_CONFIG_DIR: at('claude'), CODEX_HOME: at('codex'), ACC_CLAUDE_APP_DIR: at('claude-app'), ACC_DOWNLOADS: at('downloads'), ACC_AGY_DIR: at('antigravity'), GROK_HOME: at('grok'), ACC_GITHUB_API: apis.url, ACC_CLOUDFLARE_API: apis.url, ACC_DOI_API: `${apis.url}/doi`, ACC_SYSTEM_TOOLS: path.join(import.meta.dirname, 'fakes', 'system'), ACC_FAKE_SYSTEM: at('system.json'), ACC_FAKE_WORLD: at('world.json') });
  const fake = (n) => path.join(import.meta.dirname, 'fakes', `${n}.mjs`);
  write(at('home', 'settings.json'), JSON.stringify({ name: 'You', githubToken: KEY, cloudflareToken: KEY, ...(mail && { mailbox: { url: mail.url, keys: { app: 'sample', claude: 'sample-address', chatgpt: 'sample-address', gemini: 'sample-address', grok: 'sample-address' }, account: { id: 'acc1', name: 'Sample account' }, at: now } }), binPaths: { claude: fake('claude'), chatgpt: fake('codex'), gemini: fake('agy'), grok: fake('grok') }, plans: { claude: { name: 'Claude Pro', price: null, renewsOn: 4 }, chatgpt: { name: 'ChatGPT Plus', price: null, renewsOn: 18 }, gemini: { name: 'Google AI Pro', price: null, renewsOn: 27 }, grok: { name: 'SuperGrok', price: null, renewsOn: 12 } } }));
  write(at('home', 'claude-limits.json'), JSON.stringify({ at: now - 6 * MIN, rate_limits: { five_hour: { used_percentage: 36, resets_at: Math.floor((now + 2.4 * HOUR) / 1000) }, seven_day: { used_percentage: 19, resets_at: Math.floor((now + 3.2 * DAY) / 1000) } } }));

  // Folders with projects in them: four repositories, two of which have the same name, and one folder without Git
  const logger = at('projects', 'sensor-logger'), site = at('projects', 'robotics-site'), csv = at('projects', 'csv-tools'), notes = at('projects', 'notes'), clubNotes = at('projects', 'club', 'notes');
  write(path.join(logger, 'src', 'logger.c'), LOGGER);
  write(path.join(logger, 'src', 'upload.c'), '#include "retry.h"\n');
  write(path.join(logger, 'src', 'retry.h'), '#pragma once\n#define RETRIES 5\n');
  write(path.join(logger, 'README.md'), '# Sensor logger\n\nLogs pressure at 1 kHz to an SD card.\n');
  write(path.join(site, 'index.html'), '<!doctype html><title>Robotics club</title><h1>Robotics club</h1>\n');
  write(path.join(csv, 'importer.py'), 'def read(path):\n    ...\n');
  write(path.join(notes, 'lab.md'), '# Lab notes\n');
  write(path.join(clubNotes, 'meetings.md'), '# Meetings\n');
  try {
    for (const [d, msgs, name] of [[logger, ['Start the logger', 'Log pressure at 1 kHz'], 'sample/sensor-logger'], [site, ['First version of the site'], 'sample/robotics-site'], [notes, ['First notes'], 'sample/notes'], [clubNotes, ['Minutes of the first meeting'], 'robotics-club/notes']]) {
      const git = (...a) => execFileSync('git', ['-c', 'user.name=Sample', '-c', 'user.email=sample@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: d, stdio: 'ignore' });
      git('init', '-b', 'main');
      git('remote', 'add', 'origin', `https://github.com/${name}.git`);
      for (const m of msgs) { git('add', '-A'); git('commit', '--allow-empty', '-m', m); }
    }
    // What GitHub has of a repository that isn't in any folder here yet.
    const hub = at('github', 'sample', 'csv-tools.git'), git = (...a) => execFileSync('git', ['-c', 'user.name=Sample', '-c', 'user.email=sample@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: hub, stdio: 'ignore' });
    write(path.join(hub, 'merge.py'), 'def merge(files):\n    ...\n');
    git('init', '-b', 'main'); git('add', '-A'); git('commit', '-m', 'Merge files');
    process.env.ACC_GITHUB_GIT = `file://${at('github')}`;
    fs.appendFileSync(path.join(site, 'index.html'), '<p>Next meeting: Thursday</p>\n');
  } catch { /* the sample works without Git */ }

  // Claude Code in the cloud
  process.env.ACC_FAKE_CLOUD = at('cloud.json');
  write(at('cloud.json'), JSON.stringify(live ? sampleCloud(now) : { chats: [] }));

  // Claude Code
  const cc = (cwd, title, start, turns, extra = [], work = []) => {
    const sid = randomUUID();
    let t = start;
    const base = () => ({ sessionId: sid, cwd, gitBranch: 'main', timestamp: iso(t), uuid: randomUUID() }), effort = 'high';
    const out = [{ type: 'ai-title', aiTitle: title, sessionId: sid }];
    /** A file it changed: the step, and the answer of its tool with the finished comparison. from: null for a new file. */
    const edit = ([name, from, ...rows]) => {
      const id = randomUUID(), file = path.join(cwd, name), side = (sign) => rows.filter((l) => l[0] !== sign).map((l) => l.slice(1)).join('\n'), input = from === null ? { file_path: file, content: `${side('-')}\n` } : { file_path: file, old_string: side('+'), new_string: side('-') };
      const patch = from === null ? [] : [{ oldStart: from, oldLines: rows.filter((l) => l[0] !== '+').length, newStart: from, newLines: rows.filter((l) => l[0] !== '-').length, lines: rows }];
      return [{ ...base(), type: 'assistant', effort, message: { id: randomUUID(), role: 'assistant', model: 'claude-opus-9-6', stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name: from === null ? 'Write' : 'Edit', input }] } },
        { ...base(), type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: from === null ? `File created successfully at: ${file}` : `The file ${file} has been updated.` }] }, toolUseResult: { filePath: file, ...(from === null ? { type: 'create', content: input.content } : { oldString: input.old_string, newString: input.new_string }), originalFile: null, structuredPatch: patch } }];
    };
    for (const [i, [who, text]] of turns.entries()) {
      if (i === turns.length - 1) out.push(...work.flatMap(edit));
      out.push(who === 'you' ? { ...base(), type: 'user', message: { role: 'user', content: text } }
        : { ...base(), type: 'assistant', effort, message: { id: randomUUID(), role: 'assistant', model: 'claude-opus-9-6', stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 21000, cache_creation_input_tokens: 14000, cache_read_input_tokens: 90000, output_tokens: 5200 } } });
      t += 3 * MIN;
    }
    const tool = (name, input) => ({ ...base(), type: 'assistant', effort, message: { id: randomUUID(), role: 'assistant', model: 'claude-opus-9-6', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'x', name, input }], usage: { input_tokens: 9000, output_tokens: 1200 } } });
    for (const [name, input] of extra) { out.push(tool(name, input)); t += 20_000; }
    const file = at('claude', 'projects', cwd.replace(/[^\w]/g, '-'), `${sid}.jsonl`);
    write(file, lines(out));
    return { id: `claude-code:${sid}`, chat: [`claude-code:${sid}`, out.findLast((l) => l.type === 'assistant').uuid, turns.at(-1)[1]], file, tool, edit, say: (text) => { t = Date.now(); return { ...base(), timestamp: iso(t), type: 'assistant', effort, message: { id: randomUUID(), role: 'assistant', model: 'claude-opus-9-6', stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 9000, output_tokens: 1200 } } }; }, touch: () => { t = Date.now(); } };
  };
  const todo = (done) => ['TodoWrite', { todos: ['Find where the menu closes', 'Reproduce it on a phone', 'Fix the click target', 'Check every page', 'Write a test'].map((content, i) => ({ content, status: i < done ? 'completed' : 'pending' })) }];
  const working = cc(site, 'Fix the menu that closes too early', now - 7 * MIN, [
    ['you', 'On phones the menu closes before I can tap anything. Please find out why and fix it.'],
    ['ai', 'I can reproduce it. The page listens for any tap to close the menu, and it counts the tap that opened it. I’m changing that now.'],
  ], [todo(3)], [['menu.js', 12, ' const menu = document.querySelector("nav");', ' ', '-document.addEventListener("click", () => close());', '+document.addEventListener("click", (e) => {', '+  if (!menu.contains(e.target)) close();', '+});', ' ', ' function close() {']]);
  const tests = cc(csv, 'Tests for the CSV importer', now - 52 * MIN, [
    ['you', 'Write tests for importer.py. Cover empty files and missing columns.'],
    ['ai', 'I wrote 14 tests and 13 pass. The last one found a real bug: a file with only a header row crashes the importer.\n\nShould I return an empty table for those files, or raise a clear error?'],
  ]);
  const rename = cc(logger, 'Rename the calibration constants', now - 4 * DAY, [
    ['you', 'Rename the calibration constants so the unit is in the name.'],
    ['ai', 'Renamed 9 constants in 4 files, for example `P_GAIN` to `PRESSURE_GAIN_KPA`. The firmware still builds.'],
  ], [], [
    ['src/calibration.h', 4, ' // Pressure sensor', '-#define P_GAIN 2.31f', '-#define P_ZERO 0.482f', '+#define PRESSURE_GAIN_KPA 2.31f', '+#define PRESSURE_ZERO_V 0.482f', ' ', ' // Temperature sensor', '-#define T_GAIN 0.0195f', '+#define TEMPERATURE_GAIN_C 0.0195f'],
    ['src/logger.c', 31, ' static float to_kpa(float volts) {', '-  return (volts - P_ZERO) * P_GAIN;', '+  return (volts - PRESSURE_ZERO_V) * PRESSURE_GAIN_KPA;', ' }'],
    ['src/logger.c', 58, '   if (sample.ready) {', '-    log_value(sample.volts * T_GAIN);', '+    log_value(sample.volts * TEMPERATURE_GAIN_C);', '   }'],
    ['README.md', 3, ' Logs pressure at 1 kHz to an SD card.', '+', '+The calibration is in `src/calibration.h`. Each name ends with its unit.'],
    ['test/test_calibration.c', null, '+#include "calibration.h"', '+#include "unity.h"', '+', '+void test_zero_point(void) {', '+  TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.0f, (0.482f - PRESSURE_ZERO_V) * PRESSURE_GAIN_KPA);', '+}'],
  ]);
  // Claude Code worked on this one in a worktree of its own, which is gone by now.
  const battery = cc(path.join(logger, '.claude', 'worktrees', 'battery'), 'Log the battery voltage too', now - 7 * DAY, [
    ['you', 'Write the battery voltage into the log once a minute.'],
    ['ai', 'Done, in a column of its own. At 3.4 V it also writes a warning, so you can tell a weak battery from a loose cable.'],
  ]);
  const plan = at('home', 'attachments', '5a3e00c1', 'Logger schematic.pdf');
  write(plan, 'Sample file\n');
  const ring = cc(logger, 'Explain the ring buffer', now - 12 * DAY, [
    ['you', `I didn’t write this part. How does the ring buffer work?\n\nAttached files:\n- ${plan}`],
    ['ai', 'It’s a fixed block of memory with two positions, one for writing and one for reading. When the writer reaches the end, it starts at the front again.'],
  ]);
  const minutes = cc(clubNotes, 'Turn the minutes into tasks', now - 3.1 * DAY, [
    ['you', 'Make a task list from the last three meetings, with names.'],
    ['ai', 'I found 11 tasks, and 4 of them have no name yet. The list is in `tasks.md`.'],
  ], [], [['tasks.md', null, '+# Tasks', '+', '+- [ ] Book the workshop for March', '+- [ ] Ask the machine shop about leftover aluminium']]);

  // Cowork keeps its chats in the Claude app's own folder: what a chat is called, and next to it what was said.
  const co = (folder, title, start, turns) => {
    const id = randomUUID(), sid = randomUUID(), dir = at('claude-app', 'local-agent-mode-sessions', 'account', 'space'), cwd = path.join(dir, `local_${id}`, 'outputs');
    write(path.join(dir, `local_${id}.json`), JSON.stringify({ sessionId: `local_${id}`, cliSessionId: sid, title, cwd, userSelectedFolders: folder ? [folder] : [], createdAt: start, lastActivityAt: start + turns.length * 3 * MIN, isArchived: false }));
    write(path.join(dir, `local_${id}`, '.claude', 'projects', cwd.replace(/[^a-z\d]/gi, '-'), `${sid}.jsonl`), lines(turns.map(([who, text], i) => {
      const line = { sessionId: sid, cwd, entrypoint: 'local-agent', timestamp: iso(start + i * 3 * MIN), uuid: randomUUID() };
      return who === 'you' ? { ...line, type: 'user', message: { role: 'user', content: text } } : { ...line, type: 'assistant', message: { id: randomUUID(), role: 'assistant', model: 'claude-opus-9-6', stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 12000, output_tokens: 2100 } } };
    })));
  };
  co(at('Documents', 'Sweat sensor papers'), 'Sort the papers by topic', now - 2.6 * HOUR, [
    ['you', 'There are 41 papers in this folder. Sort them into folders by topic and give each file a readable name.'],
    ['ai', 'All 41 papers are sorted into five folders: materials, sampling, calibration, clinical studies and reviews.\n\nThree papers fit two topics. Should I copy them into both folders?'],
  ]);
  co(null, 'Slides for the lab meeting', now - 3.2 * DAY, [
    ['you', 'Make 6 slides from my notes on the pressure logger. Keep the text short.'],
    ['ai', 'The slides are ready: the problem, the setup, two with results, what I’d change, and next steps.'],
  ]);

  // Codex
  const cx = (cwd, title, start, turns, { busy, archived, patch } = {}) => {
    const sid = randomUUID();
    let t = start;
    const out = [{ timestamp: iso(t), type: 'session_meta', payload: { id: sid, cwd, source: 'cli', git: { branch: 'main' } } }, { timestamp: iso(t), type: 'turn_context', payload: { model: 'gpt-9.6', effort: 'high' } }];
    for (const [who, text] of turns) {
      if (who === 'you') out.push({ timestamp: iso(t), type: 'event_msg', payload: { type: 'task_started' } }, { timestamp: iso(t), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
      else out.push(...(patch ? [{ timestamp: iso(t), type: 'response_item', payload: { type: 'custom_tool_call', status: 'completed', call_id: 'call_1', name: 'apply_patch', input: patch } }, { timestamp: iso(t), type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'call_1', output: 'Exit code: 0\nWall time: 0.1 seconds\nOutput:\nSuccess. Updated the following files:\nM src/upload.c\nA src/retry.h\n' } }] : []), { timestamp: iso(t), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] } }, { timestamp: iso(t), type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 30000, cached_input_tokens: 8000, output_tokens: 3100 } } } }, { timestamp: iso(t), type: 'event_msg', payload: { type: 'task_complete' } });
      t += 4 * MIN;
    }
    if (busy) out.push({ timestamp: iso(t), type: 'event_msg', payload: { type: 'task_started' } });
    out.push({ timestamp: iso(t), type: 'event_msg', payload: { type: 'thread_name_updated', thread_name: title } });
    write(archived ? at('codex', 'archived_sessions', `rollout-${sid}.jsonl`) : at('codex', 'sessions', iso(start).slice(0, 10).replaceAll('-', path.sep), `rollout-${sid}.jsonl`), lines(out));
    return `codex:${sid}`;
  };
  const retry = cx(logger, 'Add retry to the sensor upload', now - 3 * HOUR, [
    ['you', 'Uploads fail when the Wi-Fi drops. Add a retry with a growing delay.'],
    ['ai', 'Added. It tries 5 times and waits 1, 2, 4, 8 and 16 seconds. I opened pull request 14.\n\nDo you want failed uploads kept on the SD card, so they can be sent later?'],
  ], { patch: ['*** Begin Patch', '*** Add File: src/retry.h', '+#pragma once', '+#define RETRIES 5', '+// Waits 1, 2, 4, 8 and 16 seconds.', '+#define RETRY_DELAY_MS(n) (1000u << (n))', '*** Update File: src/upload.c', '@@ bool upload(const char *name) {', '-  return send_file(name);', '+  for (int n = 0; n < RETRIES; n++) {', '+    if (send_file(name)) return true;', '+    HAL_Delay(RETRY_DELAY_MS(n));', '+  }', '+  return false;', ' }', '*** End Patch'].join('\n') });
  const firmware = cx(site, 'Build the firmware on every push', now - 6 * DAY, [
    ['you', 'Set up GitHub Actions so the firmware is built on every push.'],
    ['ai', 'The workflow is in `.github/workflows/build.yml`. The first run passed in 1 minute 40 seconds.'],
  ]);

  cx(logger, 'Unit tests for the filter', now - 9 * DAY, [
    ['you', 'Add unit tests for the low-pass filter.'],
    ['ai', 'Added 6 tests: a constant input, a step, noise, and three edge cases. All pass.'],
  ]);
  const weeks = cx(notes, 'One file for each week', now - 5 * DAY, [
    ['you', 'Split lab.md into one file for each week.'],
    ['ai', 'There are 14 files now, named by the first day of the week. Links between the notes still work.'],
  ]);

  cx(csv, 'Read files with a semicolon', now - 11 * DAY, [
    ['you', 'Some files use a semicolon instead of a comma. Can the importer tell by itself?'],
    ['ai', 'Yes. It now looks at the first line and picks the character that splits it into the most columns.'],
  ], { archived: true });

  // Antigravity
  fs.mkdirSync(at('antigravity'), { recursive: true });
  const agy = new DatabaseSync(at('antigravity', 'conversation_summaries.db'));
  agy.exec("CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, preview TEXT, last_modified_time TEXT, last_user_input_time TEXT, workspace_uris TEXT, not_fully_idle INTEGER, parent_conversation_id TEXT DEFAULT '')");
  const ag = (cwd, title, start, turns) => {
    const id = randomUUID();
    agy.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, 0, ?)').run(id, title, turns[0][1], iso(start + 4 * MIN), iso(start), JSON.stringify([`file://${cwd}`]), '');
    write(at('antigravity', 'brain', id, '.system_generated', 'logs', 'transcript.jsonl'), lines(turns.map(([who, text], i) => ({ step_index: i, type: who === 'you' ? 'USER_INPUT' : 'PLANNER_RESPONSE', ...(who !== 'you' && { model: 'gemini-9-neon-high' }), content: who === 'you' ? `<USER_REQUEST>${text}</USER_REQUEST>` : text, created_at: iso(start + i * 4 * MIN) }))));
  };
  ag(site, 'Photo page for the club', now - 21 * HOUR, [
    ['you', 'Make a photo page that loads fast on phones.'],
    ['ai', 'The page is ready. Photos load as you scroll, and the first view is 180 kB instead of 4 MB.\n\nI need captions for the 6 newest photos. Can you send them?'],
  ]);
  agy.close();

  // Grok Build
  const gr = (cwd, title, start, turns, repo) => {
    const sid = randomUUID(), dir = at('grok', 'sessions', encodeURIComponent(cwd), sid), model = GROK.currentModelId, end = start + turns.length * 2 * MIN;
    write(path.join(dir, 'updates.jsonl'), lines(turns.flatMap(([you, ai], i) => { const t = start + i * 4 * MIN; return [grokUser(sid, you, i, model, t), grokText(sid, ai, t + 2 * MIN), grokEnd(sid, model, { inputTokens: 24000, outputTokens: 3100 }, t + 2 * MIN)]; })));
    write(path.join(dir, 'summary.json'), JSON.stringify(grokSummary(sid, cwd, title, model, start, end, { head_branch: 'main', ...(repo && { git_root_dir: cwd, git_remotes: [`https://github.com/${repo}.git`] }) })));
    return `grok:${sid}`;
  };
  gr(csv, 'Faster import for big files', now - 5.2 * HOUR, [['The import takes 40 seconds for a file with a million rows. Make it faster.', 'It now takes 4 seconds. The importer read the file twice and copied every row. Now it reads once and hands the rows on as they come.\n\nDo your files get bigger than that? Then I’d measure it with 5 million rows as well.']]);
  const find = gr(notes, 'Find the calibration notes', now - 6.2 * DAY, [['Where did I write down the calibration of the second sensor?', 'In `lab.md`, under October 9. The slope is 2.31 mV/kPa, and you noted that the zero point moves when the sensor gets warm.']], 'sample/notes');

  // Exports from the websites
  const gpt = (title, start, turns, more) => {
    const id = randomUUID();
    const mapping = { root: { id: 'root', message: null, parent: null, children: ['m0'] } };
    turns.forEach(([who, text], i) => { mapping[`m${i}`] = { id: `m${i}`, parent: i ? `m${i - 1}` : 'root', children: turns[i + 1] ? [`m${i + 1}`] : [], message: { author: { role: who === 'you' ? 'user' : 'assistant' }, create_time: (start + i * MIN) / 1000, metadata: { model_slug: who === 'you' ? undefined : 'gpt-5-6-thinking' }, content: { content_type: 'text', parts: [text] } } }; });
    return { id, conversation_id: id, title, create_time: start / 1000, update_time: (start + turns.length * MIN) / 1000, current_node: `m${turns.length - 1}`, is_archived: false, mapping, ...more };
  };
  const gpts = [
    gpt('Compare beam cross-sections', now - 2.5 * DAY, [['you', 'Same cross-section area: solid square or thin-walled square tube. Which one bends less, and why?'], ['ai', 'The tube. Bending stiffness depends on the second moment of area, and that counts material by its distance from the middle, squared. The tube puts its material further out, so it’s stiffer for the same weight.\n\nThe limit is wall thickness. If the wall gets too thin, it buckles before it bends.\n\nWhere this comes from: [Second moment of area](https://en.wikipedia.org/wiki/Second_moment_of_area?utm_source=chatgpt.com), [Buckling](https://en.wikipedia.org/wiki/Buckling), and measurements on square tubes in https://doi.org/10.5555/12345678.']]),
    gpt('Four-day trip in spring', now - 9 * DAY, [['you', 'Plan a four-day trip by train. I like museums and hiking.'], ['ai', 'Here’s a plan with two museum days and two hiking days, with no train ride over three hours.']]),
    gpt('Practice questions for statistics', now - 4.2 * DAY, [['you', 'Ask me five questions about confidence intervals, one at a time.'], ['ai', 'Question 1: You measure 25 samples and get a mean of 10.2 with a standard deviation of 1.5. What’s the 95% interval for the mean?']]),
    // Two chats of a project. ChatGPT's export only holds its id.
    gpt('Plan for the soldering workshop', now - 8 * DAY, [['you', 'Plan a two-hour soldering workshop for 12 beginners.'], ['ai', 'I’d do 20 minutes of basics, 70 minutes at the bench in pairs, and 30 minutes to test and repair what everyone built.']], { gizmo_id: 'g-p-5a3e0000000000000000000000000001' }),
    gpt('Shopping list for the workshop', now - 7.5 * DAY, [['you', 'What do we need for 12 people?'], ['ai', 'Six irons, six stands, lead-free solder, 15 practice boards and safety glasses for everyone.']], { gizmo_id: 'g-p-5a3e0000000000000000000000000001' }),
    gpt('Logo ideas for the bike group', now - 15 * DAY, [['you', 'Draw a simple logo with a bike and a bridge.'], ['ai', 'Made 2 images.']], { is_archived: true }),
  ];
  write(at('home', 'import', 'chatgpt-export.json'), JSON.stringify(gpts));
  // Claude's export, in the layout of December 2026: replies are made of parts, and a retry stays in it as a branch.
  const ROOT = '00000000-0000-4000-8000-000000000000', club = randomUUID(), thesis = randomUUID();
  const cl = (title, start, turns, project) => {
    let parent = ROOT;
    return { uuid: randomUUID(), name: title, summary: '', created_at: iso(start), updated_at: iso(start + turns.length * 5 * MIN), ...(project && { project_uuid: project }), chat_messages: turns.map(([who, text], i) => { const uuid = randomUUID(), m = { uuid, parent_message_uuid: parent, sender: who === 'you' ? 'human' : 'assistant', text: '', content: [{ type: 'text', text }], created_at: iso(start + i * 5 * MIN), attachments: [], files: [] }; parent = uuid; return m; }) };
  };
  const claudes = [
    cl('Shorter abstract for the poster', now - 1.6 * DAY, [['you', 'Cut this abstract to 120 words and keep all the numbers.'], ['ai', 'It’s now 118 words with all four numbers. I removed the sentence about earlier work, because the introduction already covers it.']]),
    cl('Outline for the methods chapter', now - 6 * DAY, [['you', 'Suggest an outline for the methods chapter.'], ['ai', 'Five sections: sensor, housing, calibration, test protocol and data analysis. I’d put the calibration curve into the third one.']], thesis),
    cl('Is this sentence too long?', now - 10 * DAY, [['you', 'Read this paragraph and shorten what’s too long.'], ['ai', 'Two sentences had more than 40 words. I split both, and the paragraph lost 18 words.']], thesis),
    { uuid: thesis, name: 'Thesis', description: 'Everything for the thesis on wearable pressure sensors.', prompt_template: 'Keep my wording where you can. Use SI units and short sentences.', docs: ['Style guide of the department.pdf', 'Calibration data.csv', 'Outline.md'].map((filename) => ({ uuid: randomUUID(), filename, content: '', created_at: iso(now - 30 * DAY) })) },
    { uuid: randomUUID(), name: 'Study plan', description: 'Exams and deadlines of this term.', prompt_template: '', docs: [] },
  ];
  write(at('home', 'import', 'claude-export.json'), JSON.stringify(claudes));
  // A newer one waits in Downloads, unpacked by the browser. The app only looks there once you press the button.
  write(at('downloads', 'conversations-000', 'conversations.json'), JSON.stringify([
    cl('Explain heat exchangers', now - 5 * DAY, [['you', 'Explain counter-flow heat exchangers with an everyday example.'], ['ai', 'Think of your nose in winter: the air you breathe out warms the passage, and that warms the air you breathe in. Counter-flow works the same way. Both streams pass each other in opposite directions, so there’s a temperature difference along the whole length.']]),
    cl('Sponsors for the robotics club', now - 8 * DAY, [['you', 'Draft a short email to a local machine shop. We’d like leftover aluminium for the club.'], ['ai', 'Here’s a draft in 90 words. It says who you are, what you’d use, and that you’d put their name on the robot.']], club),
    cl('Compare two bikes for the commute', now - 12 * DAY, [['you', 'Gravel bike or hybrid for 6 km a day, partly on a gravel path?'], ['ai', 'The hybrid, unless you plan longer rides. It costs less, sits more upright, and handles your gravel path well enough with 38 mm tyres.']]),
  ]));
  write(at('downloads', 'conversations-000', 'projects', `${club}.json`), JSON.stringify({ uuid: club, name: 'Robotics club', description: '', prompt_template: '', docs: [] }));
  write(at('downloads', 'syllabus.pdf'), 'Sample file\n');
  write(at('home', 'import', 'gemini-activity.json'), JSON.stringify([
    { header: 'Gemini Apps', title: 'Prompted Summarize three papers on wearable sweat sensors', time: iso(now - 3.4 * DAY), products: ['Gemini Apps'], safeHtmlItem: [{ html: '<p>All three measure sodium and lactate. They differ in how they collect sweat: a patch, a wristband and a thread sewn into a shirt.</p><p>The patch has the largest test group.</p>' }] },
  ]));
  // Grok's export: chats in xAI's own dates, a project, and pictures made with Imagine. A private chat is in there too, and doesn't show up.
  const xai = (t) => ({ $date: { $numberLong: String(Math.round(t)) } }), lab = randomUUID();
  const gk = (title, start, turns, more) => {
    let from = null;
    return { conversation: { id: randomUUID(), title, create_time: iso(start), modify_time: iso(start + turns.length * MIN), temporary: false, starred: false, ...more }, responses: turns.map(([who, message, extra], i) => { const _id = randomUUID(), r = { _id, sender: who === 'you' ? 'human' : 'assistant', message, create_time: xai(start + i * MIN), ...(from && { parent_response_id: from }), ...(who !== 'you' && { model: 'grok-9-6' }), ...extra }; from = _id; return { response: r, share_link: null }; }) };
  };
  write(at('home', 'import', 'prod-grok-backend.json'), JSON.stringify({
    conversations: [
      gk('What people say about e-bike batteries', now - 3.7 * DAY, [['you', 'What do people on X say about e-bike batteries in winter?'], ['ai', 'Most report about a quarter less range below 5 °C. Many keep the battery indoors overnight and put it in right before the ride.<grok:render card_id="c1" card_type="citation_card" type="render_inline_citation"><argument name="citation_id">1</argument></grok:render>', { card_attachments_json: [JSON.stringify({ id: 'c1', cardType: 'citation_card', url: 'https://example.com/ebikes' })] }]]),
      gk('Name for the lab’s newsletter', now - 11 * DAY, [['you', 'Five short names for a lab newsletter about sensors.'], ['ai', 'Pressure Points, The Readout, Signal and Skin, Zero Drift, and Lab Notes. I’d take The Readout.']], { project_id: lab }),
      gk('Private chat', now - 5 * DAY, [['you', 'This stays private.'], ['ai', 'Understood.']], { temporary: true }),
    ],
    projects: [{ id: lab, name: 'Lab newsletter', description: 'Everything for the monthly newsletter.', custom_personality: 'Short and friendly, no buzzwords.' }],
    tasks: [],
    media_posts: [['A bike made of glass, studio light', 'image', 0], ['The same bike rolling through the rain', 'video', 4]].map(([original_prompt, media_type, m]) => { const id = randomUUID(); return { id, original_prompt, media_type, create_time: iso(now - 6.6 * DAY + m * MIN), link: `https://grok.com/imagine/post/${id}` }; }),
  }));
  for (const f of fs.readdirSync(at('home', 'import'))) fs.utimesSync(at('home', 'import', f), new Date(now - DAY), new Date(now - DAY));

  // Group chats, usage and projects go straight into the app's own database.
  const { q, kvSet } = await import('../server/db.mjs');
  // Most of it belongs to a chat, so the weekly review can say which project it went to.
  const n = null, spent = { claude: [n, ring.id, ring.id, n, n, battery.id, battery.id, battery.id, rename.id, rename.id, minutes.id, n, tests.id, working.id], chatgpt: [n, n, n, n, n, firmware, firmware, firmware, weeks, n, n, retry, retry, retry], grok: [n, n, n, n, n, find, find, find, n, n, n, n, n, n] };
  const add = q('INSERT INTO usage (id, provider, source, chat_id, model, ts, input, cached, output) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const shape = { claude: [52, 80, 61, 0, 24, 95, 120, 74, 66, 12, 31, 88, 104, 57], chatgpt: [20, 31, 0, 12, 0, 44, 38, 52, 29, 0, 18, 40, 27, 22], gemini: [11, 0, 16, 9, 0, 21, 14, 30, 12, 6, 0, 25, 19, 9], grok: [0, 0, 7, 12, 0, 9, 22, 15, 0, 8, 13, 17, 6, 11] };
  const noon = new Date(); noon.setHours(0, 5, 0, 0);
  for (const [p, days] of Object.entries(shape)) days.forEach((k, i) => { if (k) add.run(`sample:${p}:${i}`, p, { claude: 'claude-code', chatgpt: 'codex', gemini: 'group-chat', grok: 'grok' }[p], spent[p]?.[i] || null, { claude: 'claude-opus-9-6', chatgpt: 'gpt-9.6', gemini: 'gemini-9-neon-high', grok: 'grok-9.6' }[p], noon.getTime() - (13 - i) * DAY, k * 900, k * 2000, k * 100); });

  // The highest of each limit on the days before, for the weekly review. Once, Claude's five hours were used up.
  const peak = q('INSERT INTO peaks (provider, key, day, resets_at, label, used, at) VALUES (?, ?, ?, ?, ?, ?, ?)'), dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  for (const [p, key, label, len, highs] of [['claude', 'five_hour', '5-hour', 5 * HOUR, [42, 71, 100, 55, 63, 48, 77, 38]], ['claude', 'seven_day', 'Weekly', 7 * DAY, [12, 24, 41, 52, 60, 66, 73, 9]], ['chatgpt', 'codex:300', '5-hour', 5 * HOUR, [28, 0, 46, 35, 0, 64, 51, 22]]]) highs.forEach((used, i) => { const t = noon.getTime() - (i + 1) * DAY + 14 * HOUR; if (used) peak.run(p, key, dayKey(t), t + len / 3, label, used, t); });

  const project = (name, folder, repo, cf = []) => { const id = randomUUID(); q('INSERT INTO projects (id, name, path, repo, cf_account, cf_kind, cf_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, name, folder, repo, cf[0] || null, cf[1] || null, cf[2] || null, now); return id; };
  const loggerId = project('Sensor logger', logger, 'sample/sensor-logger');
  project('Robotics site', site, 'sample/robotics-site', ['acc1', 'pages', 'robotics-site']);

  // Two classes and a lab. Their chats follow from a project, a folder or a word in the title.
  const day = (n, h = 23, m = 59) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h, m).getTime(); }, year = new Date(now), term = `${year.getMonth() < 5 ? 'Spring' : year.getMonth() < 8 ? 'Summer' : 'Fall'} ${year.getFullYear()}`;
  const course = (kind, name, code, color, note, words, projects, folders, calendars, dates) => {
    const id = randomUUID();
    q('INSERT INTO courses (id, kind, name, code, term, note, words, projects, places, calendars, color, archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)').run(id, kind, name, code, term, note, JSON.stringify(words), JSON.stringify(projects), JSON.stringify(folders.map((p) => ({ kind: 'folder', path: p, name: path.basename(p) }))), JSON.stringify(calendars), color, now - 40 * DAY, now);
    for (const [title, at, done] of dates) q('INSERT INTO course_dates (id, course, title, at, done) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), id, title, at, done ? 1 : 0);
    return id;
  };
  course('class', 'Thermodynamics', 'ME 230', 'orange', 'Closed book. One page of notes on both sides is allowed.', ['thermodynamics', 'entropy', 'heat exchangers'], [], [], [], [['Problem set 7', day(-1), 1], ['Problem set 8', day(3)], ['Midterm', day(9, 10, 0)]]);
  course('class', 'Statistics for engineers', 'STAT 210', 'blue', '', ['statistics', 'confidence interval'], [], [csv], [], [['Quiz on intervals', day(1, 9, 30)], ['Project proposal', day(12)]]);
  course('lab', 'Wearable sensor lab', '', 'green', 'Lab meeting every Tuesday. Bring the latest plots.', ['sweat', 'wearable', 'lab meeting'], [loggerId], [notes], [], [['Order new pressure sensors', day(-2)], ['Slides for the lab meeting', day(4, 14, 0)], ['Draft of the poster', day(16)]]);

  const seats = [{ provider: 'claude', role: 'planner', roleName: '', instructions: '', model: '', level: '' }, { provider: 'chatgpt', role: 'builder', roleName: '', instructions: '', model: '', level: '' }, { provider: 'gemini', role: 'critic', roleName: '', instructions: '', model: '', level: '' }];
  const room = (title, start, projectId, messages) => {
    const id = randomUUID();
    let t = start;
    q("INSERT INTO rooms (id, title, project_id, seats, rounds, lead, context_chats, status, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 'claude', '[]', 'idle', ?, ?)").run(id, title, projectId, JSON.stringify(seats), start, start);
    for (const [author, stage, text] of messages) { q("INSERT INTO room_messages (room_id, author, kind, stage, text, status, tokens, created_at, finished_at) VALUES (?, ?, ?, ?, ?, 'done', ?, ?, ?)").run(id, author, stage === 'final' ? 'final' : 'message', stage, text, author === 'you' ? null : 900, t, t + 20_000); t += stage === 'opening' ? 2000 : 40_000; }
    q('UPDATE rooms SET updated_at = ? WHERE id = ?').run(t, id);
    return id;
  };
  const say = (id, step, n = 0) => answer(id, `<conversation>\npressure logger\n${`\n[${AI[id]}]\n`.repeat(n + 1)}\n</conversation>\n\n${{ discussion: 'Reply to the group', opening: 'Give your own first view', final: 'The discussion is over' }[step]}`);
  const roomId = room('The pressure logger drops samples whenever the SD card is slow', now - 24 * MIN, loggerId, [
    ['you', null, 'The pressure logger drops samples whenever the SD card is slow. Find out why, and agree on a fix I can test this week.'],
    ...['claude', 'chatgpt', 'gemini'].map((p) => [p, 'opening', say(p, 'opening')]),
    ...['claude', 'chatgpt', 'gemini'].map((p) => [p, 'discussion', say(p, 'discussion')]),
    ['claude', 'final', say('claude', 'final')],
  ]);
  room('Name ideas for the club newsletter', now - 2.2 * DAY, null, [
    ['you', null, 'We need a name for the robotics club newsletter. Short, not childish.'],
    ['claude', 'opening', 'It goes out monthly and mostly shows builds, so I’d name it after building: **Bench Notes**.'],
    ['chatgpt', 'opening', '**Torque**, **Loose Bolts** or **Bench Notes**. I like Loose Bolts best, because it admits things go wrong.'],
    ['gemini', 'opening', 'Torque is already the name of several magazines, so I’d drop it.'],
    ['chatgpt', 'discussion', 'Fair. Between the other two, Loose Bolts is easier to remember.'],
    ['gemini', 'pass', ''],
    ['claude', 'final', '**Loose Bolts.** It’s short and easy to remember. Bench Notes is the safer second choice if the faculty advisor finds it too informal.'],
  ]);
  kvSet('sample-room', roomId);
  const gptChat = (title) => { const c = gpts.find((x) => x.title === title); return [`chatgpt-export:${c.id}`, c.current_node, c.mapping[c.current_node].message.content.parts[0]]; }, claudeChat = (title) => [`claude-export:${claudes.find((x) => x.name === title).uuid}`];
  const last = q('SELECT id, text FROM room_messages WHERE room_id = ? ORDER BY id DESC LIMIT 1').get(roomId);
  things(q, now, { battery: battery.chat, buffer: ring.chat, minutes: minutes.chat, beam: gptChat('Compare beam cross-sections'), statistics: gptChat('Practice questions for statistics'), workshop: gptChat('Plan for the soldering workshop'), abstract: claudeChat('Shorter abstract for the poster'), methods: claudeChat('Outline for the methods chapter') }, [`room:${roomId}`, last.id, last.text]);

  // The queue: one is done, and three wait for hours that begin a little later, so the sample stays as it is. Then the saved tasks: one with a blank and a follow-up, and one that looks after a folder.
  const from = (h) => { const d = new Date(now + h * HOUR); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }, anyone = { pick: 'most', projectId: null, places: [], contextChats: [] };
  const some = (list, places = []) => ({ seats: seats.filter((s) => list.includes(s.provider)), lead: list[0], mode: null, projectId: null, places, contextChats: [] });
  const line = (title, text, setup, n, more = {}) => q('INSERT INTO queue (id, n, title, text, setup, state, room, provider, created_at, started_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(randomUUID(), n, title, text, JSON.stringify(setup), more.state || 'waiting', more.room || null, more.provider || null, now - 40 * MIN + n * MIN, more.at || null, more.at ? more.at + 5 * MIN : null);
  line('The pressure logger drops samples whenever the SD card is slow', 'The pressure logger drops samples whenever the SD card is slow. Find out why, and agree on a fix I can test this week.', some(['claude', 'chatgpt', 'gemini'], [{ kind: 'folder', path: logger, name: 'Sensor logger' }]), 0, { state: 'done', room: roomId, provider: 'claude', at: now - 24 * MIN });
  line('Check my torsion homework', 'Check my solution for the hollow shaft: outer diameter 40 mm, inner 30 mm, torque 500 Nm. I get 40 MPa. Show each step, and say where I went wrong.', anyone, 1);
  line('Test plan for the slowest SD card', 'Write a test plan for the logger with the slowest SD card we have: what to measure, for how long, and when it counts as passed.', some(['chatgpt', 'claude'], [{ kind: 'folder', path: logger, name: 'Sensor logger' }]), 2);
  line('One page on heat transfer', 'Put conduction, convection and radiation on one page for the exam: the formula, when it applies, and one typical number for each.', anyone, 3);
  kvSet('queue:plan', { paused: false, from: from(3), to: from(11), now: false }); kvSet('queue:told', { at: now, ids: [] });
  const task = (title, text, setup, more = {}) => { const id = randomUUID(); q('INSERT INTO saved (id, title, text, setup, uses, last_at, next, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, title, text, JSON.stringify(setup), more.uses || 0, more.at || null, more.next || null, now - 20 * DAY, now - 20 * DAY); return id; };
  const quiz = task('Quiz me on it', 'Write 10 questions about the attached explanation, from easy to hard. Put the answers at the end.', some(['gemini']), { uses: 3, at: now - 1.9 * DAY });
  task('Explain a topic', 'Explain {topic} for a second-year engineering student, with one worked example and the mistakes people often make.', anyone, { uses: 3, at: now - 2 * DAY, next: quiz });
  const landing = at('measurements'), readings = task('Check new measurements', 'Check the attached readings: gaps, outliers and drift. Name the rows, and say whether the run can be used.', some(['chatgpt']), { uses: 6, at: now - 5 * DAY });
  for (const [name, base] of [['run-01.csv', 101.3], ['run-02.csv', 99.8]]) write(path.join(landing, name), `time_s,pressure_kpa\n${Array.from({ length: 20 }, (_, i) => `${i / 10},${(base + Math.sin(i / 3)).toFixed(2)}`).join('\n')}\n`);
  q("INSERT INTO watches (id, folder, pattern, active, seen, last_at) VALUES (?, ?, '*.csv', 1, ?, ?)").run(readings, landing, JSON.stringify(['run-01.csv', 'run-02.csv']), now - 5 * DAY);

  // The five minutes before the start, so the graphs have a past.
  const { remember } = await import('../server/system.mjs');
  const past = Array.from({ length: 149 }, (_, i) => now - (149 - i) * 2000);
  remember(past.map((t) => { const a = numbers(t - 2000), b = numbers(t); return { at: t, used: (b.app + b.wired + b.compressed) / b.total, pressure: 100 - available(b), level: 'normal', down: (b.down - a.down) / 2, up: (b.up - a.up) / 2 }; }));

  if (process.env.ACC_DEMO_MANY) await (await import('./many.mjs')).default(Number(process.env.ACC_DEMO_MANY), now);

  if (live) {
    // A chat from a phone, arriving through the connector of each website.
    mail.note({ ai: 'claude', chat: 'samplenote1', title: 'Questions for the thermodynamics exam', you: 'Make 10 practice questions on entropy, from easy to hard.', reply: 'Here are 10 questions with short answers. The last three combine entropy with the second law, like last year’s exam.\n\nWant me to quiz you one at a time?', at: now - 95 * MIN });

    // One chat keeps moving, so you can see progress arrive by itself.
    let done = 3;
    const timer = setInterval(() => {
      working.touch();
      done++;
      fs.appendFileSync(working.file, lines(done > 5 ? [working.say('Fixed. The menu now ignores the tap that opened it. I checked all 6 pages and added a test.\n\nShall I commit it?')] : [...(done === 4 ? working.edit(['test/menu.test.js', null, '+// The tap that opens the menu must not close it.', '+test("stays open on the tap that opens it", () => {', '+  tap(button);', '+  expect(menu.open).toBe(true);', '+});']) : []), working.tool(...todo(done))]));
      if (done > 5) clearInterval(timer);
    }, 40_000);
    timer.unref();
    const notes = [
      { status: 'waiting', you: 'Yes, one at a time.', reply: 'Question 1: A gas expands freely into a vacuum. What happens to its temperature, and what happens to its entropy?' },
      { status: 'waiting', you: 'Temperature stays the same for an ideal gas, and entropy goes up.', reply: 'Right, both parts. Question 2: Why can entropy go up here even though no heat flows in?' },
    ];
    const talk = setInterval(() => { const n = notes.shift(); if (!n) return clearInterval(talk); mail.note({ ai: 'claude', chat: 'samplenote1', title: 'Questions for the thermodynamics exam', ...n }); }, 55_000);
    talk.unref();
  }
  return { dir, roomId, mail, close: () => { apis.close(); mail?.close(); } };
}
