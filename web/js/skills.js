// The skills and connectors each AI already has, for the menu behind “/” and for Settings.
import { useMemo, useState } from '/lib/preact.js';
import { NAME, call, useApi } from './data.js';
import { Out } from './setup.js';
import { Avatar, Failed, Icon, Skeleton, Switch, attempt, html } from './ui.js';

/** What these AIs can do on “/name”, each skill once with everyone who has it. */
export function useSkills(ais, on = true) {
  const x = useApi(on && ais.length ? 'extras' : null, ['extras', 'settings']), who = ais.join();
  return useMemo(() => {
    const all = new Map();
    for (const ai of on ? ais : []) for (const s of x.data?.[ai]?.skills || []) { const k = s.name.toLowerCase(), e = all.get(k); if (e) { e.ais.push(ai); e.about ||= s.about; } else all.set(k, { ...s, ais: [ai] }); }
    return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [x.data, who, on]);
}
/** Names that begin with what you typed come first, then those that contain it, then those that only say so. */
export function findSkills(skills, word, most = 40) {
  const w = word.toLowerCase(), rank = (s) => { const n = s.name.toLowerCase(); return n.startsWith(w) ? 0 : n.split(/[:._-]/).some((p) => p.startsWith(w)) ? 1 : n.includes(w) ? 2 : w.length > 2 && s.about.toLowerCase().includes(w) ? 3 : 9; };
  return skills.map((s) => ({ s, r: rank(s) })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r).slice(0, most).map((x) => x.s);
}

const STATE = { ready: ['Ready', 'success'], starting: ['Starting', 'in_progress'], 'sign-in': ['Sign in first', 'warning'], off: ['Switched off', null], failed: ['Not working', 'failure'] };
const ABOUT = {
  claude: { text: 'What you connected at claude.ai, and the skills, plugins and connections of Claude Code.', links: [['https://claude.ai/customize/connectors', 'Connect more at claude.ai'], ['https://code.claude.com/docs/en/skills', 'How to add skills']] },
  chatgpt: { text: 'The skills and plugins of Codex, with the apps they connect in your ChatGPT account.', links: [['https://learn.chatgpt.com/docs/plugins', 'How to add plugins'], ['https://learn.chatgpt.com/docs/build-skills', 'How to add skills']] },
  gemini: { text: 'What’s set up in Antigravity. The connections in the Gemini app itself, like your Google Calendar, work only there.', links: [['https://antigravity.google/docs/mcp', 'How to connect more'], ['https://antigravity.google/docs/skills', 'How to add skills']] },
  grok: { text: 'What’s set up in Grok Build. The connectors at grok.com work only there.', links: [['https://docs.grok.com/build/features/mcp-servers', 'How to connect more'], ['https://docs.grok.com/build/features/skills-plugins-marketplaces', 'How to add skills']] },
};
function One({ ai, x }) {
  const [open, setOpen] = useState(false), n = x.skills.length, waiting = !x.at;
  return html`<section class="inset"><h2><${Avatar} ai=${ai} size=${26} />${NAME[ai]}</h2>${waiting ? html`<div><${Skeleton} rows=${2} /></div>` : html`<div>
      ${x.connectors.map((c) => { const [words, look] = STATE[c.state] || STATE.failed; return html`<div class="line" key=${c.name}><b class="cut">${c.name}</b><span class="state" data-state=${look}>${words}</span></div>`; })}
      ${!x.connectors.length && html`<div class="line"><b>Connectors</b><span class="quiet">None yet</span></div>`}
      ${n ? html`<button type="button" class="line as-button" aria-expanded=${open} onClick=${() => setOpen(!open)}><b>${n} ${n === 1 ? 'skill' : 'skills'}</b><${Icon} name=${open ? 'down' : 'right'} size=${17} /></button>` : html`<div class="line"><b>Skills</b><span class="quiet">None yet</span></div>`}
      ${open && html`<ul class="skill-list">${x.skills.map((s) => html`<li key=${s.name}><b>/${s.name}</b>${s.about && html`<small>${s.about}</small>`}</li>`)}</ul>`}</div>`}
    ${x.error && html`<p role="status">The list couldn’t be read just now. ${x.error}</p>`}${x.elsewhere && html`<p>Your Codex settings send it to another service. In groups it stays with ChatGPT, so the plugins in those settings are off here.</p>`}
    <p>${ABOUT[ai].text}</p><p class="ways">${ABOUT[ai].links.map(([href, t]) => html`<${Out} key=${href} href=${href}>${t}<//>`)}</p></section>`;
}
export function Extras({ state }) {
  const x = useApi('extras', ['extras', 'settings']), s = state.settings, [asked, setAsked] = useState(false), ids = Object.keys(x.data || {});
  const again = async () => { setAsked(true); await attempt(() => call('extras?fresh=1')); await x.reload(); setAsked(false); };
  const checking = asked || ids.some((a) => x.data[a].checking);
  return html`<section class="inset"><div><div class="line tall"><span><b>Use skills and connectors</b><small>${s.may === 'all' ? 'In group chats, and in chats you continue here' : 'Only Claude, in chats you continue here, because it can ask you first. For all of them and for groups, allow everything under AIs.'}</small></span><${Switch} label="Use skills and connectors" on=${s.extras} onChange=${(extras) => attempt(() => call('settings', { extras }))} /></div>
      <div class="line tall"><span><b>Call a skill by name</b><small>Type / in a message and pick one. The AIs also use them by themselves when one fits the work.</small></span></div></div>
      <p>While a group is talking, the AIs are told to only look things up. Sending, changing or deleting something waits for the step that carries the work out, and only if you asked for it.</p></section>
    ${x.error ? html`<${Failed} error=${x.error} retry=${x.reload} />` : x.loading ? html`<${Skeleton} rows=${4} />` : ids.length ? html`${ids.map((a) => html`<${One} key=${a} ai=${a} x=${x.data[a]} />`)}<button type="button" class="button" disabled=${checking} onClick=${again}>${checking ? 'Checking' : 'Check again'}</button>` : html`<p class="quiet">No AI is set up on this computer yet. <a class="link" href="#/settings/ais">Set one up</a></p>`}`;
}
