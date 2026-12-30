// Which AI has the most left right now, and whether that's enough for work that starts by itself. The share you keep for yourself (settings.keep) stays out of its reach:
// it counts for the queue, scheduled work, folder tasks and follow-ups, never for what you start or go on with yourself.
import { MEMBERS, PROVIDERS, settings } from './config.mjs';
import { limitNow, limitsFor } from './limit-store.mjs';
import { checkProvider, overview } from './limits.mjs';

const MIN = 60_000;
/** Duet uses your Claude plan. */
const planOf = (p) => MEMBERS[p]?.planOf || p;
/** The plan's own limits, as far as they say something about now. Those of single models, and what you pay on top, don't count. */
const current = (p) => limitsFor(planOf(p)).filter((l) => !l.expired && l.left != null && !l.key.startsWith('other:') && !l.label.includes(',') && !['spend_limit', 'overage'].includes(l.key));
const short = (l) => /hour|minute|daily/i.test(l.label), long = (l) => /week|month/i.test(l.label);
const kept = (p, keep) => (keep ? settings().keep[planOf(p)] || 0 : 0);

/** More left than you keep, on every limit. A limit nobody knows is no reason to wait. */
export const enough = (p, { keep = true } = {}) => current(p).every((l) => l.left > kept(p, keep));
/** When there's enough again: 0 if there is now, null if nobody said when. */
function backAt(p) {
  const low = current(p).filter((l) => l.left <= kept(p, true));
  return !low.length ? 0 : low.some((l) => !l.resetsAt) ? null : Math.max(...low.map((l) => l.resetsAt));
}
const earliest = (list) => { const known = list.filter(Boolean); return known.length ? Math.min(...known) : null; };

const states = () => Object.fromEntries(Object.entries(overview()).map(([id, p]) => [id, p.status]));
/** Those that can work on their own: signed in with a plan. One that's signed in with a key would cost money for each use, so you pick that yourself. */
const able = (all = states()) => Object.keys(all).filter((id) => all[id].state === 'ready' && !all[id].apiKey);

/** The AI with the most left, or null. not: who's out anyway. */
export function most({ keep = true, not = [] } = {}) {
  let best = null, top = -Infinity;
  for (const id of able()) {
    if (not.includes(id) || !enough(id, { keep })) continue;
    const list = current(id), left = limitNow(list.find(short), list.find(long))?.left ?? -1; // one that doesn't tell comes last
    if (left > top) { best = id; top = left; }
  }
  return best;
}

export const NOBODY = 'No AI is ready. Settings, AIs shows what’s missing.';
/** A setup with “the AI with the most left” becomes one with that AI. Any other stays as it is. not: see most(). */
export function seated(setup, { keep = false, not } = {}) {
  if (setup.pick !== 'most') return setup;
  const id = most({ keep, not });
  if (!id) throw new Error(able().length ? 'None of your AIs has anything left right now. Try again after the next reset.' : NOBODY);
  return { ...setup, pick: undefined, mode: null, seats: [{ provider: id, role: 'custom', roleName: 'Assistant', instructions: '', model: '', level: '' }], lead: id };
}

/**
 * null: work with this setup may start by itself now. Otherwise { at }, when there's enough left for it, as far as anyone knows.
 * unsure: right after a start it isn't known yet whether an AI is ready. nobody: none is, and that takes you.
 */
export function waitFor(setup) {
  if (setup.pick === 'most') {
    if (most()) return null;
    const all = states(), ids = able(all);
    const is = (state) => Object.values(all).some((s) => s.state === state);
    return ids.length ? { at: earliest(ids.map(backAt)) } : { at: null, unsure: is('checking'), nobody: !is('checking') && !is('error') };
  }
  const low = (setup.seats || []).map((s) => backAt(s?.provider)).filter((at) => at !== 0);
  return low.length ? { at: low.includes(null) ? null : Math.max(...low) } : null;
}

const asked = {};
/** Asks for numbers that are old or from before a reset, and whether each AI is ready. That uses nothing of the plans. It waits for the answers, but not longer than `ms`. */
export async function freshen(ms = 45_000) {
  const now = Date.now(), all = states();
  const ids = Object.keys(PROVIDERS).filter((id) => now - (asked[id] || 0) > 5 * MIN && (all[id].state !== 'ready' || now - all[id].checkedAt > 10 * MIN || limitsFor(id).some((l) => l.expired && l.checkedAt < l.resetsAt)));
  if (!ids.length) return;
  for (const id of ids) asked[id] = now;
  let timer;
  await Promise.race([Promise.all(ids.map((id) => checkProvider(id, { full: false }).catch(() => {}))), new Promise((r) => { timer = setTimeout(r, ms); })]);
  clearTimeout(timer);
}
