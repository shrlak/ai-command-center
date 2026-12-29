// A message you send from here shows at once, and arrives a second time through the tool's own session file.
// This decides which of a turn's texts are in the chat already, so nothing appears twice or gets lost. The app draws them by the same rule (Talk.swift).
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
