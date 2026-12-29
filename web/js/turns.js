// A message you send from here shows at once, and arrives a second time through the tool's own session file.
// This decides which of a turn's texts are in the chat already. The page and the server both use it, so nothing appears twice or gets lost.
const bare = (s) => (s || '').replace(/\s+/g, '');

/** messages: the chat, oldest first. Returns your message in it, the replies in it, the texts still missing from it, and after which message those belong.
 *  echo: what went wrong, which some tools also write into the chat as if it were a reply. */
export function place(turn, messages) {
  const after = messages.filter((m) => m.seq > turn.afterSeq);
  // While a turn runs, nobody else writes to the chat. Once it has ended, a later message may come from another window. exact: that can happen at any time.
  const over = turn.state === 'failed' || turn.state === 'stopped';
  const i = after.findIndex((m) => m.role === 'user' && (!(over || turn.exact) || bare(m.text) === bare(turn.text)));
  const you = after[i] || null;
  const rest = you ? after.slice(i + 1) : over ? [] : after;
  const next = rest.findIndex((m) => m.role === 'user');
  const said = next < 0 ? rest : rest.slice(0, next);
  const told = (m) => over && !!turn.error && bare(m.text) === bare(turn.error);
  // A question or a plan the AI wrote through a tool is in the chat, but it isn't one of the texts the turn has heard.
  const replies = said.filter((m) => !told(m) && !/^s\d*:/.test(m.mid || '')), echo = said.filter(told);
  return { you, replies, echo, left: turn.state === 'done' && replies.length ? [] : turn.parts.slice(replies.length), at: (said.at(-1) || you)?.seq ?? turn.afterSeq };
}

/** Everything the page draws, in order: the chat, plus what your turns add to it for now.
 *  keys: a Map kept by the page. A text keeps its key when it moves from the turn into the chat, so it stays where it is instead of being drawn again. */
export function compose(messages, turns, keys = new Map()) {
  const out = [], hidden = new Set(), first = messages[0]?.seq ?? 0;
  for (const turn of turns) {
    const p = place(turn, messages), end = turn.state === 'working' ? Infinity : p.at;
    if (!p.you && turn.afterSeq < first - 1) continue; // further up than what's loaded
    if (p.you) keys.set(p.you.seq, `y${turn.id}`);
    p.replies.forEach((m, i) => keys.set(m.seq, `t${turn.id}-${i}`));
    for (const m of p.echo) hidden.add(m.seq);
    if (!p.you) out.push({ key: `y${turn.id}`, role: 'user', text: turn.text, ts: turn.at, at: turn.state === 'working' ? end : turn.afterSeq });
    p.left.forEach((text, i) => out.push({ key: `t${turn.id}-${p.replies.length + i}`, role: 'assistant', text, ts: null, at: end }));
    if (turn.state !== 'done') out.push({ key: `n${turn.id}`, turn, sent: !!p.you, begun: p.replies.length > 0, at: end });
  }
  const chat = messages.filter((m) => !hidden.has(m.seq)).map((m) => ({ key: keys.get(m.seq) || `m${m.seq}`, role: m.role, text: m.text, ts: m.ts, seq: m.seq, at: m.seq }));
  // Sorting keeps the order of equals, so a turn's own texts follow the message they belong to.
  return [...chat, ...out].sort((a, b) => (a.at === b.at ? 0 : a.at - b.at));
}
