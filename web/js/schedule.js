// Work that starts at a time you choose: picking the time, and the list of what's planned.
import { useState } from '/lib/preact.js';
import { NAME, call, clock, go, list, onDay, useApi } from './data.js';
import { Avatar, Confirm, Empty, Failed, GroupAvatar, Icon, Sheet, Skeleton, attempt, html, toast } from './ui.js';

const DAYS = [1, 2, 3, 4, 5, 6, 0], EVERY = [0, 1, 2, 3, 4, 5, 6], WEEK = [1, 2, 3, 4, 5]; // weeks start on Monday here
const dayName = (d, weekday = 'long') => new Intl.DateTimeFormat(undefined, { weekday }).format(new Date(2026, 0, 4 + d));
const two = (n) => String(n).padStart(2, '0'), dateOf = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const same = (a, b) => a.length === b.length && b.every((x) => a.includes(x));
const at = (time) => { const [h, m] = time.split(':'); return clock(new Date(2026, 0, 1, h, m)); };
/** The next full hour, today or tomorrow. */
export const soon = () => { const d = new Date(Date.now() + 3_600_000); d.setMinutes(0); return { date: dateOf(d), time: `${two(d.getHours())}:00`, days: null }; };
/** “Every day at 8:05 AM” */
export const often = ({ days, time }) => (!days ? `Once at ${at(time)}` : `${same(days, EVERY) ? 'Every day' : same(days, WEEK) ? 'Monday to Friday' : `Every ${list(DAYS.filter((d) => days.includes(d)).map((d) => dayName(d)))}`} at ${at(time)}`);
export const next = (t) => { const day = onDay(t); return day === clock(t) ? `today at ${day}` : `${/^tomorrow$/.test(day) ? day : `on ${day}`} at ${clock(t)}`; };

export function When({ value, onChange }) {
  const { date, time, days } = value, kind = !days ? 'once' : same(days, EVERY) ? 'daily' : same(days, WEEK) ? 'week' : 'days', [own, setOwn] = useState(kind === 'days');
  const set = (p) => onChange({ ...value, ...p }), shown = own && days ? 'days' : kind;
  const pick = (k) => { setOwn(k === 'days'); set({ days: { once: null, daily: EVERY, week: WEEK, days: [new Date(`${date || dateOf(new Date())}T12:00`).getDay()] }[k] }); };
  return html`<div class="when"><select class="field" aria-label="How often" value=${shown} onChange=${(e) => pick(e.target.value)}><option value="once">Once</option><option value="daily">Every day</option><option value="week">Monday to Friday</option><option value="days">On certain days</option></select>
    ${!days && html`<input class="field" type="date" aria-label="Day" value=${date} min=${dateOf(new Date())} onChange=${(e) => set({ date: e.target.value })} />`}<input class="field" type="time" aria-label="Time" value=${time} onChange=${(e) => set({ time: e.target.value })} />
    ${shown === 'days' && html`<div class="weekdays" role="group" aria-label="Days">${DAYS.map((d) => html`<button type="button" key=${d} aria-pressed=${days.includes(d)} aria-label=${dayName(d)} onClick=${() => set({ days: days.includes(d) ? days.filter((x) => x !== d) : [...days, d] })}>${dayName(d, 'short')}</button>`)}</div>`}</div>`;
}
/** What the server wants to hear. */
export const whenBody = ({ date, time, days }) => (days ? { days, time } : { date, time });

