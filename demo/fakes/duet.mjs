// Stands in for the Claude Code session that talks with Claude Duet, and for Duet itself. Same format as the real tool.
// world().duet: { trust: false, refuses, name, hello: false, listed: false, silent, late, limit, bare, nameless: it writes without a name and an address, as before you've allowed the way back, notes: [what Duet writes after its hello], ends: true }
import { createInterface } from 'node:readline';
import { answer, print, record, stepOf, wait, world } from './script.mjs';

export const here = (args) => args.includes('AI Command Center') && args.includes('stream-json');
const FROM = 'bridge:session_01SampleDuet', set = () => world().duet || {};

export async function claude(args) {
  const asked = new Map(); let n = 0, heard = '', talked = 0, hello = null, going = Promise.resolve();
  const hook = (callback_id, input) => new Promise((ok) => { const request_id = `hook-${++n}`; asked.set(request_id, ok); print({ type: 'control_request', request_id, request: { subtype: 'hook_callback', callback_id, input } }); });
  /** Duet writes to the session. */
  const writes = async (text, name = set().name || 'Duet') => {
    const got = await hook('in', { hook_event_name: 'UserPromptSubmit', prompt: `Another Claude session sent a message:\n<cross-session-message${set().nameless ? '' : ` from="${FROM}" from-name="${name}"`}>\n${text}\n</cross-session-message>` });
    if (got.decision !== 'block') await record('duet-read', args, text); // a model would have read it, which costs
    if (!set().bare) print({ type: 'result', subtype: 'success', is_error: false, num_turns: 0, result: `UserPromptSubmit operation blocked by hook:\n${got.reason}`, origin: { kind: 'peer', ...(!set().nameless && { from: FROM, name }), msg_id: `m${++n}`, body: text } });
  };
  /** What Duet does with a message from the session. */
  const reads = async (text) => {
    await record('duet', args, text);
    const re = /line “Re (\d+)”/.exec(text)?.[1];
    if (!re || set().silent) return;
    const prompt = text.slice(0, text.lastIndexOf('\n\n')); heard += `${prompt}\n\n`;
    await wait(1800);
    if (set().late) await writes('Re 1000\n\nThis belongs to an earlier question.');
    await writes(`Re ${re}\n\n${stepOf(prompt) === 'discussion' && talked++ ? 'PASS' : answer('duet', heard)}`);
  };
  const turn = async (prompt) => {
    clearTimeout(hello);
    print({ type: 'user', message: { role: 'user', content: prompt }, isReplay: true });
    await hook('in', { hook_event_name: 'UserPromptSubmit', prompt });
    if (set().limit) return print({ type: 'result', subtype: 'success', is_error: true, num_turns: 1, result: set().limit });
    await record('duet-send', args, prompt);
    const input = { to: 'Duet', summary: 'Group chat', message: '(the app puts it in)' };
    print({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `t${++n}`, name: 'SendMessage', input }] } });
    const { hookSpecificOutput: h } = await hook('send', { hook_event_name: 'PreToolUse', tool_name: 'SendMessage', tool_input: input });
    const listed = set().listed !== false && (h.updatedInput.to === FROM || /^Duet\b/.test(h.updatedInput.to)), tool_response = listed ? { success: true, message: `“Group chat” → ${h.updatedInput.to}` } : { success: false, message: 'Claude Duet is not listed.' };
    const after = await hook('sent', { hook_event_name: 'PostToolUse', tool_name: 'SendMessage', tool_input: h.updatedInput, tool_response });
    print({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: tool_response.message }] }, tool_use_result: tool_response });
    print({ type: 'result', subtype: 'success', is_error: false, num_turns: 2, result: after.continue === false ? null : 'Done.' });
    if (listed) reads(h.updatedInput.message);
  };
  for await (const line of createInterface({ input: process.stdin })) {
    const m = JSON.parse(line);
    if (m.type === 'control_response') { asked.get(m.response.request_id)?.(m.response.response); continue; }
    if (m.type === 'user') { going = going.then(() => turn(m.message.content)); continue; }
    const say = (response) => print({ type: 'control_response', response: { request_id: m.request_id, ...response } }), { subtype, reattach_session_id: again } = m.request;
    if (subtype !== 'remote_control') { say({ subtype: 'success', response: { commands: [] } }); continue; }
    if (set().trust === false) { say({ subtype: 'error', error: 'Remote Control can’t start: Your organization requires Trusted Devices for Remote Control, but this device is not enrolled. Please run `/login` in Claude Code to enroll this device.' }); continue; }
    if (set().refuses && (again || set().refuses === 'always')) { say({ subtype: 'error', error: 'Remote Control initialization failed' }); continue; }
    say({ subtype: 'success', response: { bridge_session_id: again || `cse_01Sample${process.pid}`, keeps_session_on_exit: true } });
    const { ends } = set(); // decided now, so a change of the world meanwhile can't leave this session running
    if (set().hello !== false) hello = setTimeout(async () => { await writes('Hello from Duet.'); for (const x of set().notes || []) await writes(x); if (ends) process.exit(1); }, 6000 * Number(process.env.ACC_FAKE_SPEED || 1));
  }
}
