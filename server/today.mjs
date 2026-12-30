// Since yesterday: what got done, what waits for you, and what comes next. Everything is read from what's already on this computer, so it costs no usage.
import { GUESTS, PROVIDERS } from './config.mjs';
import { q } from './db.mjs';
import { limitsFor } from './limit-store.mjs';
import { here } from './limits.mjs';
import { failedBuilds, summedUp } from './notices.mjs';
import { dueToday } from './reminders.mjs';
import { finishedSince } from './queue.mjs';
import { listRooms } from './rooms.mjs';
import { listSchedule } from './schedule.mjs';
import { asking, listChats } from './store.mjs';

export const sinceYesterday = (now = Date.now()) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1).getTime(); };
export function today(now = Date.now()) {
  const from = sinceYesterday(now), chats = listChats({ limit: 400 }).chats.filter((c) => c.updatedAt >= from && c.lastRole);
  const waits = (c) => asking.has(c.id) || (c.status === 'waiting' && c.unread), rooms = listRooms().filter((r) => r.updatedAt >= from && r.last);
  const used = Object.fromEntries(q('SELECT provider, SUM(input + output) n, COUNT(*) replies FROM usage WHERE ts >= ? GROUP BY provider').all(from).map((u) => [u.provider, { tokens: u.n, replies: u.replies }]));
  return {
    from,
    waiting: chats.filter(waits),
    working: chats.filter((c) => c.status === 'working' && !waits(c)).length + rooms.filter((r) => r.status === 'running').length,
    done: chats.filter((c) => c.status !== 'working' && !waits(c) && c.lastRole === 'assistant'),
    groups: rooms.filter((r) => r.status !== 'running'),
    builds: failedBuilds().filter((b) => b.at >= from),
    reminders: dueToday(now),
    tasks: listSchedule().filter((t) => t.missedAt >= from || t.waits || (!t.paused && t.nextAt && t.nextAt < now + 36 * 3_600_000)),
    queue: finishedSince(from),
    usage: Object.keys(PROVIDERS).filter((id) => !GUESTS[id] && here(id)).map((id) => ({ id, tokens: 0, replies: 0, ...used[id], limits: limitsFor(id).filter((l) => !l.expired && l.left != null && !l.key.startsWith('other:')).slice(0, 2) })),
  };
}

/** The same in one line, for the daily notice. */
summedUp(() => {
  const t = today(), n = t.done.length + t.groups.length, say = (k, one, many) => (k ? `${k} ${k === 1 ? one : many}` : '');
  return [say(t.waiting.length, 'chat waits for you', 'chats wait for you'), say(n, 'got an answer', 'got answers'), say(t.builds.length, 'build failed', 'builds failed'), say(t.reminders.length, 'reminder for today', 'reminders for today'), say(t.tasks.filter((x) => x.nextAt).length, 'task is coming up', 'tasks are coming up'), say(t.queue.failed, 'queued task didn’t work', 'queued tasks didn’t work')].filter(Boolean).join(', ') || 'Nothing new. You’re all caught up.';
});