function Task({ t, onMove }) {
  const [gone, setGone] = useState(false), ais = t.setup.seats.map((s) => s.provider);
  const state = t.missedAt ? { warn: true, text: `Didn’t start ${next(t.missedAt)}, because this Mac was asleep or off.` } : t.error ? { warn: true, text: `Couldn’t start: ${t.error}` } : t.paused ? { text: 'Paused' } : t.nextAt ? { text: `Next ${next(t.nextAt)}` } : { text: 'Done' };
  const run = () => attempt(async () => { const { id } = await call('schedule/run', { id: t.id }); go(`#/groups/${id}`); });
  return html`<li class="widget task"><div class="task-head">${ais.length > 1 ? html`<${GroupAvatar} ais=${ais} size=${40} />` : html`<${Avatar} ai=${ais[0]} size=${40} />`}<span><b>${t.title}</b><small>${often(t)}, ${list(ais.map((a) => NAME[a]))}${t.setup.mode === 'compare' ? ' side by side' : ''}</small></span></div>
    <p class=${state.warn ? 'task-warn' : 'quiet'} role=${state.warn ? 'status' : null}>${state.warn && html`<${Icon} name="warn" size=${16} />`}${state.text}${t.last && html` <a class="link" href=${`#/groups/${t.last.id}`}>${t.last.running ? 'See it working' : 'See the last result'}</a>`}</p>
    <div class="task-do"><button type="button" class="button" onClick=${run}><${Icon} name="play" size=${15} />Start now</button><button type="button" class="button" onClick=${() => onMove(t)}><${Icon} name="clock" size=${16} />Change time</button>${(t.days || t.paused) && html`<button type="button" class="button" onClick=${() => attempt(() => call('schedule/pause', { id: t.id, on: !t.paused }))}>${t.paused ? 'Resume' : 'Pause'}</button>`}<button type="button" class="link danger" onClick=${() => setGone(true)}>Delete</button></div>
    ${gone && html`<${Confirm} title="Delete this scheduled task?" text=${`“${t.title}” no longer starts by itself. The chats it has made stay.`} action="Delete task" cancel="Keep task" onClose=${() => setGone(false)} onConfirm=${async () => { await call('schedule/delete', { id: t.id }); toast('Scheduled task deleted.'); }} />`}</li>`;
}
function Move({ task, onClose }) {
  const first = soon(), [when, setWhen] = useState(task.days ? { ...first, time: task.time, days: task.days } : { ...first, ...(task.nextAt && { date: dateOf(new Date(task.nextAt)), time: task.time }) }), [error, setError] = useState(null);
  const save = async () => { try { await call('schedule/when', { id: task.id, when: whenBody(when) }); onClose(); toast('Time changed.'); } catch (e) { setError(e.message); } };
  return html`<${Sheet} title="Change the time" onClose=${onClose} footer=${html`<button type="button" class="button" onClick=${onClose}>Cancel</button><button type="button" class="button primary" onClick=${save}>Save time</button>`}><${When} value=${when} onChange=${(w) => { setWhen(w); setError(null); }} />${error && html`<p class="error-text" role="alert">${error}</p>`}<//>`;
}
export function Scheduled() {
  const tasks = useApi('schedule', ['schedule', 'rooms', 'room']), [move, setMove] = useState(null), items = tasks.data || [];
  return html`<div class="thread"><header class="thread-head planned-head"><a class="icon-button back" href="#/groups" aria-label="All groups"><${Icon} name="left" /></a><h1>Scheduled</h1><a class="button" href="#/groups/new?later=1">Schedule a task</a></header>
    <div class="scroller"><div class="planned">${tasks.error ? html`<${Failed} error=${tasks.error} retry=${tasks.reload} />` : tasks.loading ? html`<${Skeleton} rows=${3} />` : items.length ? html`<ul>${items.map((t) => html`<${Task} key=${t.id} t=${t} onMove=${setMove} />`)}</ul><p class="quiet center">This Mac has to be on, with the app open. If it’s asleep at that time, the task starts when it wakes up, up to three hours later.</p>`
      : html`<${Empty} icon="clock" title="Let work start by itself" text="Pick a time, once or every week, and one AI or a group starts on its own. You find the result here."><a class="button primary" href="#/groups/new?later=1">Schedule a task</a><//>`}</div></div>
    ${move && html`<${Move} task=${move} onClose=${() => setMove(null)} />`}</div>`;
}
export const started = (when) => (when.days ? `${often(when)}.` : `Starts ${next(new Date(`${when.date}T${when.time}`).getTime())}.`);
