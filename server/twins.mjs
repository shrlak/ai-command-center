// The same chat can arrive twice: as short notes through the connector, and in full from this computer or from an export.
// The connector answers every note with the chat's id, so the full chat says itself which notes are its own.
import { kvGet, kvSet, q, tx } from './db.mjs';
import { moveMarks } from './marks.mjs';
import { addMessages, summarize } from './store.mjs';

const ID = /^[a-z0-9]{6,20}$/, ANSWER = /pass chat: "([a-z0-9]{6,20})"/;
const textIn = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => b?.text || '').join(' ') : '');

/** Looks for the connector's id in the parts of a message. `state` remembers calls that wait for their answer. */
export function noteIn(blocks, state) {
  for (const b of Array.isArray(blocks) ? blocks : []) {
    if (b?.type === 'tool_use' && /save_progress$/.test(b.name || '')) { if (ID.test(b.input?.chat || '')) state.notes = b.input.chat; else state.asked = b.id || true; }
    if (b?.type === 'tool_result' && state.asked && (state.asked === true || b.tool_use_id === state.asked)) { const id = textIn(b.content).match(ANSWER)?.[1]; if (id) state.notes = id; delete state.asked; }
  }
  return state.notes || null;
}

/** The same for an export that doesn't say how it keeps an AI's tools: the connector's answer reads the same wherever it stands. */
export const noteAnywhere = (x) => JSON.stringify(x ?? null).match(/pass chat: \\*"([a-z0-9]{6,20})\\*"/)?.[1] || null;

/** Where the notes of a website chat belong, if the full chat is here. */
export const twinOf = (live) => kvGet(`twin:${live}`);
export const NOTE = /^\d+-\d+-(you|ai)$/;

/** Puts the short copy away. Your marks move to the full chat, and so does what's newer than the export. */
export function join(live, id, exportedAt = null) {
  if (twinOf(live) === id) return;
  tx(() => {
    kvSet(`twin:${live}`, id);
    const c = q('SELECT * FROM chats WHERE id = ?').get(live);
    if (!c) return;
    if (exportedAt) {
      const newer = q('SELECT mid, role, text, ts FROM messages WHERE chat_id = ? AND ts > ? ORDER BY seq').all(live, exportedAt + 60_000);
      if (newer.length) { addMessages(id, newer); q('UPDATE chats SET turn = ?, updated_at = ? WHERE id = ?').run(c.turn, c.updated_at, id); summarize(id); }
    }
    q("UPDATE chats SET pinned = MAX(COALESCE(pinned, 0), ?), note = COALESCE(NULLIF(note, ''), ?), done_at = COALESCE(done_at, ?) WHERE id = ?").run(c.pinned || 0, c.note, c.done_at, id);
    if (c.placed) q('UPDATE chats SET placed = 1, project_key = ? WHERE id = ? AND placed IS NULL').run(c.project_key, id);
    moveMarks(live, id);
    q('DELETE FROM messages WHERE chat_id = ?').run(live);
    q('DELETE FROM chats WHERE id = ?').run(live);
  });
}
