// What the Mac tells you about, and when it stays quiet.
import { useState } from '/lib/preact.js';
import { Icon, Switch, html, toast } from './ui.js';
import { clock, desktop, list } from './data.js';
import { Line, save } from './settings.js';

const KINDS = [['replies', 'Answers', 'An AI has answered, or a group is done'], ['questions', 'Questions', 'An AI needs your OK before it goes on'], ['limits', 'Limits', 'A limit is almost used up, or has reset'], ['github', 'Failed builds', 'A build or release fails in one of your GitHub repositories'], ['tasks', 'Scheduled tasks', 'A task couldn’t start at its time']];
const DAYS = [1, 2, 3, 4, 5, 6, 0], name = (d, weekday) => new Intl.DateTimeFormat(undefined, { weekday }).format(new Date(2026, 0, 4 + d)), at = (t) => { const [h, m] = t.split(':'); return clock(new Date(2026, 0, 1, h, m)); };
const words = (r) => `${r.days.length === 7 ? 'Every day' : list(DAYS.filter((d) => r.days.includes(d)).map((d) => name(d, r.days.length > 2 ? 'short' : 'long')))}, ${at(r.from)} to ${at(r.to)}`;

/** One quiet time while it's being written. It's saved as a whole. */
function Edit({ first, onSave, onClose }) {
  const [r, setR] = useState(first || { days: [], from: '18:00', to: '21:00' }), [error, setError] = useState(null);
  const set = (p) => { setR({ ...r, ...p }); setError(null); };
  const done = () => { if (!r.days.length) return setError('Pick at least one day.'); if (!r.from || !r.to) return setError('Enter both times.'); if (r.from === r.to) return setError('The end has to be different from the start.'); return onSave(r); };
  return html`<div class="line tall quiet-edit"><div class="when"><div class="weekdays" role="group" aria-label="Days">${DAYS.map((d) => html`<button type="button" key=${d} aria-pressed=${r.days.includes(d)} aria-label=${name(d, 'long')} onClick=${() => set({ days: r.days.includes(d) ? r.days.filter((x) => x !== d) : [...r.days, d] })}>${name(d, 'short')}</button>`)}</div>
      <span class="from-to"><label>From <input class="field" type="time" value=${r.from} onChange=${(e) => set({ from: e.target.value })} /></label><label>to <input class="field" type="time" value=${r.to} onChange=${(e) => set({ to: e.target.value })} /></label>${r.from > r.to && html`<small>Until the next day</small>`}</span></div>
    ${error && html`<p class="error-text" role="alert">${error}</p>`}<div class="pair"><button type="button" class="button primary" onClick=${done}>Save quiet time</button><button type="button" class="button" onClick=${onClose}>Cancel</button></div></div>`;
}

export function Notify({ state }) {
  const n = state.settings.notify, set = (patch, done) => save({ notify: patch }, done), [edit, setEdit] = useState(null), [busy, setBusy] = useState(false), [tried, setTrouble] = useState(undefined), trouble = tried === undefined ? state.notice?.why : tried;
  const test = async () => { setBusy(true); const why = await desktop.testNotice().catch((e) => e.message); setBusy(false); setTrouble(why); if (!why) toast('Sent. If you don’t see it, allow notifications in System Settings.'); };
  const put = (list_) => set({ quiet: list_ });
  return html`<section class="inset"><div><${Line} name="Show notifications" hint=${desktop ? 'In the corner of your screen, also while this window is closed' : 'Needs the Mac app. These settings count there.'}><${Switch} label="Show notifications" on=${n.on} onChange=${(on) => set({ on })} /><//>
      ${desktop && n.on && html`<${Line} name="Try it" hint=${trouble ? `macOS didn’t show it (${trouble}). Open System Settings, Notifications, AI Command Center, and allow them there.` : 'macOS asks once whether this app may show notifications'}><button type="button" class="button" disabled=${busy} onClick=${test}>${busy ? 'Sending' : 'Send a test'}</button><//>`}</div></section>
    ${n.on && html`<section class="inset"><h2>Tell me about</h2><div>${KINDS.map(([k, title, hint]) => html`<${Line} key=${k} name=${title} hint=${hint}><${Switch} label=${title} on=${n[k]} onChange=${(on) => set({ [k]: on })} /><//>`)}
      <${Line} name="Show what was written" hint="Turn this off if others can see your screen. Notifications also appear while it’s locked"><${Switch} label="Show what was written" on=${n.text} onChange=${(text) => set({ text })} /><//></div></section>
    <section class="inset"><h2>Quiet times</h2><div>${n.quiet.map((r, i) => (edit === i ? html`<${Edit} key=${i} first=${r} onClose=${() => setEdit(null)} onSave=${async (v) => { if (await put(n.quiet.map((x, j) => (j === i ? v : x)))) setEdit(null); }} />` : html`<div class="line" key=${i}><b>${words(r)}</b><span class="pair"><button type="button" class="link" onClick=${() => setEdit(i)}>Change</button><button type="button" class="link danger" aria-label=${`Remove ${words(r)}`} onClick=${() => put(n.quiet.filter((_, j) => j !== i))}>Remove</button></span></div>`))}
      ${edit === 'new' ? html`<${Edit} onClose=${() => setEdit(null)} onSave=${async (v) => { if (await put([...n.quiet, v])) setEdit(null); }} />` : html`<button type="button" class="line as-button" onClick=${() => setEdit('new')}><b>Add a quiet time</b><${Icon} name="plus" size=${18} /></button>`}</div><p>For classes, church or sleep. Nothing pops up then, and afterwards you get one summary.</p></section>
    <section class="inset"><h2>Daily summary</h2><div><${Line} name="Send a summary" hint="What got done since yesterday, and what waits for you"><${Switch} label="Send a daily summary" on=${!!n.daily} onChange=${(on) => set({ daily: on ? '08:30' : '' })} /><//>
      ${n.daily && html`<label class="line"><b>Time</b><input class="field small" type="time" value=${n.daily} onChange=${(e) => { if (e.target.value) set({ daily: e.target.value }); }} /></label>`}</div><p>You can open it at any time: <a class="link" href="#/home/today">Since yesterday</a></p></section>`}`;
}
