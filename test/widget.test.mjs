import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { moved, point, range, settled } from '../app/place.mjs';

const size = { width: 26, height: 174 }, screen = { x: 0, y: 25, width: 1440, height: 875 }, second = { x: 1440, y: 0, width: 1920, height: 1080 };
const start = { x: 1, y: .5 };

test('the strip starts at the right edge, halfway down, on every display', () => {
  assert.deepEqual(point(start, range(size, screen)), { x: 1440 - 6 - 13, y: 463 });
  assert.deepEqual(point(start, range(size, second)), { x: 3360 - 6 - 13, y: 540 });
});
test('it can’t be dragged off the screen', () => {
  const r = range(size, screen);
  assert.deepEqual(point(moved(start, r, 900, -5000), r), { x: 1421, y: 25 + 6 + 87 });
  assert.deepEqual(point(moved(start, r, -5000, 5000), r), { x: 19, y: 900 - 6 - 87 });
  const tiny = range(size, { x: 0, y: 0, width: 640, height: 300 });
  assert.ok(Number.isFinite(point(moved(start, tiny, 5, 5), tiny).y), 'a screen lower than the strip');
});
test('near an edge it settles there, and anywhere else it stays', () => {
  const r = range(size, screen);
  assert.equal(settled(moved(start, r, -40, 0), r).x, 1);
  assert.equal(settled(moved(start, r, -1340, 0), r).x, 0);
  const free = moved(start, r, -500, 90);
  assert.deepEqual(settled(free, r), free);
  assert.equal(settled(moved(start, r, 0, 9), r).y, .5, 'halfway down is easy to find again');
});
test('what moves for as long as an AI works does so in steps, or the app would keep the processor busy all day', () => {
  const css = ['base', 'app', 'chat', 'widget'].map((f) => fs.readFileSync(new URL(`../web/css/${f}.css`, import.meta.url), 'utf8')).join('\n');
  const endless = [...css.matchAll(/animation: ([\w-]+) ([^;}]*)infinite/g)], brief = ['spin', 'orbit .9s', 'breathe']; // shown for a moment, while something loads
  assert.deepEqual(endless.filter(([, name, how]) => !how.includes('steps(') && !brief.some((b) => `${name} ${how}`.startsWith(b))).map((m) => m[0]), []);
  assert.deepEqual(['orbit', 'dot', 'pulse'].filter((n) => !endless.some((m) => m[1] === n)), []);
  // Hidden with opacity alone, the closed card would still be drawn.
  for (const card of ['.island-large', '.strip-card']) assert.match(css, new RegExp(`\\n\\${card} \\{[^}]*visibility: hidden`));
});
