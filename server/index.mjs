import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as again from './again.mjs';
import * as attach from './attach.mjs';
import * as backup from './backup.mjs';
import * as appUpdate from './app-update.mjs';
import * as cards from './cards.mjs';
import { changes } from './changes.mjs';
import { bibFor, sourcesOf } from './cites.mjs';
import { inUse, providerBin } from './cli.mjs';
import { DATA_DIR, IMPORT_DIR, MAY, MEMBERS, PROVIDERS, publicSettings, saveSettings, settings } from './config.mjs';
import * as courses from './courses.mjs';
import { cancelDuet, connectDuet, duetChats, duetSync, forgetDuet, quietDuet, renewDuet, startDuet, thisIsDuet } from './duet.mjs';
import { q } from './db.mjs';
import { listens } from './ears.mjs';
import { emit, subscribe } from './events.mjs';
import * as go from './continue.mjs';
import { chatsByPlace, chatsOf, removed } from './found.mjs';
import { limitNow, limitsFor, mayRun } from './limit-store.mjs';
import * as limits from './limits.mjs';
import { extras } from './extras.mjs';
import { jump } from './jump.mjs';
import { setWatch, startFolders } from './folder-tasks.mjs';
import { lookAgain, startLive, syncState } from './live.mjs';
import * as mail from './mailbox.mjs';
import * as marks from './marks.mjs';
import { setUpSite, site, startSite, turnOffSite, wakeSite } from './site.mjs';
import { busyUntil, lastShown, startNotices } from './notices.mjs';
import { startPhone } from './phone.mjs';
import * as places from './places.mjs';
import { tidyCopies } from './access.mjs';
import * as projects from './projects.mjs';
import * as reminders from './reminders.mjs';
import * as queue from './queue.mjs';
import { startRepos } from './repos.mjs';
import * as rooms from './rooms.mjs';
import * as saved from './saved.mjs';
import { allowFolder, wantCloud } from './sources/claude-cloud.mjs';
import { oldLinks } from './sources/claude-code.mjs';
import { oldRepos } from './sources/codex.mjs';
import * as library from './library.mjs';
import { downloads, lookingState, setLooking } from './sources/downloads.mjs';
import { have, importFile, importHistory, importing, openLinks, remember, result } from './sources/imports.mjs';
import * as schedule from './schedule.mjs';
import { opinionsOn, second } from './second.mjs';
import * as snippets from './snippets.mjs';
import { CLOUD, folderName, getChat, listChats, markChat, readChat } from './store.mjs';
import { systemHistory, systemName, systemNow } from './system.mjs';
import { asText, find as messageOf, listStars, must, withMarks } from './things.mjs';
import { TIMES, startTidy, tidyState, undoTidy } from './tidy.mjs';
import { today } from './today.mjs';
import { week, weekText } from './week.mjs';
import { startToolUpdates, tools, updateTool, updateTools } from './updates.mjs';

const DEMO = !!process.env.ACC_DEMO;
const { withFiles } = attach;
class Bad extends Error {}
const need = (v, message) => { if (!v) throw new Bad(message); return v; };

function usage(days) {
  const ids = Object.keys(PROVIDERS).filter(limits.here);
  const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - (days - 1));
  const list = [];
  const index = {};
  for (let i = 0; i < days; i++) { const d = new Date(from); d.setDate(d.getDate() + i); const key = dayKey(d); index[key] = list.push({ day: key, ...Object.fromEntries(ids.map((id) => [id, 0])) }) - 1; }
  const models = {};
  for (const u of q('SELECT provider, model, source, ts, input, cached, output FROM usage WHERE ts >= ?').all(from.getTime())) {
    const i = index[dayKey(new Date(u.ts))];
    if (i === undefined || !ids.includes(u.provider)) continue;
    list[i][u.provider] += u.input + u.output;
    const k = `${u.provider}|${u.model || ''}|${u.source}`;
    const m = (models[k] ??= { provider: u.provider, model: u.model, source: u.source, input: 0, cached: 0, output: 0, replies: 0 });
    m.input += u.input; m.cached += u.cached; m.output += u.output; m.replies++;
  }
  return { days: list, models: Object.values(models).sort((a, b) => b.input + b.output - a.input - a.output) };
}
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function receiveImport(req) {
  const name = decodeURIComponent(req.headers['x-file-name'] || 'export').replace(/[^\w.\- ()]/g, '_').slice(-120);
  const tmp = path.join(DATA_DIR, `upload-${randomUUID()}`);
  try {
    await new Promise((resolve, reject) => { const w = fs.createWriteStream(tmp, { mode: 0o600 }); req.pipe(w); w.on('finish', resolve); w.on('error', reject); req.on('error', reject); req.on('aborted', () => reject(new Bad('The upload was interrupted.'))); });
    const counts = await importFile(tmp, { name }).catch((e) => { throw new Bad(e.message); });
    remember(path.join(IMPORT_DIR, name), 0, Date.now(), { ...result(counts), at: Date.now() });
    emit('chats');
    return { counts, links: !!counts.links };
  } finally { fs.rmSync(tmp, { force: true }); }
}

