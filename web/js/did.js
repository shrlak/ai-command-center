// What an AI did between two messages: closed it's one quiet line, open it's the whole list, with the answers its helpers gave.
import { Markdown, html } from './ui.js';
import { plural } from './data.js';

export function Did({ steps }) {
  if (!steps?.length) return null;
  const list = steps.map((s) => (typeof s === 'string' ? { text: s } : s)), [only] = list;
  if (list.length === 1 && !only.detail) return html`<p class="did"><span>${only.text}</span></p>`;
  const helpers = list.filter((s) => s.detail).length;
  return html`<details class="did"><summary>${plural(list.length, 'step')}${helpers > 0 && `, ${helpers === 1 ? 'one answer' : `${helpers} answers`} from helpers`}<span class="did-last">${list.at(-1).text}</span></summary>
    <ol>${list.map((s, i) => html`<li key=${s.mid || i}><span>${s.text}</span>${s.detail && html`<details><summary>Its answer</summary><div class="did-answer"><${Markdown} text=${s.detail} /></div></details>`}</li>`)}</ol></details>`;
}
