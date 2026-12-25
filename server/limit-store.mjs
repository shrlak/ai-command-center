import { settings } from './config.mjs';
import { kvGet, q, tx } from './db.mjs';
import { emit } from './events.mjs';

const NAMES = { five_hour: '5-hour', seven_day: 'Weekly', seven_day_opus: 'Weekly, Opus', seven_day_sonnet: 'Weekly, Sonnet', spend_limit: 'Spend limit', overage: 'Extra usage' };
export const windowName = (mins) => (mins === 300 ? '5-hour' : mins === 10080 ? 'Weekly' : mins === 1440 ? 'Daily' : mins >= 40000 && mins <= 45000 ? 'Monthly' : mins >= 1440 ? `${Math.round(mins / 1440)}-day` : mins >= 60 ? `${Math.round(mins / 60)}-hour` : `${mins}-minute`);

/** windows: [{ key, label, used (0-100) or null, leftText, resetsAt (ms) }]. Older readings never replace newer ones. */
export function recordLimits(provider, windows, origin, at = Date.now(), { replace = false } = {}) {
  tx(() => {
    if (replace && windows.length) q('DELETE FROM limits WHERE provider = ? AND checked_at <= ?').run(provider, at);
    for (const w of windows) {
      q(`INSERT INTO limits (provider, key, label, used, left_text, resets_at, checked_at, origin) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(provider, key) DO UPDATE SET label = excluded.label, used = excluded.used, left_text = excluded.left_text, resets_at = excluded.resets_at, checked_at = excluded.checked_at, origin = excluded.origin
         WHERE excluded.checked_at >= limits.checked_at`).run(provider, w.key, w.label, w.used ?? null, w.leftText ?? null, w.resetsAt ?? null, at, origin);
    }
  });
  if (windows.length) emit('limits');
}

/** The plan's own windows from short to long, then those that only cover some models. */
const ORDER = (l) => (l.key.startsWith('other:') ? 3 : 0) + (/hour|minute/.test(l.label) ? 0 : /week/i.test(l.label) ? 1 : 2);
export function limitsFor(provider) {
  return q('SELECT * FROM limits WHERE provider = ?').all(provider).map((l) => ({
    key: l.key, label: l.label, leftText: l.left_text, resetsAt: l.resets_at, checkedAt: l.checked_at, origin: l.origin,
    // Once the reset time has passed, the old number no longer says anything about now.
    expired: !!l.resets_at && l.resets_at <= Date.now(),
    left: l.used == null ? null : Math.max(0, Math.min(100, Math.round(100 - l.used))),
  })).sort((a, b) => ORDER(a) - ORDER(b) || a.label.localeCompare(b.label));
}

const LOW = 15;
/** The one number for small places, such as the widget: what's left right now. That's the short limit, unless the week is about to stop you first. */
export function limitNow(short, long) {
  if (!short || !long) return short || long || null;
  if (short.left <= 0 && long.left <= 0) return (long.resetsAt || 0) >= (short.resetsAt || 0) ? long : short;
  return long.left < LOW && long.left < short.left ? long : short;
}

const pick = (o, ...keys) => { for (const k of keys) if (o?.[k] != null) return o[k]; return null; };

/** Codex reports the same windows in snake_case (session files) and camelCase (app server). */
export function codexWindows(snapshots) {
  const out = [];
  for (const s of snapshots) {
    const id = pick(s, 'limitId', 'limit_id') || 'codex';
    const extra = id === 'codex' ? '' : pick(s, 'limitName', 'limit_name') || id;
    for (const slot of ['primary', 'secondary']) {
      const w = s[slot];
      const used = pick(w, 'usedPercent', 'used_percent');
      if (used == null) continue;
      const mins = pick(w, 'windowDurationMins', 'window_minutes');
      const reset = pick(w, 'resetsAt', 'resets_at');
      out.push({ key: `${id}:${mins || slot}`, label: `${mins ? windowName(mins) : slot === 'primary' ? 'Short-term' : 'Long-term'}${extra ? `, ${extra}` : ''}`, used, resetsAt: reset ? reset * 1000 : null });
    }
  }
  return out;
}

