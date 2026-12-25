// Stands in for Muse Code in the demo and the tests. Same output format as the real tool.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createInterface } from 'node:readline';
import { answer, backAt, broken, edit, outOf, print, record, refused, signedOut, stream, versionOf, wait, works, world } from './script.mjs';
import { MUSE } from './models.mjs';

const args = process.argv.slice(2), given = (name) => args[args.indexOf(name) + 1], fail = (text, code = 1) => { process.stderr.write(`${text}\n`); process.exit(code); };
const HOUR = 3600_000, w = world().muse || {}, out = signedOut('muse') || w.out === true;
/** What's used up of the five hours and of the week. */
const used = () => ({ window: { usedPercent: broken('muse') ? 100 : w.short ?? 22, resetsAtMs: broken('muse') ? backAt('muse') : Date.now() + 3 * HOUR }, weekly: { usedPercent: w.week ?? 8, resetsAtMs: Date.now() + 90 * HOUR } });

if (args[0] === '--version') print(`Muse Code ${versionOf('muse', '1.5.5')} (${versionOf('muse', '1.5.5')}-R11585.1)`);
else if (args[0] === 'usage') {
  if (out) fail('muse usage: not logged in: run `muse login` first');
  if (w.none) fail('muse usage: API error 402: No active subscription. (billing_error)');
  print(JSON.stringify(w.silent ? { schemaVersion: 1, allowance: null, reason: 'the server sent no usage data for this subscription; this can happen before your first use in a new window' } : { schemaVersion: 1, tier: 'everyday', allowance: used(), asOfMs: Date.now(), source: 'server' }, null, 2));
} else if (args[0] === 'serve') {
  let hello = false;
  for await (const line of createInterface({ input: process.stdin })) {
    const m = JSON.parse(line), error = (code, message) => print({ jsonrpc: '2.0', id: m.id, error: { code, message } });
    if (m.id === undefined) continue;
    if (m.method === 'initialize') { if (!/^[a-z0-9_]+$/.test(m.params?.clientInfo?.name || '')) { error(-32602, 'invalid initialize params: clientInfo.name must be a machine identifier matching ^[a-z0-9_]+$'); continue; } hello = true; print({ jsonrpc: '2.0', id: m.id, result: { serverInfo: { name: 'muse', version: '1.5.5' }, sessionDurability: 'ephemeral' } }); }
    else if (!hello) error(-32600, 'Not initialized');
    else if (m.method === 'model/list') print({ jsonrpc: '2.0', id: m.id, result: { providerId: 'meta', profileId: 'tbh', source: out ? 'bundledCatalog' : 'providerCatalog', models: out ? [] : MUSE } });
    else if (m.method === 'usage/read') print({ jsonrpc: '2.0', id: m.id, result: {} });
    else error(-32601, 'Method not found');
  }
} else if (args[0] === 'exec') {
  const prompt = fs.readFileSync(given('--prompt-file'), 'utf8'), all = args.includes('--yolo'), run = randomUUID();
  await record('muse', args, prompt);
  if (out) fail('muse: local session messaging disabled: session logging is required\nmissing meta credentials: run `muse login` or set META_API_KEY, or save credentials at ~/.config/muse/auth.json');
  let n = 0;
  const say = (payload_type, payload) => print({ schema_version: 1, id: randomUUID(), stream: { kind: 'session', id: run }, sequence: ++n, recorded_at: Date.now() * 1000, payload_type, payload: { command_id: run, run_stream: { kind: 'run', id: run }, ...payload } });
  const task = (id, kind, more) => say(`task.lifecycle.${kind}`, { kind: 'task_lifecycle', task_id: id, event: { kind, task_id: id, ...more } });
  const model = () => { const id = randomUUID(); task(id, 'proposed', { task_kind: 'model.meta.response' }); task(id, 'started'); return id; };
  const over = (terminal, text, reason = null) => { say(`run.terminal.${terminal}`, { kind: 'run_terminal', terminal, text, reason }); process.exit(terminal === 'completed' ? 0 : 1); };
  say('run.model.configured', { kind: 'run_model_configured', provider_id: 'meta', model_id: args.includes('--model') ? given('--model') : MUSE[0].modelId });
  const first = model();
  // The real one waits longer and longer, and gives up only after ten times.
  if (w.busy) for (let i = 1; i < 11; i++) { task(first, 'status', { message: `retrying meta model stream in ${i * 1700}ms (attempt ${i + 1}/10)`, details: { phase: 'retry_scheduled', facets: [{ kind: 'external_attempt', system: 'meta', attempt: i, next_attempt: i + 1, max_attempts: 10 }] } }); await wait(i * 6000); }
  if (broken('muse')) { await wait(500); over('failed', null, outOf('muse')); }
  if (w.none) over('failed', null, 'API error 402: No active subscription. (billing_error)');
  if (refused('muse', args)) over('failed', null, refused('muse', args));
  if (works(prompt)) {
    await stream('Let me change that.', (text) => say('run.output.delta', { kind: 'run_output_delta', text }));
    const id = randomUUID();
    task(id, 'proposed', { task_kind: all || !args.includes('--disable-write') ? 'tool.edit_file' : 'tool.read_file' }); task(id, 'started');
    if (all || !args.includes('--disable-write')) await edit();
    task(id, 'completed'); model();
  }
  const text = answer('muse', prompt);
  await stream(text, (t) => say('run.output.delta', { kind: 'run_output_delta', text: t }));
  const { window, weekly } = used(), period = (p) => ({ used_percent: p.usedPercent, resets_at_ms: p.resetsAtMs });
  say('run.usage', { kind: 'run_usage', models: [{ model: MUSE[0].modelId, input_tokens: 9000, cached_tokens: 7000, output_tokens: 600, reasoning_tokens: 200, calls: 1 }], calls: 1, allowance: w.silent ? null : { window: period(window), weekly: period(weekly), source: 'server' } });
  over('completed', text);
} else fail(`muse: unknown command ${args[0]}`, 2);
