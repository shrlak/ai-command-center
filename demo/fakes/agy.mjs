// Stands in for the Antigravity CLI in the demo and the tests. Output follows Google's documentation.
import { answer, broken, edit, outOf, print, readAll, record, refused, signedOut, stream, update, versionOf, world, works } from './script.mjs';
import { AGY } from './extras.mjs';
import { GEMINI } from './models.mjs';
import * as resume from './resume.mjs';
const args = process.argv.slice(2);
if (args[0] === '--version') print(versionOf('gemini', '1.6.3'));
else if (args[0] === 'update') await update('gemini', '1.6.3');
else if (args[0] === 'plugin' && args[1] === 'list') print(JSON.stringify(world().gemini?.plugins || AGY, null, 2));
else if (args[0] === 'usage') {
  if (signedOut('gemini')) { process.stderr.write('Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.\n'); process.exit(1); }
  const at = (h) => new Date(Date.now() + h * 3600_000).toISOString().replace(/\.\d+Z/, 'Z');
  const w = world().gemini, buckets = (id, week, short) => [{ id: `${id}-weekly`, name: 'Weekly Limit Remaining', window: 'weekly', ...week }, { id: `${id}-5h`, name: 'Five Hour Limit Remaining', window: '5h', ...short }];
  const share = (used, h) => ({ ...(used < 100 && { remaining_fraction: 1 - used / 100 }), reset_time: at(h) }); // a zero is left out, as the real tool does
  print({ conversation_id: '', status: 'SUCCESS', command: { name: 'usage', data: { groups: [
    { name: 'Gemini Models', description: 'Models within this group: Sample Pro, Sample Flash', buckets: buckets('gemini', share(w?.week ?? 26, 110), w?.out > Date.now() ? { reset_time: new Date(w.out).toISOString() } : share(w?.short ?? 9, 3.3)) },
    { name: 'Claude and GPT models', description: 'Models within this group: Sample', buckets: buckets('3p', { remaining_fraction: 1 }, { remaining_fraction: 1 }) },
  ] } } });
} else if (args[0] === 'models') print(`Fetching available models...\n${world().gemini?.models || GEMINI}`);
else {
  const prompt = JSON.parse((await readAll()).trim()).message.content;
  if (args.includes('--conversation')) { await resume.agy(args, prompt); process.exit(0); }
  await record('gemini', args, prompt);
  const text = answer('gemini', prompt);
  print({ event: 'init', conversation_id: 'sample-room' });
  if (refused('gemini', args)) { print({ event: 'result', result: { conversation_id: '', status: 'ERROR', error: refused('gemini', args) } }); process.exit(1); }
  if (broken('gemini')) { print({ event: 'result', result: { conversation_id: 'sample-room', status: 'ERROR', error: outOf('gemini') } }); process.exit(1); }
  if (works(prompt)) await edit();
  await stream(text, (t) => print({ event: 'step_update', step_update: { conversation_id: 'sample-room', step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: t } }));
  const usage = { input_tokens: Math.round(prompt.length / 4), output_tokens: Math.round(text.length / 4), thinking_tokens: 0, cache_read_tokens: 0 };
  print({ event: 'step_update', step_update: { conversation_id: 'sample-room', step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: '\n', usage } });
  print({ event: 'result', result: { conversation_id: 'sample-room', status: 'SUCCESS', response: `${text}\n`, usage } });
}
