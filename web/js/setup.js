// How to set up the tool of an AI: how it stands, what to install and how to sign in.
// Settings shows it, and so does a group that an AI can't join yet.
import { aiOf, call } from './data.js';
import { useEffect } from '/lib/preact.js';
import { Dots, Icon, Tool, attempt, copy, html, toast } from './ui.js';

const SETUP = {
  claude: { install: 'curl -fsSL https://claude.ai/install.sh | bash', start: 'claude', then: 'Choose your Claude account, not an API key.' },
  chatgpt: { install: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', start: 'codex', then: 'Choose “Sign in with ChatGPT”.' },
  gemini: { install: 'curl -fsSL https://antigravity.google/cli/install.sh | bash', start: 'agy', then: 'Sign in with the Google account that has Google AI Pro.' },
  grok: { install: 'curl -fsSL https://x.ai/cli/unified/install.sh | bash', start: 'grok login', then: 'Sign in with the account that has your Grok plan, not with an API key.' },
  duet: { install: 'curl -fsSL https://claude.ai/install.sh | bash', start: 'claude /login', then: 'Choose your Claude account, not an API key.' },
  muse: { plans: 'https://dev.meta.ai/docs/muse-code/subscriptions', install: 'curl -fsSL https://dev.meta.ai/install.sh | bash', start: 'muse login', then: 'It shows a code. Approve it in your browser with the Meta account that has the plan.' },
};
export const Out = ({ href, children }) => html`<a class="out" href=${href} target="_blank" rel="noopener noreferrer">${children}<${Icon} name="out" size=${15} /></a>`;
export const Command = ({ text, said = 'Command copied. Paste it into Terminal.' }) => html`<span class="command"><code>${text}</code><button type="button" class="link" onClick=${async () => { await copy(text); toast(said); }}>Copy</button></span>`;

const standing = (st) => ({ checking: 'Checking', ready: st.account ? `Signed in as ${st.account}` : 'Signed in', missing: 'Not installed on this computer', 'signed-out': 'Installed, but not signed in', 'no-plan': 'Signed in, but there’s no plan for it on this account', outdated: `Version ${st.version} is too old for this app${st.updating ? '. It’s being updated' : ''}`, error: st.detail }[st.state]);
const duet = (what) => attempt(() => call('duet', { do: what }));
const STEP = { starting: 'Getting ready', waiting: 'Waiting for Duet’s message', other: 'Waiting for Duet’s message', back: 'Duet’s message is here. Writing back', oneway: 'Duet’s message is here, but the app can’t write back yet' };
/** Duet has no tool of its own. You allow it once inside Duet, and its first message connects it. auto: starts right away. */
function Duet({ st, auto }) {
  const ready = st.state === 'ready', on = STEP[st.step], failed = st.step === 'failed';
  useEffect(() => { if (!auto || ready) return; if (!on) duet('connect'); return () => { duet('cancel'); }; }, []);
  return html`<div class="line tall"><span><b>Claude Duet</b><small role="status">${ready ? 'Connected' : on || (st.state === 'checking' ? 'Checking' : failed ? 'That didn’t work' : 'Not connected yet')}</small></span><span class="pair">${ready ? html`<span class="state" data-state="success"><${Icon} name="check" size=${15} stroke-width="2.2" />Ready</span>${!auto && html`<button type="button" class="button" onClick=${() => duet('forget')}>Disconnect</button>`}`
    : on ? html`<${Dots} />${!auto && html`<button type="button" class="button" onClick=${() => duet('cancel')}>Cancel</button>`}` : st.state !== 'checking' && html`<button type="button" class="button" onClick=${() => duet('connect')}>${failed ? 'Try again' : 'Connect'}</button>`}</span></div>
    ${st.step === 'other' && html`<div class="line"><span>A session called “${st.other.name}” wrote to this app. Is that Duet?</span><button type="button" class="button" onClick=${() => duet('that')}>Yes, that’s Duet</button></div>`}
    ${['waiting', 'other', 'oneway'].includes(st.step) && html`<div class="setup"><ol>
      <li>Open Claude Duet and send it this:<${Command} text="Message my Claude Code session “AI Command Center” and say hello." said="Message copied. Paste it into Claude Duet." /></li>
      <li>Duet asks if it may do that. Turn on “Always allow messages” there first, then allow it.</li>
      <li>${st.step === 'oneway' ? 'Without “Always allow messages” Duet can write to the app, but the app can’t write to Duet. Turn it on and send the message again.' : 'Come back here. Duet’s message connects it by itself.'}</li></ol></div>`}
    ${failed && html`<div class="setup">${st.trust ? html`<p>Claude only does this on computers you trust.</p><ol><li>Run this in Terminal:<${Command} text="claude /login" /></li><li>Choose your Claude account and sign in.</li><li>Come back and press Try again.</li></ol>` : html`<p class="error-text">${st.detail}</p>`}</div>`}`;
}

/** An AI's tool, how it stands, and what's left to do. */
export function SetUp({ ai, state, auto }) {
  const p = aiOf(state, ai), st = p.status, s = SETUP[ai], no = st.state === 'missing';
  if (ai === 'duet' && ['ready', 'not-connected', 'checking'].includes(st.state)) return html`<${Duet} key=${ai} st=${st} auto=${auto} />`;
  return html`<div class="line tall"><span><b><${Tool} ai=${ai} name=${p.tool} /></b><small>${standing(st)}</small></span><span class="pair">${st.state === 'ready' ? html`<span class="state" data-state="success"><${Icon} name="check" size=${15} stroke-width="2.2" />Ready</span>` : html`<button type="button" class="button" onClick=${() => attempt(() => call('limits/check', { provider: ai }))}>Check again</button>`}</span></div>
    ${st.apiKey && html`<div class="line error-text">${p.tool} is signed in with an API key, so replies are billed per use. Sign out there and sign in with your ${p.plan} account.</div>`}
    ${['missing', 'signed-out', 'no-plan'].includes(st.state) && html`<div class="setup"><ol>
      ${s.plans && html`<li>${p.name} needs a plan of its own from ${p.company}, called ${p.plan}. <${Out} href=${s.plans}>See the plans<//></li>`}
      ${no && html`<li>Install it in Terminal:<${Command} text=${s.install} /></li>`}
      ${st.state !== 'no-plan' && html`<li>${s.start.includes(' ') ? 'Sign in:' : 'Start it once and sign in:'}<${Command} text=${s.start} />${s.then}</li>`}
      <li>Come back and press Check again.</li></ol></div>`}
    ${st.state === 'outdated' && html`<div class="setup"><p>${st.updating ? 'If this doesn’t change within a few minutes, update it in Terminal:' : 'Update it in Terminal, then press Check again:'}<${Command} text=${p.update} /></p></div>`}`;
}
