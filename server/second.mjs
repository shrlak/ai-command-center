// A second opinion: another AI reads one answer and the question before it, and says what's right, what's wrong and how sure it is. It's a group of one that only reads.
import { waitingFor } from './again.mjs';
import { MEMBERS } from './config.mjs';
import { q } from './db.mjs';
import { emit, listen } from './events.mjs';
import { nowhere } from './found.mjs';
import { changed } from './marks.mjs';
import { isDir } from './places.mjs';
import { guarded } from './repos.mjs';
import { createRoom } from './rooms.mjs';
import { callOf, find, must } from './things.mjs';

const ask = (who) => `Please check ${who}’s answer below: what’s right, what’s wrong or missing, and how sure you are of that. If something is wrong, say what’s right instead. Keep it short, and start with your verdict in one sentence.`;
const rows = (key) => q("SELECT id, seats, status, about FROM rooms WHERE about IS NOT NULL AND json_extract(about, '$.id') = ? ORDER BY created_at").all(key);
/** working, waiting (for a plan's reset), ready or failed. */
function stateOf(r) {
  if (r.status === 'running') return 'working';
  if (waitingFor('room', r.id)) return 'waiting';
  const last = q("SELECT status FROM room_messages WHERE room_id = ? AND author != 'you' ORDER BY id").all(r.id);
  return last.some((m) => m.status === 'done') ? 'ready' : 'failed';
}
const view = (r) => ({ room: r.id, provider: JSON.parse(r.seats)[0].provider, state: stateOf(r) });
/** The opinions on the answers of a chat or a group: message → [{ room, provider, state }]. */
export function opinionsOn(key) { const out = new Map(); for (const r of rows(key)) { const { message } = JSON.parse(r.about); out.set(message, [...(out.get(message) || []), view(r)]); } return out; }

/** The folder the chat works in, so that what it says about files can be checked. One that macOS would ask you about first stays closed. */
const placesFor = (t) => t.places || (t.cwd && !guarded(t.cwd) && !nowhere(t.cwd) && isDir(t.cwd) ? [{ kind: 'folder', path: t.cwd }] : []);
export function second(id, message, provider) {
  if (!Object.hasOwn(MEMBERS, provider ?? '')) throw new Error('Pick an AI.');
  const t = must(id), m = find(t, message);
  if (m.author === 'you') throw new Error('Pick an answer, not one of your own messages.');
  // Pressed twice, it's still the same question.
  const same = rows(t.key).find((r) => r.status === 'running' && JSON.parse(r.about).message === m.id && JSON.parse(r.seats)[0].provider === provider);
  if (same) return { id: same.id };
  const room = createRoom({
    seats: [{ provider, role: 'critic' }], places: placesFor(t), contextChats: t.kind === 'chat' ? [t.id] : [], text: ask(callOf(m.author)), one: true,
    title: `Second opinion: ${t.title}`.slice(0, 120), about: { id: t.key, message: m.id, author: m.author, question: m.question, answer: m.text },
  });
  known.set(room, { key: t.key, state: 'working' });
  changed(t.key);
  return { id: room };
}

// The page with the answer hears it, too, when its second opinion is there.
const known = new Map(q('SELECT id, seats, status, about FROM rooms WHERE about IS NOT NULL').all().map((r) => [r.id, { key: JSON.parse(r.about).id, state: stateOf(r) }]));
listen((type, d) => {
  if (type === 'rooms') for (const [id, was] of known) if (!q('SELECT 1 FROM rooms WHERE id = ?').get(id)) { known.delete(id); changed(was.key); }
  if (type !== 'room' || !known.has(d.id)) return;
  const r = q('SELECT id, seats, status, about FROM rooms WHERE id = ?').get(d.id), was = known.get(d.id), state = r && stateOf(r);
  if (r && state !== was.state) { was.state = state; was.key = JSON.parse(r.about).id; changed(was.key); }
});
