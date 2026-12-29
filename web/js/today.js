// Since yesterday: what waits for you, what got done, and what comes next.
import { NAME, ago, faceOf, list, plural, short, useApi } from './data.js';
import { Avatar, Empty, Failed, GroupAvatar, Icon, Logo, Num, Skeleton, html, plain } from './ui.js';
import { next } from './schedule.js';

const chatLink = (c) => `#/chats/${encodeURIComponent(c.id)}`;
const Row = ({ href, face, title, at, text, out }) => html`<li><a class="now pressable" href=${href} ...${out && { target: '_blank', rel: 'noopener noreferrer' }}>${face}<span><b>${title}</b><small class="two">${text}</small></span>${at && html`<time>${ago(at)}</time>`}</a></li>`;
const Part = ({ title, n, children }) => html`<section class="widget"><h2>${title}${n > 0 && html` <span class="many num">${n}</span>`}</h2>${children}</section>`;
const chat = (c) => html`<${Row} key=${c.id} href=${chatLink(c)} face=${html`<${Avatar} ai=${faceOf(c)} size=${34} />`} title=${c.title} at=${c.updatedAt} text=${plain(c.lastText)} />`;

export function Today() {
  const t = useApi('today', ['chats', 'rooms', 'room', 'schedule', 'limits']), d = t.data;
  const head = (text) => html`<header class="page-head"><a class="link up" href="#/home"><${Icon} name="left" size=${15} />Home</a><h1>Since yesterday</h1><p>${text}</p></header>`;
  if (t.error) return html`<div class="page">${head('')}<${Failed} error=${t.error} retry=${t.reload} /></div>`;
  if (!d) return html`<div class="page">${head('')}<${Skeleton} rows=${6} /></div>`;
  const done = d.done.length + d.groups.length, parts = [d.waiting.length && `${plural(d.waiting.length, 'chat')} ${d.waiting.length === 1 ? 'waits' : 'wait'} for you`, done && `${done} got an answer`, d.working && `${d.working} ${d.working === 1 ? 'is' : 'are'} still at work`, d.builds.length && `${plural(d.builds.length, 'build')} failed`].filter(Boolean);
  const nothing = !parts.length && !d.tasks.length;
  return html`<div class="page today">${head(parts.length ? `${list(parts)}.`.replace(/^./, (c) => c.toUpperCase()) : 'Nothing has happened yet.')}
    ${nothing ? html`<${Empty} icon="check" title="A quiet day" text="As soon as an AI answers or a group finishes, it shows up here."><a class="button" href="#/groups/new">New group</a><//>` : html`<div class="today-grid">
      <div class="column">
        <${Part} title="Waits for you" n=${d.waiting.length}>${d.waiting.length ? html`<ul>${d.waiting.map(chat)}</ul>` : html`<p class="quiet">Nothing. You’re all caught up.</p>`}<//>
        ${d.groups.length > 0 && html`<${Part} title="Groups" n=${d.groups.length}><ul>${d.groups.map((r) => html`<${Row} key=${r.id} href=${`#/groups/${r.id}`} face=${html`<${GroupAvatar} ais=${r.seats.map((s) => s.provider)} size=${34} />`} title=${r.title} at=${r.updatedAt} text=${`${r.last.author === 'you' ? 'You' : NAME[r.last.author]}: ${r.last.text}`} />`)}</ul><//>`}
        ${d.done.length > 0 && html`<${Part} title="Got an answer" n=${d.done.length}><ul>${d.done.slice(0, 40).map(chat)}</ul>${d.done.length > 40 && html`<a class="link more" href="#/chats">See all chats</a>`}<//>`}</div>
      <div class="column">
        ${d.builds.length > 0 && html`<${Part} title="Failed on GitHub" n=${d.builds.length}><ul>${d.builds.map((b) => html`<${Row} key=${b.url} out href=${b.url} face=${html`<${Logo} name="github" size=${28} />`} title=${b.name} at=${b.at} text=${`${b.repo}: ${b.title}`} />`)}</ul><//>`}
        ${d.tasks.length > 0 && html`<${Part} title="Coming up" n=${d.tasks.length}><ul>${d.tasks.map((x) => html`<${Row} key=${x.id} href="#/groups/scheduled" face=${x.setup.seats.length > 1 ? html`<${GroupAvatar} ais=${x.setup.seats.map((s) => s.provider)} size=${34} />` : html`<${Avatar} ai=${x.setup.seats[0].provider} size=${34} />`} title=${x.title} text=${x.missedAt ? 'Didn’t start. You can start it now.' : `Starts ${next(x.nextAt)}`} />`)}</ul><//>`}
        <${Part} title="Your plans"><ul class="spent">${d.usage.map((u) => html`<li key=${u.id}><a class="now pressable" href=${`#/usage/${u.id}`}><${Avatar} ai=${u.id} size=${34} /><span><b>${NAME[u.id]}</b><small class="num">${u.replies ? `${plural(u.replies, 'reply', 'replies')}, ${short(u.tokens)} tokens` : 'Not used'}</small></span>${u.limits[0] && html`<span class="num spent-left"><${Num} value=${Math.min(...u.limits.map((l) => l.left))} />% left</span>`}</a></li>`)}</ul><//></div></div>`}</div>`;
}
