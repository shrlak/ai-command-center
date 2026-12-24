// A copy of the app that isn't in Applications: what it does when it's opened.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { installed, question, sameApp, welcome } from '../app/home.mjs';
import { APP, makeApp } from './mac.mjs';
import { tmp } from './helper.mjs';

test('from the disk image it offers to move, once for each version', () => {
  assert.equal(welcome({ here: '1.3.0' }), 'ask');
  assert.equal(welcome({ here: '1.3.0', stay: '1.3.0' }), 'stay');
  assert.equal(welcome({ here: '1.4.0', stay: '1.3.0' }), 'ask');
  assert.equal(welcome({ here: '1.10.0', there: '1.9.2' }), 'ask', 'numbers, not letters');
  assert.equal(welcome({ here: '1.10.0', there: '1.9.2', stay: '1.10.0' }), 'stay');
});
test('the same or a newer version in Applications opens instead, but never in circles', () => {
  for (const there of ['1.3.0', '1.3.1', '1.10.0']) { assert.equal(welcome({ here: '1.3.0', there }), 'open'); assert.equal(welcome({ here: '1.3.0', there, stay: '1.3.0' }), 'open'); }
  assert.equal(welcome({ here: '1.3.0', there: '1.3.0', handed: true }), 'stay');
});
test('only the very same app opens without macOS asking again', () => {
  const one = 'a1'.repeat(20), other = 'b2'.repeat(20);
  const said = (hash, at = '/Applications') => `Executable=${at}/${APP}/Contents/MacOS/AI Command Center\nCodeDirectory v=20400 size=510 flags=0x2(adhoc) hashes=10+3 location=embedded\nCandidateCDHash sha256=${one}\nCDHash=${hash}\nSignature=adhoc\nTeamIdentifier=not set\n`;
  assert.equal(sameApp(said(one, '/Volumes/AI Command Center'), said(one)), true);
  assert.equal(sameApp(said(one), said(other)), false, 'the same version, but built another time');
  for (const none of [undefined, '', `${APP}: code object is not signed at all\n`]) { assert.equal(sameApp(said(one), none), false); assert.equal(sameApp(none, none), false); }
});
test('it finds this app and nothing else', () => {
  const dir = tmp(), one = path.join(dir, 'one'), two = path.join(dir, 'two');
  assert.equal(installed([one, two]), null);
  fs.mkdirSync(path.join(one, APP, 'Contents', 'Resources', 'app'), { recursive: true });
  fs.writeFileSync(path.join(one, APP, 'Contents', 'Resources', 'app', 'package.json'), '{"name":"other","version":"9.0.0"}');
  makeApp(path.join(two, APP), '1.2.0');
  assert.deepEqual(installed([one, two]), { path: path.join(two, APP), version: '1.2.0' });
});
test('the question says why, and what happens to an older version', () => {
  const first = question({ here: '1.3.0' }), again = question({ here: '1.3.0', there: '1.2.0' });
  assert.deepEqual([first.message, first.buttons], ['Move AI Command Center to Applications?', ['Move to Applications', 'Not Now']]);
  assert.match(first.detail, /^The app can only update itself from there\. Your chats/);
  assert.equal(again.message, 'Replace version 1.2.0 in Applications with 1.3.0?'); assert.match(again.detail, /goes to the Trash/);
});