/** Claude Code's print mode: { five_hour: { utilization: 0.16, resetsAt } }. Its status line: { five_hour: { used_percentage, resets_at } }. */
export function claudeWindows(windows) {
  return Object.entries(windows || {}).map(([key, w]) => {
    const used = w?.used_percentage ?? (w?.utilization != null ? w.utilization * 100 : null);
    const reset = pick(w, 'resetsAt', 'resets_at');
    return used == null ? null : { key, label: NAMES[key] || key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()), used, resetsAt: reset ? reset * 1000 : null };
  }).filter(Boolean);
}

const span = (s) => { const m = String(s || '').match(/(\d+|five)[\s_-]?h/i); return m ? `${m[1].toLowerCase() === 'five' ? 5 : m[1]}-hour` : /week/i.test(s) ? 'Weekly' : /dai|day/i.test(s) ? 'Daily' : /month/i.test(s) ? 'Monthly' : null; };

/**
 * `agy usage --json`: groups of models, each with its own windows. Google's plan also covers models of other companies,
 * which have a limit of their own. Only Gemini's own limit goes without a name.
 */
export function antigravityWindows(answer) {
  const groups = answer?.command?.data?.groups ?? answer?.groups;
  if (!Array.isArray(groups)) return [];
  // The same numbers as a table: group, window, share left, reset time.
  const table = Object.fromEntries(String(answer.response || '').split('\n').map((l) => l.split('\t')).filter((c) => c.length > 2).map(([g, w, left]) => [`${g}|${w}`, parseFloat(left)]));
  return groups.flatMap((g) => {
    const group = pick(g, 'name', 'display_name') || 'Gemini', own = /gemini/i.test(group);
    return (g.buckets || g.limits || []).flatMap((b) => {
      const name = pick(b, 'name', 'display_name') || '', length = span(b.window) || span(name);
      if (!length || b.disabled) return [];
      const reset = Date.parse(pick(b, 'reset_time', 'resetTime') || '') || null;
      // Go leaves out a zero, so a window without a share but with a reset time is used up.
      const share = pick(b, 'remaining_fraction', 'remainingFraction'), shown = table[`${group}|${name}`];
      const left = share != null ? share * 100 : shown >= 0 ? shown : reset ? 0 : null;
      if (left == null) return [];
      return [{ key: `${own ? '' : 'other:'}${b.id || length}`, label: own ? length : `${length}, ${group.replace(/ models$/i, '')}`, used: 100 - left, resetsAt: reset }];
    });
  });
}

/** Muse Code's own short and weekly allowance. It writes the same names in two ways, and times in milliseconds. */
export function museWindows(d) {
  const a = d?.allowance ?? d?.usage ?? d;
  return [['window', '5-hour'], ['weekly', 'Weekly']].flatMap(([key, name]) => {
    const w = a?.[key], used = pick(w, 'usedPercent', 'used_percent'), mins = pick(w, 'windowDurationMins', 'window_duration_mins');
    return Number.isFinite(used) ? [{ key: `muse:${key}`, label: mins ? windowName(mins) : name, used, resetsAt: pick(w, 'resetsAtMs', 'resets_at_ms') }] : [];
  });
}

