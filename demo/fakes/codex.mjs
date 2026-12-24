// Stands in for Codex in the demo and the tests. Same output format as the real tool.
import { createInterface } from 'node:readline';
import { answer, broken, edit, outOf, print, readAll, record, signedOut, stepOf, update, versionOf, wait, world } from './script.mjs';
import * as resume from './resume.mjs';
const args = process.argv.slice(2);
if (args[0] === '--version') print(`codex-cli ${versionOf('chatgpt', '0.180.0')}`);
else if (args[0] === 'update') await update('chatgpt', '0.180.0');
else if (args[0] === 'app-server') {
  const now = Math.floor(Date.now() / 1000);
  const out = signedOut('chatgpt');
  const reply = {
    initialize: { userAgent: 'sample' },
    'account/read': { account: out ? null : { type: 'chatgpt', email: 'you@example.com', planType: 'plus' }, requiresOpenaiAuth: true },
    'account/rateLimits/read': { rateLimitsByLimitId: { codex: { limitId: 'codex', primary: { usedPercent: world().chatgpt?.out > Date.now() ? 100 : world().chatgpt?.short ?? 12, windowDurationMins: 300, resetsAt: world().chatgpt?.out > Date.now() ? Math.round(world().chatgpt.out / 1000) : now + 4.1 * 3600 | 0 }, secondary: { usedPercent: world().chatgpt?.week ?? 58, windowDurationMins: 10080, resetsAt: now + 1.4 * 86400 | 0 } } } },
    'model/list': { data: [{ id: 'gpt-sample-large', model: 'gpt-sample-large', displayName: 'Sample large' }, { id: 'gpt-sample-small', model: 'gpt-sample-small', displayName: 'Sample small' }, { id: 'other:local', model: 'other:local', displayName: 'A local model' }] },
  };
  for await (const line of createInterface({ input: process.stdin })) {
    const m = JSON.parse(line);
    if (m.id === undefined) continue;
    const off = world().chatgpt?.unconfirmed; // 'account': only who is signed in can't be checked; 'all': nothing can
    if (off && (m.method === 'account/read' || (off === 'all' && m.method === 'account/rateLimits/read'))) print({ id: m.id, error: { code: -32603, message: 'workspace routing discovery failed' } });
    else if (out && m.method === 'account/rateLimits/read') print({ id: m.id, error: { code: -32600, message: 'codex account authentication required to read rate limits' } });
    else print({ id: m.id, result: reply[m.method] });
  }
} else if (args[0] === 'unarchive') resume.unarchive(args[1]);
else if (args.includes('resume')) await resume.codex(args);
else {
  const prompt = await readAll();
  await record('chatgpt', args, prompt);
  const text = answer('chatgpt', prompt);
  print({ type: 'thread.started', thread_id: 'sample' });
  print({ type: 'turn.started' });
  await wait(1400 + text.length * 4);
  if (broken('chatgpt')) { print({ type: 'turn.failed', error: { message: outOf('chatgpt') } }); process.exit(1); }
  if (stepOf(prompt) === 'apply') await edit();
  print({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text } });
  print({ type: 'turn.completed', usage: { input_tokens: Math.round(prompt.length / 4), cached_input_tokens: 0, output_tokens: Math.round(text.length / 4) } });
}
