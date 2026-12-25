// How to set up the tool of an AI: how it stands, what to install and how to sign in.
// Settings shows it, and so does a group that an AI can't join yet.
import { aiOf, call } from './data.js';
import { Icon, Tool, attempt, copy, html, toast } from './ui.js';

const SETUP = {
  claude: { install: 'curl -fsSL https://claude.ai/install.sh | bash', start: 'claude', then: 'Choose your Claude account, not an API key.' },
  chatgpt: { install: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', start: 'codex', then: 'Choose “Sign in with ChatGPT”.' },
  gemini: { install: 'curl -fsSL https://antigravity.google/cli/install.sh | bash', start: 'agy', then: 'Sign in with the Google account that has Google AI Pro.' },
  grok: { install: 'curl -fsSL https://x.ai/cli/unified/install.sh | bash', start: 'grok login', then: 'Sign in with the account that has your Grok plan, not with an API key.' },
  muse: { plans: 'https://dev.meta.ai/docs/muse-code/subscriptions', install: 'curl -fsSL https://dev.meta.ai/install.sh | bash', start: 'muse login', then: 'It shows a code. Approve it in your browser with the Meta account that has the plan.' },
};
export const Out = ({ href, children }) => html`<a class="out" href=${href} target="_blank" rel="noopener noreferrer">${children}<${Icon} name="out" size=${15} /></a>`;
export const Command = ({ text }) => html`<span class="command"><code>${text}</code><button type="button" class="link" onClick=${async () => { await copy(text); toast('Command copied. Paste it into Terminal.'); }}>Copy</button></span>`;

const standing = (st) => ({ checking: 'Checking', ready: st.account ? `Signed in as ${st.account}` : 'Signed in', missing: 'Not installed on this computer', 'signed-out': 'Installed, but not signed in', 'no-plan': 'Signed in, but there’s no plan for it on this account', outdated: `Version ${st.version} is too old for this app${st.updating ? '. It’s being updated' : ''}`, error: st.detail }[st.state]);
/** An AI's tool, how it stands, and what's left to do. */
export function SetUp({ ai, state }) {
  const p = aiOf(state, ai), st = p.status, s = SETUP[ai], no = st.state === 'missing';
  return html`<div class="line tall"><span><b><${Tool} ai=${ai} name=${p.tool} /></b><small>${standing(st)}</small></span><span class="pair">${st.state === 'ready' ? html`<span class="state" data-state="success"><${Icon} name="check" size=${15} stroke-width="2.2" />Ready</span>` : html`<button type="button" class="button" onClick=${() => attempt(() => call('limits/check', { provider: ai }))}>Check again</button>`}</span></div>
    ${st.apiKey && html`<div class="line error-text">${p.tool} is signed in with an API key, so replies are billed per use. Sign out there and sign in with your ${p.plan} account.</div>`}
    ${['missing', 'signed-out', 'no-plan'].includes(st.state) && html`<div class="setup"><ol>
      ${s.plans && html`<li>${p.name} needs a plan of its own from ${p.company}, called ${p.plan}. <${Out} href=${s.plans}>See the plans<//></li>`}
      ${no && html`<li>Install it in Terminal:<${Command} text=${s.install} /></li>`}
      ${st.state !== 'no-plan' && html`<li>${s.start.includes(' ') ? 'Sign in:' : 'Start it once and sign in:'}<${Command} text=${s.start} />${s.then}</li>`}
      <li>Come back and press Check again.</li></ol></div>`}
    ${st.state === 'outdated' && html`<div class="setup"><p>${st.updating ? 'If this doesn’t change within a few minutes, update it in Terminal:' : 'Update it in Terminal, then press Check again:'}<${Command} text=${p.update} /></p></div>`}`;
}