/** What `/usage` in Grok shows: how much of the week or the month is used. A zero is left out of its answer. */
export function grokWindows(answer) {
  // The new Grok says it in one line. usedPercent is missing when it doesn't know.
  if (typeof answer?.usedPercent === 'number') {
    const end = answer.resetsAtMs || null, extra = answer.onDemand?.limitCents;
    return [{ key: 'grok', label: answer.period === 'monthly' ? 'Monthly' : 'Weekly', used: answer.usedPercent, resetsAt: end }, ...(extra > 0 ? [{ key: 'other:extra', label: 'Extra usage', used: ((answer.onDemand.usedCents || 0) / extra) * 100, resetsAt: end }] : [])];
  }
  const c = answer?.config, period = c?.currentPeriod, cents = (o) => Math.abs(o?.val || 0), limit = cents(c?.monthlyLimit), more = cents(c?.onDemandCap);
  const used = c?.creditUsagePercent ?? (limit ? (cents(c.used) / limit) * 100 : period ? 0 : null);
  if (used == null) return [];
  const start = Date.parse(period?.start || c.billingPeriodStart), end = Date.parse(period?.end || c.billingPeriodEnd) || null;
  const label = /week/i.test(period?.type) ? 'Weekly' : /month/i.test(period?.type) || !(end > start) ? 'Monthly' : windowName(Math.round((end - start) / 60_000));
  // What you allow Grok to spend once the plan is used up.
  return [{ key: 'grok', label, used, resetsAt: end }, ...(more ? [{ key: 'other:extra', label: 'Extra usage', used: (cents(c.onDemandUsed) / more) * 100, resetsAt: end }] : [])];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** The moment a clock in `zone` shows this date and time. Without a zone, this computer's clock counts. */
function at(year, month, day, hour, minute, zone) {
  if (!zone) return new Date(year, month, day, hour, minute).getTime();
  const wall = Date.UTC(year, month, day, hour, minute);
  const f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  const shift = (t) => { const p = Object.fromEntries(f.formatToParts(t).map((x) => [x.type, +x.value])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(t / 60_000) * 60_000; };
  const guess = wall - shift(wall);
  return wall - shift(guess);
}
/** "Dec 12, 3:30pm (Europe/Kyiv)", "Jan 2, 2027, 3pm", "Dec 27th, 2026 12:42 AM", "Oct 13 at 12pm" or just "2pm": always the next time that comes. */
export function resetTime(text, now = Date.now()) {
  const m = text.trim().match(/^(?:([a-z]{3})[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?(?:, (\d{4}))?(?:,? at |, | )?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:\(([^)]+)\))?/i);
  if (!m) return null;
  const [, mon, day, year, h, min = '0', half] = m;
  let zone = m[7]?.trim() || null;
  try { if (zone) new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch { zone = null; }
  const hour = half ? (+h % 12) + (/pm/i.test(half) ? 12 : 0) : +h;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { ...(zone && { timeZone: zone }), year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(now).map((x) => [x.type, +x.value]));
  const slack = now - 5 * 60_000;
  if (!mon) { const t = at(p.year, p.month - 1, p.day, hour, +min, zone); return t >= slack ? t : at(p.year, p.month - 1, p.day + 1, hour, +min, zone); }
  const month = MONTHS.indexOf(mon.toLowerCase());
  if (month < 0) return null;
  if (year) return at(+year, month, +day, hour, +min, zone);
  // Without a year it's the next time that date comes. In late December, a date in January is next year's.
  return [p.year, p.year + 1].map((y) => at(y, month, +day, hour, +min, zone)).find((t) => t >= now - 40 * 86_400_000) ?? null;
}

/** The text Claude Code prints for /usage, for example "Current week (all models): 45% used · day 3 of 7 · resets Dec 16, 11pm (Europe/Kyiv)". */
export function claudeUsageText(text, now = Date.now()) {
  const windows = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*Current (session|week)(?:\s*\(([^)]+)\))?:\s*(\d+(?:\.\d+)?)%\s*used(.*)$/i);
    if (!m) continue;
    const model = m[2]?.replace(/\s+only$/i, '').trim();
    const [key, label] = m[1].toLowerCase() === 'session' ? ['five_hour', '5-hour'] : !model || /^all models$/i.test(model) ? ['seven_day', 'Weekly'] : [`seven_day_${model.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, `Weekly, ${model}`];
    const reset = m[4].match(/resets?\s+(.+)$/i);
    windows.push({ key, label, used: +m[3], resetsAt: reset ? resetTime(reset[1], now) : null });
  }
  // When Anthropic's servers don't answer, Claude Code repeats its last numbers and says so. Those aren't new.
  return { windows, old: /last-known|couldn.t refresh|rate limited until/i.test(text) };
}

/** Where again.mjs keeps what waits for a limit to reset. */
export const AGAIN = 'again';
export const mayRun = (item) => !item.held && (item.asked || settings().autoContinue);
/** The groups or chats that go on by themselves, so nobody needs to answer. */
export const onItsOwn = (kind) => Object.values(kvGet(AGAIN) || {}).filter((w) => w.kind === kind && !w.running && mayRun(w)).map((w) => w.id);
