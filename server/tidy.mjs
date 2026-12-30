// Chats nobody has touched for a while go to Done by themselves, if you want that. Nothing is deleted, each round can be taken back, and a chat you brought back is left alone for as long again.
import { waiting } from './again.mjs';
import { settings } from './config.mjs';
import { kvGet, kvSet, q, tx } from './db.mjs';
import { emit } from './events.mjs';
import { CLOUD, asking, atWork, front, present } from './store.mjs';

const PACE = Number(process.env.ACC_PACE) || 1, MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, LAST = 'tidy:last';
export const TIMES = [0, 14, 30, 90];

/** Which chats would go now. What you marked in any way stays, and so does what's still going on. */
export function quietFor(days, now = Date.now()) {
  if (!days) return [];
  const waits = new Set(waiting().filter((w) => w.kind === 'chat').map((w) => w.id));
  return q(`SELECT * FROM chats WHERE updated_at IS NOT NULL AND MAX(updated_at, COALESCE(kept_at, 0)) < ? AND (done_at IS NULL OR done_at < updated_at) AND COALESCE(pinned, 0) = 0 AND (message_count > 0 OR source = '${CLOUD}')
    AND NOT EXISTS (SELECT 1 FROM chat_labels WHERE chat_id = chats.id) AND NOT EXISTS (SELECT 1 FROM stars WHERE chat = chats.id) AND NOT EXISTS (SELECT 1 FROM reminders WHERE chat = chats.id AND done_at IS NULL)`).all(now - days * DAY)
    .filter((c) => !waits.has(c.id) && !atWork.has(c.id) && !asking.has(c.id) && !front(c.id) && !present(c).unread).map((c) => c.id);
}
export function tidyUp(now = Date.now()) {
  const ids = quietFor(settings().tidy, now);
  if (!ids.length) return 0;
  tx(() => { for (const id of ids) q('UPDATE chats SET done_at = ?, tidied = ? WHERE id = ?').run(now, now, id); kvSet(LAST, { at: now, count: ids.length }); });
  emit('chats'); emit('tidy');
  return ids.length;
}
/** Brings back everything of one round, except what you've moved yourself since. */
export function undoTidy(at) {
  if (!Number.isFinite(at)) throw new Error('Say which round to take back.');
  const count = q('UPDATE chats SET done_at = NULL, tidied = NULL, kept_at = ? WHERE tidied = ? AND done_at = tidied').run(Date.now(), at).changes;
  if (kvGet(LAST)?.at === at) kvSet(LAST, null);
  emit('chats'); emit('tidy');
  return { count };
}

let looked = Date.now() - HOUR * PACE + 2 * MIN * PACE; // the first look comes two minutes after the start
/** next: when it looks again, and how many chats would go. days: to see that before you switch it on. */
export function tidyState(days = settings().tidy) {
  if (!TIMES.includes(days)) throw new Error('Pick one of the times.');
  return { days: settings().tidy, next: days ? { at: settings().tidy ? Math.max(Date.now(), looked + HOUR * PACE) : null, count: quietFor(days).length } : null, last: kvGet(LAST) };
}
export function startTidy() { setInterval(() => { if (Date.now() - looked < HOUR * PACE) return; looked = Date.now(); try { tidyUp(looked); } catch (e) { console.error(e); } }, MIN * PACE).unref(); }
