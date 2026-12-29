// For finding out what something is called, and what it does.
import { mkdtempSync } from 'node:fs';
import { App, tree, wait } from './app.mjs';
const a = await new App(4879).start(), near = async (re) => console.log(tree((await a.look()).seen.filter((s) => re.test(s.label + s.value))), (await a.look()).toasts.join(' / '));
const { id } = await a.api('projects', { name: 'Check pump', path: mkdtempSync('/tmp/acc-peek-') }); await a.go(`#/projects/${encodeURIComponent(id)}`); await a.press('Remove project'); await wait(700); await near(/emove|Keep/);
console.log(JSON.stringify(await a.ask({ do: 'press', label: 'Remove project', last: true }))); await wait(1500); await near(/emove|Keep|project/); console.log((await a.look()).route, (await a.api('state')).projects.some((p) => p.id === id));
await a.go(await a.named('#/groups/~pressure logger')); await a.press('Create issue', { last: true }); await wait(1500); await a.pick('Repository', 'sample/notes', { role: 'PopUpButton' }); await wait(300); await near(/Repository|sample/); console.log(JSON.stringify(await a.ask({ do: 'press', label: 'Create issue', last: true }))); await wait(1500); await near(/Repository|issue|read here|write/);
await a.stop();