/** Shortcuts for the quick question. macOS and other apps leave these alone in most cases. */
const QUICK = ['', 'Alt+Shift+Space', 'Command+Shift+Space', 'Alt+Space', 'Control+Alt+Q'];
function applySettings(b) {
  const patch = {};
  if (typeof b.name === 'string') patch.name = b.name.trim().slice(0, 60);
  for (const k of ['githubToken', 'cloudflareToken']) if (typeof b[k] === 'string') { need(!/\s/.test(b[k].trim()), 'A token has no spaces in it. Copy it again.'); patch[k] = b[k].trim(); }
  for (const group of ['binPaths', 'plans']) if (b[group]) { patch[group] = {}; for (const id of Object.keys(group === 'binPaths' ? MEMBERS : PROVIDERS)) if (b[group][id] !== undefined) patch[group][id] = b[group][id]; }
  for (const p of Object.values(patch.binPaths || {})) need(p === '' || (typeof p === 'string' && fs.existsSync(p)), 'There’s no program at that location.');
  for (const p of Object.values(patch.plans || {})) { need(p.price == null || (typeof p.price === 'number' && p.price >= 0), 'The price has to be a number.'); need(p.renewsOn == null || (Number.isInteger(p.renewsOn) && p.renewsOn >= 1 && p.renewsOn <= 31), 'The renewal day has to be between 1 and 31.'); }
  if (b.ui) {
    need(b.ui.appearance === undefined || ['auto', 'light', 'dark'].includes(b.ui.appearance), 'Unknown appearance.');
    need(b.ui.quick === undefined || QUICK.includes(b.ui.quick), 'Pick one of the shortcuts.');
    patch.ui = Object.fromEntries(['appearance', 'widget', 'widgetTitles', 'widgetMac', 'quick'].filter((k) => b.ui[k] !== undefined).map((k) => [k, k === 'appearance' || k === 'quick' ? b.ui[k] : !!b.ui[k]]));
  }
  if (b.may !== undefined) { need(Object.hasOwn(MAY, b.may), 'Pick what the AIs may do.'); patch.may = b.may; }
  if (b.keep !== undefined) {
    need(b.keep && typeof b.keep === 'object', 'Pick how much to keep for yourself.'); patch.keep = {};
    for (const id of Object.keys(PROVIDERS)) if (b.keep[id] !== undefined) { need(Number.isInteger(b.keep[id]) && b.keep[id] >= 0 && b.keep[id] <= 90, 'You can keep between 0 and 90 percent for yourself.'); patch.keep[id] = b.keep[id]; }
  }
  if (b.extras !== undefined) patch.extras = !!b.extras;
  if (b.autoContinue !== undefined) patch.autoContinue = !!b.autoContinue;
  if (b.tidy !== undefined) { need(TIMES.includes(b.tidy), 'Pick one of the times.'); patch.tidy = b.tidy; }
  if (b.notify) {
    patch.notify = Object.fromEntries(['on', 'replies', 'questions', 'limits', 'github', 'tasks', 'text'].filter((k) => b.notify[k] !== undefined).map((k) => [k, !!b.notify[k]]));
    const time = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
    if (b.notify.weekly !== undefined) { need(b.notify.weekly === '' || /^(sun|mon|tue|wed|thu|fri|sat) ([01]\d|2[0-3]):[0-5]\d$/.test(b.notify.weekly), 'Pick a day and a time.'); patch.notify.weekly = b.notify.weekly; }
    if (b.notify.daily !== undefined) { need(b.notify.daily === '' || time(b.notify.daily), 'Enter a time.'); patch.notify.daily = b.notify.daily; }
    if (b.notify.quiet !== undefined) {
      need(Array.isArray(b.notify.quiet) && b.notify.quiet.length <= 30, 'Those quiet hours can’t be saved.');
      patch.notify.quiet = b.notify.quiet.map((r) => {
        const days = [...new Set(Array.isArray(r?.days) ? r.days : [])].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
        need(days.length, 'Pick at least one day.'); need(time(r.from) && time(r.to), 'Enter a start and an end time.'); need(r.from !== r.to, 'The end has to be at another time than the start.');
        return { days, from: r.from, to: r.to };
      });
    }
  }
  if (b.updates?.auto !== undefined) patch.updates = { auto: !!b.updates.auto };
  if (b.backup) {
    const { folder, every } = b.backup;
    need(every === undefined || [0, 1, 7].includes(every), 'Pick never, daily or weekly.');
    need(folder === undefined || folder === '' || (typeof folder === 'string' && path.isAbsolute(folder) && places.isDir(folder)), 'That folder can’t be found.');
    patch.backup = { ...(every !== undefined && { every }), ...(folder !== undefined && { folder }) };
  }
  saveSettings(patch);
  if ('githubToken' in patch || 'cloudflareToken' in patch) { places.forget(); projects.forget(); }
  emit('settings');
  if ('autoContinue' in patch) again.showAll();
  if ('tidy' in patch) emit('tidy');
}

