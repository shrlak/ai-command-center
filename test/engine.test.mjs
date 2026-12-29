// The engine the way the Mac app starts it: a process of its own that writes and reads lines of JSON.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { after, test } from 'node:test';
import { freePort, until } from './helper.mjs';

test('the engine says where it listens and what goes on, does what the app tells it, and ends with it', async () => {
  const first = await freePort(), child = spawn(process.execPath, ['--no-warnings', 'app/server.mjs'], { cwd: path.join(import.meta.dirname, '..'), env: { ...process.env, ACC_DEMO_APP: '1', ACC_PORT: String(first) }, stdio: ['pipe', 'pipe', 'inherit'] });
  const got = [], other = [], end = new Promise((r) => child.on('exit', (code) => r(code))); after(() => child.kill());
  createInterface({ input: child.stdout }).on('line', (l) => { try { got.push(JSON.parse(l)); } catch { other.push(l); } });
  const say = (m) => child.stdin.write(`${typeof m === 'string' ? m : JSON.stringify(m)}\n`);
  const { port } = await until(() => got[0], 30_000); assert.ok(port >= first && port < first + 30);
  await until(() => got.some((m) => m.live)); assert.ok('update' in got.find((m) => m.live));
  const api = async (p, body) => (await fetch(`http://127.0.0.1:${port}/api/${p}`, body && { method: 'POST', headers: { 'x-command-center': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  // A line that makes no sense is left out, and what comes after it counts.
  say('not JSON'); say({ path: '' }); await until(() => got.at(-1).live?.sessions.length === 2, 30_000);
  say({ settings: { ui: { widgetMac: false } } }); await until(() => got.at(-1).live?.ui.widgetMac === false); assert.equal((await api('state')).settings.ui.widgetMac, false);
  // A notification goes to the app, and the app says what became of it.
  const { chats } = await api('chats?limit=200'), c = chats.find((x) => x.title === 'Turn the minutes into tasks'); await api('chat/say', { id: c.id, text: 'Go on, please.' });
  const { notice } = await until(() => got.find((m) => m.notice), 30_000); assert.ok(notice.title && notice.body && notice.to.startsWith('#/chats/'), JSON.stringify(notice));
  say({ noticed: 'Notifications are off for this app.' }); await until(async () => (await api('state')).notice?.why === 'Notifications are off for this app.');
  assert.deepEqual(other, [], 'nothing but JSON'); child.stdin.end(); assert.equal(await end, 0);
});
