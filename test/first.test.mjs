// The first start on someone's Mac, and a Mac that has had the app for a while.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { tmp } from './helper.mjs';

const ROOT = path.join(import.meta.dirname, '..');
/** What the AIs may do, as a fresh start of the engine sees it. */
const may = (home, more = '') => execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `const c = await import(${JSON.stringify(path.join(ROOT, 'server', 'config.mjs'))}); ${more} process.stdout.write(c.settings().may);`], { env: { ...process.env, ACC_HOME: home }, encoding: 'utf8' });

test('someone new starts with AIs that stay in the chat’s folder, and that stays until they change it', () => {
  const home = path.join(tmp(), 'new');
  assert.equal(may(home), 'edit');
  fs.writeFileSync(path.join(home, 'data.db'), ''); // the second start: there are chats now
  assert.equal(may(home), 'edit');
  assert.equal(may(home, "c.saveSettings({ may: 'all' });"), 'all');
  assert.equal(may(home), 'all');
});

test('who has had the app before keeps what they had', () => {
  const chats = path.join(tmp(), 'chats'), chosen = path.join(tmp(), 'chosen');
  for (const d of [chats, chosen]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(chats, 'data.db'), '');
  assert.equal(may(chats), 'all'); assert.ok(!fs.existsSync(path.join(chats, 'settings.json')));
  fs.writeFileSync(path.join(chosen, 'settings.json'), JSON.stringify({ name: 'You' }));
  assert.equal(may(chosen), 'all');
});
