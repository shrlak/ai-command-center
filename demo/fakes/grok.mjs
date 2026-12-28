// Stands in for Grok Build in the demo and the tests. Same output format as the real tool.
import { createInterface } from 'node:readline';
import { print, signedOut, update, versionOf, world } from './script.mjs';
import { GROK as EXTRAS } from './extras.mjs';
import { GROK } from './models.mjs';
import * as resume from './resume.mjs';
const args = process.argv.slice(2);
if (args[0] === '--version') print(`grok ${versionOf('grok', '1.0.116')} (0123456789ab)`);
else if (args[0] === 'update') await update('grok', '1.0.116');
else if (args[0] === 'inspect') print(JSON.stringify(world().grok?.inspect || EXTRAS, null, 2));
else if (args[0] === 'sessions' && args[1] === 'delete') resume.grokForget(args[2]);
else if (args[0] === 'agent') {
  // It looks anew at every question, because its service stays open for a while.
  const answers = () => {
  const w = world().grok, out = signedOut('grok'), version = versionOf('grok', '1.0.116'), modern = version.startsWith('2.'), at = (h) => new Date(Date.now() + h * 3600_000).toISOString(), week = w?.out > Date.now() ? 100 : w?.week ?? 31;
  const reply = {
    initialize: { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [...(out ? [] : [{ id: 'cached_token', name: 'cached_token' }]), { id: 'grok.com', name: 'Sign in with Grok' }], _meta: { agentVersion: version, ...(!out && { defaultAuthMethodId: 'cached_token' }), modelState: w?.models || GROK } },
    '_x.ai/auth/info': { email: 'you@example.com' },
    // Zeros are left out, as the real tool does. From version 2 on, there's another question for this, with a shorter answer.
    ...(modern ? { '_x.ai/account/usage': { kind: 'planUsage', plan: w?.plan ?? 'Premium', period: 'weekly', usedPercent: week, resetsAtMs: w?.out > Date.now() ? w.out : Date.parse(at(53)), partialFailure: false } }
      : { '_x.ai/billing': { config: { ...(week && { creditUsagePercent: week }), currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: at(-115), end: w?.out > Date.now() ? new Date(w.out).toISOString() : at(53) }, isUnifiedBillingUser: true }, on_demand_enabled: false, subscription_tier: w?.plan ?? 'supergrok' } }),
  };
  return { w, out, modern, reply };
  };
  for await (const line of createInterface({ input: process.stdin })) {
    const m = JSON.parse(line);
    if (m.id === undefined) continue;
    const { w, out, modern, reply } = answers();
    const chats = modern && resume.grokService[m.method], result = chats ? chats(m.params) : reply[m.method];
    const no = !chats && m.method !== 'initialize' && (out ? { code: -32000, message: 'Authentication required' } : w?.unconfirmed ? { code: -32603, message: 'Internal error' } : null);
    const error = no || (chats && !result ? { code: -32602, message: 'Invalid params' } : !result && { code: -32601, message: 'Method not found' });
    print(error ? { jsonrpc: '2.0', id: m.id, error } : { jsonrpc: '2.0', id: m.id, result });
  }
} else await resume.grok(args);
