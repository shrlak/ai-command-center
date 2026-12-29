// Hands a chat to another AI: it reads everything, and goes on in a chat of its own.
import { useState } from '/lib/preact.js';
import { AIS, NAME, aiOf, call, folder, go, windows } from './data.js';
import { Avatar, Sheet, html } from './ui.js';

const WHY = { missing: 'Not installed yet', 'signed-out': 'Not signed in yet', outdated: 'Needs an update', error: 'Didn’t start', checking: 'Checking' };
/** What's left for the next hours, and if there's no such limit, for the week. */
const leftOf = (state, a) => { const { short, long } = windows(aiOf(state, a)?.limits); return [short, long].filter(Boolean).sort((x, y) => x.left - y.left)[0]?.left ?? null; };

export function HandOver({ chat, state, onClose, onDone }) {
  const others = AIS.filter((a) => a !== chat.provider).map((a) => ({ a, ready: aiOf(state, a)?.status.state === 'ready', left: leftOf(state, a) }));
  const best = others.filter((o) => o.ready).sort((x, y) => (y.left ?? 50) - (x.left ?? 50))[0];
  const [to, setTo] = useState(best?.a || null), [text, setText] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(null);
  const hand = async () => {
    if (!to) { setError('None of the other AIs is ready. Set one up in Settings first.'); return; }
    setBusy(true); setError(null);
    try { const { id } = await call('chat/hand', { id: chat.id, to, text }); onClose(); onDone(id); } catch (e) { setError(e.message); setBusy(false); }
  };
  const where = chat.cwd && state?.settings.may === 'all';
  return html`<${Sheet} title="Hand this chat over" onClose=${onClose} footer=${html`<button type="button" class="button" onClick=${onClose}>Cancel</button><button type="button" class="button primary" disabled=${busy} onClick=${hand}>${busy ? 'Handing over' : to ? `Hand to ${NAME[to]}` : 'Hand over'}</button>`}>
    <div class="choices" role="radiogroup" aria-label="Who goes on">${others.map(({ a, ready, left }) => html`<label class="row slim check" key=${a}><input type="radio" name="hand" value=${a} checked=${to === a} disabled=${!ready} onChange=${() => { setTo(a); setError(null); }} /><${Avatar} ai=${a} size=${34} /><span class="row-main"><b>${NAME[a]}</b><small class="num">${!ready ? WHY[aiOf(state, a)?.status.state] || 'Not ready' : left == null ? 'Ready' : left <= 0 ? 'Limit used up' : `${left}% left`}</small></span></label>`)}</div>
    <label class="stack"><span>What should happen next?</span><textarea class="field" rows="3" value=${text} placeholder="Please go on from here." onInput=${(e) => setText(e.target.value)} /></label>
    <p class="quiet">${to ? NAME[to] : 'It'} reads the whole chat and goes on in a new one${where ? `, in the same folder, ${folder(chat.cwd)}` : ''}. This chat stays as it is.</p>
    ${error && html`<p class="error-text" role="alert">${error}</p>`}
    <button type="button" class="link" onClick=${() => { onClose(); go(`#/groups/new?chat=${encodeURIComponent(chat.id)}`); }}>Ask a group instead</button><//>`;
}
