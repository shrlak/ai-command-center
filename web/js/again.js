// A group or a chat that stopped because a plan's limit is used up: who, until when, and what you can do.
import { NAME, call, clock, list, onDay } from './data.js';
import { Avatar, attempt, html } from './ui.js';

/** "at 2:40 AM", "tomorrow at 2:40 AM", "on Sunday at 9:00 AM" */
const atTime = (t) => { const d = onDay(t); return d === clock(t) ? `at ${d}` : `${d === 'tomorrow' ? d : `on ${d}`} at ${clock(t)}`; };
const past = (n) => n.at && n.at <= Date.now();

/** For lists: one short line. */
export const againLine = (n) => (n.held || !n.auto ? 'Stopped at the limit' : !n.at ? 'Continues by itself' : past(n) ? 'Continues in a moment' : `Continues ${atTime(n.at)}`);

function why(n) {
  const names = n.providers.map((p) => NAME[p]), one = names.length === 1;
  if (n.busy) return `${list(names)} can’t be reached right now.`;
  return one ? `${names[0]}’s limit ${n.offer && past(n) ? 'was' : 'is'} used up.` : `The limits of ${list(names)} are used up.`;
}
function next(n) {
  if (n.offer) return !n.at ? 'This chat stopped there.' : past(n) ? 'This chat stopped there, and it has reset since.' : `This chat stopped there. The limit resets ${atTime(n.at)}.`;
  if (n.held) return 'Trying again didn’t help, so it waits for you.';
  if (!n.auto) return !n.at ? '' : past(n) ? 'It has probably reset by now.' : `It resets ${atTime(n.at)}.`;
  if (!n.at) return 'It continues by itself as soon as there’s something left.';
  return `It ${n.step === 'apply' ? 'goes on changing the files' : 'continues by itself'} ${past(n) ? 'in a moment' : atTime(n.at)}.`;
}

/** kind: 'room' or 'chat'. note: what the server says about it (waitingFor in again.mjs), or null. onHand: another AI can go on right away. */
export function Again({ kind, id, note, onHand }) {
  if (!note) return null;
  const act = (what) => attempt(() => (note.offer && what === 'now' ? note.offer() : call(`again/${what}`, { kind, id }))), self = note.auto && !note.held;
  return html`<div class="again" role="status"><span class="again-who">${note.providers.map((p) => html`<${Avatar} key=${p} ai=${p} size=${30} />`)}</span>
    <p><b>${why(note)}</b> ${next(note)}</p>
    <div class="again-do"><button type="button" class="button" onClick=${() => act('now')}>${self ? 'Continue now' : note.offer && !past(note) ? (note.at ? 'Continue at the reset' : 'Continue by itself') : 'Continue'}</button>${self && html`<button type="button" class="link" onClick=${() => act('stop')}>Don’t continue</button>`}${onHand && html`<button type="button" class="link" onClick=${onHand}>Hand to another AI</button>`}</div></div>`;
}
