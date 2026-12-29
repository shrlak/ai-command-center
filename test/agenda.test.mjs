// Quiet while something in your calendar goes on: the Mac app says only until when. And a question about a passage from another app.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SEATS, app, until } from './helper.mjs';

process.env.ACC_PACE = '0.02';

const a = await app();
const { startBackground } = await import('../server/index.mjs');
const { listen } = await import('../server/events.mjs');
const { notify, quietNow } = await import('../server/notices.mjs');
startBackground();
const news = []; listen((t, d) => { if (t === 'notice') news.push(d); });
const HOUR = 3_600_000, later = (ms) => new Promise((r) => setTimeout(r, ms)), summary = () => news.filter((n) => n.id === 'quiet');
const some = () => { notify('replies', { id: 'x', title: 'x' }); notify('replies', { id: 'y', title: 'y' }, 'groups'); notify('questions', { id: 'z', title: 'z' }); };

test('busy: nothing comes, and one summary once the event is over', async () => {
  await a.post('busy', { until: Date.now() + HOUR }); some();
  await later(900); assert.deepEqual(news, [], 'also no summary while it goes on'); assert.equal(quietNow(), false, 'your own quiet hours are something else');
  await a.post('busy', { until: null }); await until(() => summary().length); await later(900);
  assert.equal(summary().length, 1, 'one'); assert.equal(news.length, 1, 'and nothing else'); assert.equal(news[0].body, '1 new reply, 1 group is done, 1 question for you');
  notify('replies', { id: 'x', title: 'x' }); assert.equal(news.at(-1).id, 'x', 'afterwards they come as always');
});

test('busy: it ends by itself, also when the app says nothing anymore', async () => {
  news.length = 0; await a.post('busy', { until: Date.now() + 1500 }); some(); assert.deepEqual(news, []);
  await until(() => summary().length); assert.equal(news.length, 1);
  news.length = 0; await a.post('busy', { until: Date.now() - HOUR }); notify('replies', { id: 'x', title: 'x' }); assert.equal(news.length, 1, 'what’s over counts for nothing');
});

test('busy: an event inside quiet hours doesn’t end them, and the other way round', async () => {
  news.length = 0; const hm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, days = [0, 1, 2, 3, 4, 5, 6];
  await a.post('settings', { notify: { quiet: [{ days, from: hm(new Date(Date.now() - 2 * HOUR)), to: hm(new Date(Date.now() + 2 * HOUR)) }] } });
  await a.post('busy', { until: Date.now() + HOUR }); some(); await a.post('busy', { until: null }); await later(900); assert.deepEqual(news, []);
  await a.post('busy', { until: Date.now() + HOUR }); await a.post('settings', { notify: { quiet: [] } }); await later(900); assert.deepEqual(news, []);
  await a.post('busy', { until: null }); await until(() => summary().length); assert.equal(news.length, 1);
});

test('busy: only a time is taken', async () => {
  for (const bad of [{}, { until: 'tonight' }, { until: true }, { title: 'Church' }]) await assert.rejects(a.post('busy', bad), /as a time/);
});

test('a passage you quote above your question isn’t the title', async () => {
  const title = async (text) => { const { id } = await a.post('rooms', { seats: SEATS.slice(0, 1), places: [], text, one: true }); return (await a.idle(id)).title; };
  assert.equal(await title('> Entropy never decreases\n> in a closed system.\n\nWhy is that so?'), 'Why is that so?');
  assert.match(await title('> Only a passage'), /Only a passage/);
  assert.match(await title('Is 3 > 2?\n\nYes or no'), /^Is 3 > 2\?/);
});
