// Stands in for Claude Code in the demo and the tests. Same output format as the real tool.
import { answer, backAt, broken, edit, outOf, print, readAll, record, signedOut, stepOf, stream, update, versionOf, wait, world } from './script.mjs';
import * as resume from './resume.mjs';
const args = process.argv.slice(2);
if (args[0] === '--version') print(`${versionOf('claude', '2.1.357')} (Claude Code)`);
else if (args[0] === 'update') await update('claude', '2.1.357');
else if (args[0] === 'auth') print({ loggedIn: !signedOut('claude'), authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'you@example.com', subscriptionType: 'pro' });
else if (args[0] === '-p' && args[1] === '/usage' && world().claude?.old) print({ type: 'result', subtype: 'success', is_error: false, num_turns: 1, result: 'I can’t see your plan’s limits.' }); // a version that passes the command on to the model
else if (args[0] === '-p' && args[1] === '/usage') {
  const out = world().claude?.out > Date.now(), { short = out ? 100 : 36, week = 19, shortEnds = backAt('claude'), weekEnds = Date.now() + 3.2 * 86400_000 } = world().claude || {};
  const at = (t) => `${new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(/[\s\u202f](AM|PM)/, (_, h) => h.toLowerCase())} (America/New_York)`;
  print({ type: 'result', subtype: 'success', is_error: false, duration_ms: 14, num_turns: 0, total_cost_usd: 0, local_command: 'usage', result: `You are currently using your subscription to power your Claude Code usage\n\nCurrent session: ${short}% used · 2h 36m of 5h · resets ${at(shortEnds)}\nCurrent week (all models): ${week}% used · day 4 of 7 · resets ${at(weekEnds)}\n` });
} else if (args.includes('--resume')) await resume.claude(args);
else {
  const prompt = await readAll();
  await record('claude', args, prompt);
  const text = answer('claude', prompt);
  print({ type: 'system', subtype: 'init', session_id: 'sample' });
  if (args.includes('Read,Glob,Grep') && stepOf(prompt) === 'opening') { await wait(500); print({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'src/logger.c' } }] } }); await wait(900); }
  if (broken('claude')) {
    const resetsAt = Math.round(backAt('claude') / 1000), result = outOf('claude');
    if (!world().claude?.says) print({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt, rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 1, resetsAt, status: 'rejected' } } } });
    print({ type: 'result', subtype: 'success', is_error: true, api_error_status: 429, api_error: 'usage_limit_reached', result }); process.exit(1);
  }
  if (stepOf(prompt) === 'apply') { print({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: 'src/logger.c' } }] } }); await wait(1200); await edit(); }
  print({ type: 'stream_event', event: { type: 'message_start' } });
  await stream(text, (t) => print({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } }));
  const now = Math.floor(Date.now() / 1000);
  print({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.37, resetsAt: now + 2.4 * 3600 | 0 }, seven_day: { utilization: 0.19, resetsAt: now + 3.2 * 86400 | 0 } } } });
  print({ type: 'result', subtype: 'success', is_error: false, result: text, usage: { input_tokens: Math.round(prompt.length / 4), output_tokens: Math.round(text.length / 4), cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } });
}