/** Everything the always-visible widget shows, in one small answer. */
export function live() {
  const chats = listChats({ status: 'working', limit: 40 });
  const groups = rooms.listRooms().filter((r) => r.status === 'running').map((r) => ({ kind: 'group', id: r.id, title: r.title, detail: r.stage || 'Starting', doing: rooms.doing(r.id), providers: rooms.writing(r.id), tasks: null }));
  const limitsNow = Object.fromEntries(Object.keys(PROVIDERS).filter(limits.ringed).map((id) => {
    const l = limitsFor(id).filter((w) => !w.expired && w.left != null);
    const view = (w) => w && { label: w.label, left: w.left, resetsAt: w.resetsAt, checkedAt: w.checkedAt, runsOutAt: w.runsOutAt };
    const short = view(l.find((w) => /hour|minute|daily/i.test(w.label))) || null, long = view(l.find((w) => /week|month/i.test(w.label))) || null;
    return [id, { name: PROVIDERS[id].name, short, long, now: limitNow(short, long) }];
  }));
  return { sessions: [...groups, ...chats.chats.map((c) => ({ kind: 'chat', id: c.id, source: c.source, title: c.title, detail: folderName(c.cwd) || c.project || c.repo?.split('/').pop() || '', doing: go.doing(c.id), providers: [c.source.startsWith('duet-') ? 'duet' : c.provider], tasks: c.tasks }))], working: groups.length + chats.counts.working, waiting: chats.counts.unread, limits: limitsNow, system: systemNow(), update: appUpdate.announced(), ui: publicSettings().ui, awake: queue.awake() };
}

/** Connecting Duet, step by step. How it goes shows in the state. */
const DUET = { connect: connectDuet, cancel: cancelDuet, forget: forgetDuet, that: thisIsDuet, chats: duetChats, quiet: quietDuet };
const provider = (id) => need(Object.hasOwn(MEMBERS, id) && id, 'Unknown AI.');
const room = (id) => need(rooms.getRoom(id), 'This group chat no longer exists.');

