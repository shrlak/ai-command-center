// What a group may open, its free discussion, and the skills of the AIs, used through the app's own pages in a real browser.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NEEDS, browser } from './browser.mjs';
import { SEATS, WORK, app, held, until } from './helper.mjs';

const a = await app();
const { startBackground } = await import('../server/index.mjs'); startBackground();
await until(async () => Object.values((await a.get('state')).providers).every((p) => p.status.models?.length > 1));
await until(async () => Object.values(await a.get('extras')).every((x) => x.at && !x.checking));
const open = await browser(a.port), BIG = { width: 1280, height: 900 };
const fine = async (p) => { assert.deepEqual(p.errors, []); await p.close(); };
const sheet = '.sheet[open]', picked = (p) => p.text(`${sheet} .picked`), room = (id) => a.get(`room?id=${id}`);
const started = async (p) => (await p.until(async () => /^#\/groups\/([0-9a-f-]{36})/.exec(await p.run(() => location.hash)), 'The group never opened'))[1];
const rows = (p) => p.run(() => [...document.querySelectorAll('.sheet[open] .place-group')].map((g) => [g.getAttribute('aria-label'), g.querySelectorAll('.check').length, g.querySelectorAll('input:checked').length]));
const tokens = (p) => p.run(() => [...document.querySelectorAll('.option .chips .token')].map((e) => e.innerText.trim()));

test('you tick folders, repositories and Cloudflare in one list, search it, and take whole parts at once', NEEDS, async () => {
  const p = await open('#/groups/new', BIG); await p.click('Choose', '.option:has(.chips)'); await p.see('Folders on this computer', sheet); await p.until(async () => (await rows(p)).every(([, n]) => n > 1)); assert.equal(await picked(p), 'Nothing selected');
  const [folders, repos, sites] = (await rows(p)).map((r) => r[1]); assert.deepEqual((await rows(p)).map((r) => r[0]), ['Folders on this computer', 'GitHub repositories', 'Cloudflare']);
  await p.click(`Select all ${repos}`, '[aria-label="GitHub repositories"]'); assert.equal(await picked(p), `${repos} selected`); await p.click(`Select all ${sites}`, '[aria-label="Cloudflare"]'); assert.equal(await picked(p), `${repos + sites} selected`);
  await p.click('Select none', '[aria-label="Cloudflare"]'); await p.click('GitHub', '.pills'); assert.deepEqual((await rows(p)).map((r) => r[0]), ['GitHub repositories']); await p.click('Select none', '.place-group'); await p.click('All', '.pills');
  await p.type('Search folders, repositories and Cloudflare', 'upload'); await p.until(async () => (await rows(p)).map((r) => r[0]).join() === 'Cloudflare'); await p.click('upload-api', sheet); await p.run(() => { const s = document.querySelector('.sheet input[type=search]'); s.value = 'zzz'; s.dispatchEvent(new Event('input', { bubbles: true })); }); await p.see('Nothing matches “zzz”.', sheet);
  await p.run(() => { const s = document.querySelector('.sheet input[type=search]'); s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); }); await p.click(/^Sensor logger/, '[aria-label="Folders on this computer"]'); await p.click('sample/csv-tools', '[aria-label="GitHub repositories"]'); assert.equal(await picked(p), '3 selected'); assert.ok(folders > 1);
  await p.click('Save selection'); await p.until(async () => (await tokens(p)).length === 3); await p.click('Remove upload-api'); await p.until(async () => (await tokens(p)).join() === 'Sensor logger,sample/csv-tools');
  // Cancel leaves everything as it was. More than four are summed up.
  await p.click('Change', '.option'); await p.click(`Select all ${folders}`, sheet); await p.click('Cancel', sheet); assert.equal((await tokens(p)).length, 2);
  await p.click('Change', '.option'); await p.click(`Select all ${folders}`, sheet); await p.click('Save selection'); await p.see(/and \d more/, '.option .chips'); await p.click(/^and \d more/, '.option .chips'); await p.see('What may they open?', sheet); await p.click('Cancel', sheet);
  await p.type('What should they work on?', WORK); await p.key('Enter'); const r = await a.idle(await started(p)); assert.equal(r.places.length, folders + 1); assert.deepEqual(r.problems, []); await fine(p);
});
test('Details shows what they can open, and says so if something can’t be', NEEDS, async () => {
  const { id } = await a.post('rooms', { seats: SEATS, lead: 'claude', text: 'Pick a colour.', places: [{ kind: 'folder', path: '/nowhere/at-all' }, { kind: 'cloudflare', account: 'acc1', type: 'worker', name: 'upload-api' }] }); await a.idle(id);
  const p = await open(`#/groups/${id}`, BIG); await p.see('couldn’t be opened, so they go on without it.', '.trouble'); await p.click('Group details'); await p.see('It can’t be found. It may have been moved or renamed.', '.place-list'); await p.see('Cloudflare worker', '.place-list');
  await p.click('Remove at-all', '.inspector'); await p.gone('at-all', '.thread .place-list'); await p.gone('couldn’t be opened', '.thread'); assert.deepEqual((await room(id)).places.map((x) => x.name), ['upload-api']);
  await p.click('Change selection'); await p.click(/^Sensor logger/, sheet); await p.click('Save selection'); await p.see('sensor-logger', '.place-list'); await fine(p);
});
test('they talk freely until you want the final answer, also after you stopped them', NEEDS, async () => {
  process.env.ACC_FAKE_TALK = '99';
  try {
    const p = await open('#/groups/new', BIG); assert.ok(!/round/i.test(await p.text('.thread'))); await p.see('talk for as long as someone has something to add', '.thread');
    await p.type('What should they work on?', WORK); await p.key('Enter'); const id = await started(p); await p.see(/Discussion, [5-9] replies/, '.thread-head'); await p.see('They talk for as long as there’s something to add.', '.talk-bar');
    await held(async () => { await p.click('Get the final answer'); await p.see(/writes the final answer next\./, '.talk-bar'); }); await a.idle(id); await p.see('Final answer', '.messages'); await p.until(() => p.run(() => !document.querySelector('.talk-bar'))); assert.equal((await room(id)).messages.at(-1).stage, 'final');
    await p.type('Message the group', 'And with two cards?'); await p.key('Enter'); await p.see('They talk for', '.talk-bar'); await p.click('Stop the group'); await a.idle(id);
    if ((await room(id)).messages.at(-1).stage !== 'final') { await p.see('Stopped before the final answer.', '.talk-bar'); await p.click('Get the final answer'); await until(async () => (await room(id)).messages.at(-1).stage === 'final'); await a.idle(id); }
    await fine(p);
  } finally { delete process.env.ACC_FAKE_TALK; }
});
// The skills come from the engine after the page is there. So: write a slash, give the menu time to be drawn, and if there was nothing to show yet, empty the box and try again.
const slash = (p, box) => p.until(async () => {
  await p.type(box, '/');
  for (let i = 0; i < 20; i++) { if (/lab-report/.test(await p.text('.mentions').catch(() => ''))) return true; await new Promise((r) => setTimeout(r, 50)); }
  await p.run(() => { const t = document.querySelector('.composer textarea'); t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); }); return false;
});
test('“/” shows the skills of everyone in the group, with the keyboard as well', NEEDS, async () => {
  const p = await open('#/groups/new', BIG); await p.see('To:'); await slash(p, 'What should they work on?');
  for (const s of ['docx', 'imagegen', 'sheets', 'Make and edit images']) await p.see(s, '.mentions'); assert.ok(!/x-search/.test(await p.text('.mentions')), 'Grok isn’t in this group');
  const picked = () => p.run(() => document.querySelector('.mentions [aria-selected="true"] b').innerText), first = await picked(); await p.key('ArrowDown'); await p.until(async () => (await picked()) !== first);
  await p.type('What should they work on?', 'rep'); await p.gone('imagegen', '.mentions'); await p.key('Enter'); assert.equal(await p.run(() => document.querySelector('.composer textarea').value), '/lab-report ');
  await p.type('What should they work on?', 'see a/b '); assert.equal(await p.run(() => !!document.querySelector('.mentions')), false, 'a slash inside a word isn’t a skill'); await fine(p);
  const chat = (await a.get('chats?limit=200')).chats.find((c) => c.title === 'Tests for the CSV importer'), q = await open(`#/chats/${encodeURIComponent(chat.id)}`, BIG); await q.see('Tests for the CSV importer'); await slash(q, 'Message Claude'); assert.ok(!/imagegen/.test(await q.text('.mentions'))); await fine(q);
});
test('Settings lists what each AI has, and one switch turns it all off', NEEDS, async () => {
  const p = await open('#/settings/skills', BIG); for (const x of ['Skills and connectors', 'Google Drive', 'Gmail', 'Sign in first', '3 skills', 'The connectors at grok.com work only there.']) await p.see(x, 'main');
  await p.click('3 skills', 'main'); await p.see('/lab-report', '.skill-list'); await p.click('Check again', 'main'); await p.until(() => p.run(() => [...document.querySelectorAll('main .button')].some((b) => b.innerText === 'Check again' && !b.disabled)));
  await p.click('Use skills and connectors', 'main'); await until(async () => (await a.get('state')).settings.extras === false); await p.go('#/groups/new'); await p.see('To:'); await p.type('What should they work on?', '/'); await p.until(() => p.run(() => !document.querySelector('.mentions')), 'The menu is still there');
  await a.post('settings', { extras: true, may: 'edit' }); await p.go('#/settings/skills'); await p.see('allow everything under AIs', 'main'); await a.post('settings', { may: 'all' }); await fine(p);
});
test('in a narrow window the list, the menu and the details stay inside it', NEEDS, async () => {
  const p = await open('#/groups/new', { width: 375, height: 780 }), inside = (s) => p.run((s) => [...document.querySelectorAll(s)].every((e) => { const r = e.getBoundingClientRect(); return !r.width || (r.left >= -1 && r.right <= innerWidth + 1); }) && document.documentElement.scrollWidth <= innerWidth, s);
  await p.click('Choose', '.option:has(.chips)'); await p.see('Cloudflare', sheet); await p.until(async () => (await rows(p)).every(([, n]) => n > 1)); assert.ok(await inside('.sheet[open], .sheet[open] .row, .sheet[open] .pill, .sheet[open] footer .button')); const n = (await rows(p))[0][1]; await p.click(`Select all ${n}`, sheet); await p.click('Save selection'); await p.see(/more/, '.option .chips'); assert.ok(await inside('.option, .option .token, .composer')); await fine(p);
});
