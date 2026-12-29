// How fast a plan's limit is being used, from the readings of the last while, and when it would run out at that pace.
import { q } from './db.mjs';

const MIN = 60_000, HOUR = 60 * MIN;
/** Every reading that says something new is kept for two weeks. */
export function keepReading(provider, w, at) {
  if (w.used == null || !w.resetsAt) return;
  const last = q('SELECT at, used FROM readings WHERE provider = ? AND key = ? ORDER BY at DESC LIMIT 1').get(provider, w.key);
  if (last && (last.at >= at || (last.used === w.used && at - last.at < 10 * MIN))) return;
  q('INSERT INTO readings (provider, key, at, used, resets_at) VALUES (?, ?, ?, ?, ?)').run(provider, w.key, at, w.used, w.resetsAt);
  q('DELETE FROM readings WHERE at < ?').run(at - 14 * 24 * HOUR);
}
/**
 * When this window runs out if it goes on like this, or null: too little is known, it lasts until the reset, or nobody is using it now.
 * The pace is that of the last hour for a window of some hours, and of the last day for a longer one.
 */
export function runsOut(provider, key, now = Date.now()) {
  const last = q('SELECT at, used, resets_at FROM readings WHERE provider = ? AND key = ? ORDER BY at DESC LIMIT 1').get(provider, key);
  if (!last || last.resets_at <= now || last.used >= 100) return null;
  // How long the window is, isn't said everywhere. How far away the reset has been tells it well enough.
  const far = q('SELECT MAX(resets_at - at) n FROM readings WHERE provider = ? AND key = ?').get(provider, key).n;
  const long = far > 12 * HOUR, span = long ? 24 * HOUR : HOUR, least = long ? 3 * HOUR : 12 * MIN;
  if (now - last.at > (long ? 6 * HOUR : 25 * MIN)) return null;
  // Only readings of the same window. The time of its reset can move by a few seconds.
  const same = q('SELECT at, used FROM readings WHERE provider = ? AND key = ? AND ABS(resets_at - ?) < ? ORDER BY at').all(provider, key, last.resets_at, 10 * MIN);
  const from = same.findLast((r) => r.at <= last.at - span) || same[0];
  if (last.at - from.at < least || last.used - from.used < 2) return null;
  const at = last.at + ((100 - last.used) / (last.used - from.used)) * (last.at - from.at);
  return at > now && at < last.resets_at - 5 * MIN ? Math.round(at / MIN) * MIN : null;
}