const routes = {
  'GET /api/state': () => ({ demo: DEMO, settings: publicSettings(), providers: limits.overview(), guests: limits.guests(), projects: projects.list(), removed: removed(), fromGemini: projects.fromGemini(), roles: rooms.ROLES, setup: rooms.lastSetup(), github: places.githubNow(), cloudflare: { connected: !!publicSettings().hasCloudflareToken }, statusLine: limits.statusLineOn(), imports: importHistory(), notice: lastShown(), counts: listChats({ limit: 0 }).counts }),
  'GET /api/live': () => live(),
  'GET /api/system': () => ({ now: systemNow(), history: systemHistory(), name: systemName }),
  'GET /api/sync': () => syncState(),
  'GET /api/imports': () => ({ downloads: lookingState(), folder: downloads(), links: openLinks(), have: have(), history: importHistory() }),
  'POST /api/cloud/allow': () => { allowFolder(); lookAgain(CLOUD); return {}; },
  'POST /api/cloud/fetch': ({ body }) => { wantCloud(String(body.id), { again: true }); emit('chats'); return {}; },
  'POST /api/downloads': async ({ body }) => { try { await setLooking(!!body.on); } catch (e) { throw new Bad(e.message); } lookAgain('downloads'); return lookingState(); },
  'GET /api/chats': ({ query: s }) => {
    const which = { provider: s.provider, kind: s.kind, status: s.status, search: s.search?.trim(), label: s.label, ready: !!s.ready, limit: Math.min(20_000, +s.limit || 60) };
    // One section for each project. open: the sections that show more than their newest chats, one on each line, and after a tab how many.
    const r = s.by === 'repo' ? chatsByPlace({ ...which, open: new Map((s.open || '').split('\n').map((l) => l.split('\t')).map(([key, n]) => [key, Math.min(20_000, +n || 200)]).slice(s.open === undefined ? 1 : 0)) }) : listChats({ ...which, ...(s.project && (chatsOf(s.project) || { places: [] })), offset: +s.offset || 0 });
    for (const c of r.chats || r.groups.flatMap((g) => g.chats)) { c.again = again.waitingFor('chat', c.id); if (listens(c.id)) c.linked = true; }
    return r;
  },
  'GET /api/chat': ({ query }) => { const d = need(getChat(query.id, { before: query.before ? +query.before : undefined }), 'This chat no longer exists.'); return { ...d, messages: withMarks(d.chat.id, d.messages, opinionsOn(d.chat.id)), ...(!query.before && go.continued(query.id)) }; },
  'GET /api/changes': async ({ query }) => need(await changes(query.id, { count: !!query.count }), 'This chat no longer exists.'),
  'POST /api/chat/say': ({ body }) => go.say(body.id, withFiles(body.text, body.files), { may: body.may, fresh: body.fresh === true }),
  'POST /api/chat/hand': ({ body }) => go.handOver(String(body.id), body.to, body.text),
  'POST /api/chat/may': ({ body }) => { go.allow(body.id, body.may); emit('chats'); return {}; },
  'POST /api/chat/pick': ({ body }) => { go.pick(body.id, body); emit('chats'); return {}; },
  'POST /api/chat/stop': ({ body }) => { go.stop(body.id); return {}; },
  'POST /api/chat/retry': async ({ body }) => { await go.retry(body.id, body.turn); return {}; },
  'POST /api/chat/go-on': async ({ body }) => { await go.goOn(String(body.id)); return {}; },
  'POST /api/chat/drop': ({ body }) => { go.drop(body.id, body.turn); return {}; },
  'POST /api/chat/answer': ({ body }) => { go.answer(body.id, body.ask, body.yes === true); return {}; },
  'POST /api/chat/read': ({ body }) => { if (readChat(String(body.id), body.on === true)) emit('chats'); return {}; },
  'POST /api/chat/mark': ({ body }) => { need(body.name == null || typeof body.name === 'string', 'Write the name as text.'); markChat(body.id, body); if (body.done === true) { again.cancel('chat', body.id); reminders.settle(body.id); } emit('chats'); return {}; },
  // What you do with single chats, groups and answers. A group goes by “room:<its id>”. Whatever is deleted comes back to the app whole, so it can be undone.
  'GET /api/labels': () => marks.listLabels(),
  'POST /api/labels': ({ body }) => marks.saveLabel(body),
  'POST /api/labels/delete': ({ body }) => marks.deleteLabel(body.id),
  'POST /api/labels/restore': ({ body }) => { marks.restoreLabel(body); return {}; },
  'POST /api/labels/set': ({ body }) => { marks.setLabels(body.id, body.labels); return {}; },
  'GET /api/reminders': () => reminders.listReminders(),
  'POST /api/remind': ({ body }) => reminders.remind(body.id, body.at, body.note),
  'POST /api/remind/done': ({ body }) => reminders.doneWith(body.rid),
  'POST /api/remind/delete': ({ body }) => reminders.deleteReminder(body.rid),
  'POST /api/remind/restore': ({ body }) => { reminders.restoreReminder(body.row || body); return {}; },
  'GET /api/stars': ({ query }) => listStars(query),
  'POST /api/star': ({ body }) => { const t = must(body.id); return marks.addStar(t, messageOf(t, body.message), body.note); },
  'POST /api/star/off': ({ body }) => marks.removeStar(body.sid),
  'POST /api/star/restore': ({ body }) => { marks.restoreStar(body.row || body); return {}; },
  'POST /api/star/note': ({ body }) => { marks.noteStar(body.sid, body.note); return {}; },
  'GET /api/snippets': () => snippets.listSnippets(),
  'POST /api/snippets': ({ body }) => snippets.saveSnippet(body),
  'POST /api/snippets/used': ({ body }) => { snippets.usedSnippet(body.id); return {}; },
  'POST /api/snippets/delete': ({ body }) => snippets.deleteSnippet(body.id),
  'POST /api/snippets/restore': ({ body }) => { snippets.restoreSnippet(body.row || body); return {}; },
  'POST /api/second': ({ body }) => second(body.id, body.message, body.provider),
  'GET /api/sources': ({ query }) => sourcesOf(query.id),
  'POST /api/sources/bib': ({ body }) => bibFor(body.dois),
  'GET /api/chat/text': ({ query }) => asText(query.id),
  'GET /api/room/text': ({ query }) => { need(rooms.getRoom(String(query.id).replace(/^room:/, '')), 'This group chat no longer exists.'); return asText(query.id); },
  'GET /api/tidy': ({ query }) => tidyState(query.days === undefined ? undefined : +query.days),
  'POST /api/tidy/undo': ({ body }) => undoTidy(body.at),
  'GET /api/jump': ({ query }) => jump(query.q),
  'GET /api/cards': () => cards.listDecks(),
  'GET /api/cards/deck': ({ query }) => cards.getDeck(query.id),
  'GET /api/cards/export': ({ query }) => cards.exportDeck(query.deck),
  'POST /api/cards/make': ({ body }) => cards.makeCards(body),
  'POST /api/cards/retry': ({ body }) => cards.retryDeck(body.id, body.provider),
  'POST /api/cards/rate': ({ body }) => cards.rateCard(body.id, body.how),
  'POST /api/cards/edit': ({ body }) => cards.editCard(body),
  'POST /api/cards/delete': ({ body }) => cards.deleteCard(body.id),
  'POST /api/cards/restore': ({ body }) => { cards.restoreCard(body.row || body); return {}; },
  'POST /api/decks/rename': ({ body }) => { cards.renameDeck(body.id, body.title); return {}; },
  'POST /api/decks/delete': ({ body }) => cards.deleteDeck(body.id),
  'POST /api/decks/restore': ({ body }) => { cards.restoreDeck(body); return {}; },
  'GET /api/rooms': ({ query }) => rooms.listRooms().filter((r) => !query.label || r.labels.includes(query.label)),
  'GET /api/room': ({ query }) => { const r = room(query.id); return { ...r, messages: withMarks(`room:${r.id}`, r.messages, opinionsOn(`room:${r.id}`)) }; },
  'POST /api/rooms': ({ body }) => ({ id: rooms.createRoom({ ...body, text: withFiles(body.text, body.files) }) }),
  'POST /api/room/say': ({ body }) => { rooms.say(body.id, withFiles(body.text, body.files)); return {}; },
  'POST /api/room/keep': ({ body }) => ({ id: rooms.keepOne(String(body.id), provider(body.provider)) }),
  'POST /api/attach/drop': ({ body }) => { attach.drop(body.path); return {}; },
  'POST /api/busy': ({ body }) => { need(body.until === null || Number.isFinite(body.until), 'Say until when, as a time.'); busyUntil(body.until); return {}; },
  'GET /api/schedule': () => schedule.listSchedule(),
  'POST /api/schedule': ({ body }) => ({ id: schedule.addTask({ ...body, text: withFiles(body.text, body.files) }) }),
  'POST /api/schedule/when': ({ body }) => { schedule.moveTask(body.id, body.when); return {}; },
  'POST /api/schedule/pause': ({ body }) => { schedule.pauseTask(body.id, body.on === true); return {}; },
  'POST /api/schedule/run': ({ body }) => ({ id: schedule.runTask(body.id) }),
  'POST /api/schedule/delete': ({ body }) => { schedule.removeTask(body.id); return {}; },
  'GET /api/queue': () => queue.queueNow(),
  'POST /api/queue': ({ body }) => ({ id: queue.add({ ...body, saved: null, chain: null }) }),
  'POST /api/queue/plan': ({ body }) => { queue.setPlan(body); return {}; },
  'POST /api/queue/now': () => { queue.startNow(); return {}; },
  'POST /api/queue/move': ({ body }) => { queue.move(body.id, body.to); return {}; },
  'POST /api/queue/edit': ({ body }) => { queue.edit(body); return {}; },
  'POST /api/queue/remove': ({ body }) => queue.remove(body.id),
  'POST /api/queue/restore': ({ body }) => ({ id: queue.restore(body.item) }),
  'POST /api/queue/retry': ({ body }) => { queue.retry(body.id); return {}; },
  'POST /api/queue/stop': ({ body }) => { queue.stop(body.id); return {}; },
  'POST /api/queue/clear': () => queue.clear(),
  'GET /api/saved': () => saved.listSaved(),
  'POST /api/saved': ({ body }) => ({ id: saved.save(body) }),
  'POST /api/saved/from': ({ body }) => ({ id: saved.saveFrom(body.room) }),
  'POST /api/saved/run': async ({ body }) => ({ id: await saved.run(body) }),
  'POST /api/saved/queue': ({ body }) => ({ id: saved.enqueue(body) }),
  'POST /api/saved/delete': ({ body }) => saved.remove(body.id),
  'POST /api/saved/restore': ({ body }) => ({ id: saved.restore(body.row, setWatch) }),
  'POST /api/saved/watch': ({ body }) => { setWatch(body); return {}; },
  'GET /api/today': () => today(),
  'POST /api/room/stop': ({ body }) => { rooms.stop(body.id); return {}; },
  'POST /api/room/finish': ({ body }) => { rooms.finish(body.id); return {}; },
  'POST /api/room/retry': ({ body }) => { rooms.retry(body.id, body.messageId); return {}; },
  'POST /api/room/apply': ({ body }) => { rooms.apply(body.id, provider(body.provider)); return {}; },
  'POST /api/room/update': ({ body }) => { rooms.updateRoom(body.id, body); return {}; },
  'POST /api/room/delete': ({ body }) => { rooms.deleteRoom(body.id); return {}; },
  // “Continue now” and “Don't continue”, for a group or a chat that stopped at a limit.
  'POST /api/again/now': ({ body }) => { again.goOn(String(body.kind), String(body.id)); return {}; },
  'POST /api/again/stop': ({ body }) => { again.cancel(String(body.kind), String(body.id)); return {}; },
  // Course pages. What isn't mentioned in a change stays as it is.
  'GET /api/courses': () => courses.courses(),
  'GET /api/course': ({ query: s }) => { const c = courses.course(String(s.id), { search: s.search?.trim(), status: s.status, limit: Math.min(20_000, +s.limit || 60), offset: +s.offset || 0 }); for (const x of [...c.chats, ...c.suggested]) if (x.source) { x.again = again.waitingFor('chat', x.id); if (listens(x.id)) x.linked = true; } return c; },
  'POST /api/courses': ({ body }) => courses.saveCourse(body),
  'POST /api/courses/chat': ({ body }) => courses.decide(body),
  'POST /api/courses/date': ({ body }) => courses.saveDate(body),
  'POST /api/courses/date/delete': ({ body }) => courses.deleteDate(body.id),
  'POST /api/courses/archive': ({ body }) => courses.archive(body.id, body.on === true),
  'POST /api/courses/delete': ({ body }) => courses.deleteCourse(body.id),
  'POST /api/courses/restore': ({ body }) => courses.restoreCourse(body),
  'GET /api/library': ({ query: s }) => library.library({ search: s.search, provider: s.provider, kind: s.kind, project: s.project, course: s.course, type: s.type, limit: Math.min(1000, +s.limit || 60), offset: +s.offset || 0 }),
  'POST /api/library/check': ({ body }) => library.check(body.paths),
  'GET /api/week': ({ query }) => week(query.start === undefined ? undefined : +query.start),
  'GET /api/week/text': ({ query }) => weekText(query.start === undefined ? undefined : +query.start),
  // A backup comes in like an import: its file is the body.
  'GET /api/backup': () => backup.backups(),
  'POST /api/backup/make': ({ body }) => backup.make({ files: body.files !== false }),
  'POST /api/backup/restore': ({ body }) => { need(!backup.running() && !importing(), 'Something else is coming in right now. Wait until that’s done.'); return backup.restore(String(body.token), applySettings); },
  'GET /api/usage': ({ query }) => usage(Math.max(7, Math.min(90, +query.days || 14))),
  'POST /api/projects': ({ body }) => projects.save(body, need),
  'POST /api/project/delete': ({ body }) => projects.remove(String(body.id)),
  'POST /api/project/restore': ({ body }) => projects.restore(String(body.id)),
  'POST /api/project/reload': async ({ body }) => { await projects.reload(body.id); return {}; },
  'GET /api/project': async ({ query }) => need(await projects.view(query.id), 'This project no longer exists.'),
  'GET /api/github/repos': async () => { try { return await places.repos(); } catch (e) { throw new Bad(e.message); } },
  'POST /api/github/issue': async ({ body }) => { try { return await places.createIssue(body); } catch (e) { throw new Bad(e.message); } },
  'GET /api/github': ({ query }) => places.githubStatus(!!query.fresh),
  'GET /api/cloudflare': ({ query }) => places.cloudflare(!!query.fresh),
  'GET /api/extras': ({ query }) => extras({ fresh: !!query.fresh }),
  'POST /api/settings': ({ body }) => { applySettings(body); return publicSettings(); },
  'POST /api/duet': ({ body }) => { need(Object.hasOwn(DUET, body.do) && DUET[body.do], 'Unknown step.')(); return {}; },
  'POST /api/limits/check': async ({ body }) => limits.checkProvider(provider(body.provider), { now: true }),
  'POST /api/limits/claude-now': async () => { try { return await limits.checkClaudeNow(); } catch (e) { throw new Bad(e.message); } },
  'GET /api/mailbox': () => mail.mailbox(),
  'POST /api/mailbox/setup': async ({ body }) => {
    need(typeof body.token === 'string' && body.token.trim() && !/\s/.test(body.token.trim()), 'Paste the token first. It has no spaces in it.');
    need(!body.subdomain || /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(body.subdomain), 'Use 3 to 50 small letters, numbers or hyphens.');
    try { return await mail.setUp({ token: body.token.trim(), account: body.account, subdomain: body.subdomain }); } catch (e) { throw new Bad(e.message); } finally { emit('settings'); }
  },
  'GET /api/updates': () => ({ auto: publicSettings().updates.auto, app: appUpdate.appUpdate(), tools: tools(Object.fromEntries(Object.values(limits.overview()).map((p) => [p.id, p.status.version]))) }),
  // Both take a while. What happens shows up on the page by itself.
  'POST /api/updates/check': () => { appUpdate.checkApp({ asked: true }); updateTools({ all: true, changed: toolChanged }); return {}; },
  'POST /api/updates/download': () => { appUpdate.checkApp({ fetchIt: true }); return {}; },
  'POST /api/updates/restart': ({ body }) => { need(appUpdate.pendingInstall(), 'No new version is ready.'); restartToUpdate(body.on !== false); return {}; },
  'POST /api/mailbox/off': () => { mail.turnOff(); emit('settings'); return {}; },
  'GET /api/duet': () => duetSync(),
  'GET /api/site': () => site(),
  'POST /api/site/setup': async ({ body }) => { need(typeof body.text === 'string' && body.text.trim() && body.text.length < 100_000, 'Paste the last two lines of ChatGPT’s answer, “Address” and “Key”.'); try { return await setUpSite(body.text); } catch (e) { throw new Bad(e.message); } finally { emit('settings'); } },
  'POST /api/site/off': () => { turnOffSite(); emit('settings'); return {}; },
  'POST /api/statusline': ({ body }) => { limits.setStatusLine(!!body.on); emit('settings'); return {}; },
};
// The iPhone comes in through a door of its own, which knows what it may ask for.
Object.assign(routes, startPhone({ answer: (name) => routes[name] }));

function sendPicture(res, p) {
  if (!p) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'content-type': p.type, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'", 'cross-origin-resource-policy': 'same-origin' });
  fs.createReadStream(p.file).pipe(res);
}
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > 5_000_000) throw new Bad('That’s too long to send.'); chunks.push(c); }
  try { return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; } catch { throw new Bad('Unreadable request.'); }
}

export function createServer(port) {
  const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
  return http.createServer(async (req, res) => {
    const json = (code, data) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(JSON.stringify(data)); };
    try {
      // This server can read your chats and start tools, so only the app itself may talk to it.
      if (!hosts.has(req.headers.host)) return json(403, { error: 'Not allowed' });
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (!url.pathname.startsWith('/api/')) return json(404, { error: 'Not found' });
      const origin = req.headers.origin;
      if ((origin && !hosts.has(origin.replace(/^http:\/\//, ''))) || !['same-origin', 'none', undefined].includes(req.headers['sec-fetch-site'])) return json(403, { error: 'Not allowed' });
      if (req.method !== 'GET' && req.headers['x-command-center'] !== '1') return json(403, { error: 'Not allowed' });
      if (url.pathname === '/api/events') { res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' }); res.write(': hello\n\n'); return subscribe(res, url.searchParams.get('view') === 'widget' ? 'widget' : 'main'); }
      if (req.method === 'POST' && url.pathname === '/api/import') return json(200, await receiveImport(req));
      if (req.method === 'POST' && url.pathname === '/api/backup/read') return json(200, await backup.read(req));
      if (req.method === 'POST' && url.pathname === '/api/attach') return json(200, await attach.receive(req, decodeURIComponent(req.headers['x-file-name'] || 'file')));
      if (req.method === 'GET' && url.pathname === '/api/attachment') return sendPicture(res, attach.picture(url.searchParams.get('path')));
      const handler = routes[`${req.method} ${url.pathname}`];
      if (!handler) return json(404, { error: 'Not found' });
      const body = req.method === 'POST' ? await readBody(req) : {};
      json(200, await handler({ query: Object.fromEntries(url.searchParams), body }) ?? {});
    } catch (e) {
      if (!(e instanceof Bad) && e.constructor !== Error) console.error(e);
      if (!res.headersSent) json(400, { error: e.message }); else res.end();
    }
  });
}

export { applySettings };

/** The limit checks remember each tool's version, so they look again. */
const toolChanged = (id) => { if (id === 'claude') renewDuet(); limits.checkProvider(id, { now: true }).catch(() => {}); };
/** A tool that's too old for this app is updated right away. If that didn't help, it gets another try half an hour later. */
const hurried = {};
limits.whenOutdated((id) => {
  if (!settings().updates.auto) return false;
  const now = hurried[id] ??= { at: 0, busy: false };
  if (!now.busy && Date.now() - now.at > 30 * 60_000) { Object.assign(now, { at: Date.now(), busy: true }); updateTool(id).catch(() => {}).finally(() => { now.busy = false; toolChanged(id); }); }
  return now.busy;
});
/** A reply that's being written is never cut off. */
const busy = () => go.working() || rooms.listRooms().some((r) => r.status === 'running') || Object.keys(MEMBERS).some((id) => inUse(providerBin(id)));
export const restartToUpdate = (on) => appUpdate.restart(busy, on).catch((e) => console.error(e));
/** Nobody is asked first, so an import isn't cut off either. And what goes on by itself once a limit has reset comes first: after an
 *  update macOS may ask for folder access again, and with nobody there to answer, that would hold it up. */
export const updateWhileAway = (who) => appUpdate.whileAway(who, () => busy() || importing() || backup.running() || again.waiting().some(mayRun) || queue.busy()).catch((e) => console.error(e));
export const { pendingInstall } = appUpdate;

export function startBackground() {
  limits.mendStatusLine(); startLive(); startRepos(oldRepos, oldLinks).catch((e) => console.error(e)); again.startAgain(); mail.startMailbox(); startSite(); startDuet(); startNotices(); reminders.startReminders(); startTidy(); schedule.startSchedule(); queue.startQueue(); saved.startSaved(); startFolders(); startToolUpdates(toolChanged); appUpdate.startAppUpdates();
  library.startLibrary(); backup.startBackup();
  setTimeout(() => tidyCopies().catch((e) => console.error(e)), 10 * 60_000).unref();
  // Leaving properly also stops the tools that are still working.
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(0));
}
export const wake = () => { mail.wake(); wakeSite(); };
