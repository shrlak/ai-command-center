// Runs the real app out of sight with sample data, presses its buttons, types into it, and reads what it shows.
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const APP = process.env.APP || path.join(import.meta.dirname, '..', 'build/Build/Products/Debug/AI Command Center.app/Contents/MacOS/AI Command Center');

export class App {
  #child; #wait = []; #ready;
  constructor(port) { this.port = port; this.said = []; this.slow = path.join(tmpdir(), `acc-slow-${port}`); this.log = path.join(tmpdir(), `acc-calls-${port}.jsonl`); for (const f of [this.slow, this.log]) rmSync(f, { force: true }); }
  /** What the sample AIs were started with, oldest first. */
  get calls() { try { return readFileSync(this.log, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)); } catch { return []; } }
  /** While this runs, the sample AIs don't answer. */
  async held(f) { writeFileSync(this.slow, ''); try { return await f(); } finally { rmSync(this.slow, { force: true }); } }
  async start() {
    const child = this.#child = spawn(APP, ['--demo', '--drive', '-ApplePersistenceIgnoreState', 'YES'], { env: { ...process.env, ACC_PORT: String(this.port), ACC_FAKE_HOLD: this.slow, ACC_FAKE_LOG: this.log }, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stderr.on('data', (d) => this.said.push(String(d)));
    child.on('exit', (code, signal) => { this.gone = `The app quit (${signal ?? code}).`; for (const w of this.#wait.splice(0)) w.no(new Error(this.gone)); });
    readline.createInterface({ input: child.stdout }).on('line', (l) => { if (l[0] !== '@') return this.said.push(l); const d = JSON.parse(l.slice(1)); const w = this.#wait.shift(); w?.yes(d); });
    const d = await this.#answer(40e3); this.base = d.port; try { await this.until(async () => (await this.look()).seen.length > 20, 'the first page', 30e3); } catch (e) { const l = await this.look(); throw new Error(`${e.message}\n${l.route} ${JSON.stringify((await this.ask({ do: 'windows' })).windows)}\n${tree(l.seen)}\n${this.said.join('').slice(-1500)}`); }
    return this;
  }
  #answer(ms = 20e3) { return new Promise((yes, no) => { const t = setTimeout(() => no(new Error(`No answer.\n${this.said.join('').slice(-2500)}\n${process.env.BUSY ? this.busy() : ''}`)), ms); this.#wait.push({ yes: (d) => { clearTimeout(t); yes(d); }, no: (e) => { clearTimeout(t); no(e); } }); }); }
  /** What the app is doing while it doesn't answer. */
  get pid() { return this.#child.pid; }
  busy() { try { const t = execFileSync('sample', [String(this.#child.pid), '1', '-mayDie'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); return t.slice(t.indexOf('Call graph'), t.indexOf('Call graph') + 14000); } catch (e) { return e.message.slice(0, 200); } }
  ask(what) { if (this.gone) throw new Error(this.gone); const a = this.#answer(); this.#child.stdin.write(`${JSON.stringify(what)}\n`); return a; }
  async stop() { if (this.gone) return; const over = new Promise((r) => this.#child.once('exit', r)); this.#child.stdin.end(); await Promise.race([over, wait(5000)]); if (!this.gone) this.#child.kill('SIGKILL'); }

  /** The engine's own answer, to compare with. */
  async api(p, body) {
    const r = await fetch(`${this.base}/api/${p}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-command-center': '1' }, body: body && JSON.stringify(body) });
    const d = await r.json(); if (!r.ok) throw new Error(`${p}: ${d.error}`); return d;
  }
  look() { return this.ask({ do: 'look' }); }
  async until(f, what, ms = 12e3) { const end = Date.now() + ms; let e; for (;;) { try { const r = await f(); if (r) return r; e = null; } catch (x) { e = x; if (this.gone) throw x; } if (Date.now() > end) throw new Error(`Waited for ${what}.${e ? ` ${e.message}` : ''}`); await wait(120); } }
  /** Everything a screen reader would name that fits. */
  async all(q) { const { seen } = await this.look(); return seen.filter((s) => fits(s, q)); }
  async sees(q, ms) { return this.until(async () => (await this.all(q))[0], `“${JSON.stringify(q)}”`, ms); }
  async misses(q, ms) { return this.until(async () => !(await this.all(q)).length, `no “${JSON.stringify(q)}”`, ms); }
  /** "#/chats/~Compare beam" is the chat with these words in its title. The samples get new ids at every start. */
  async named(to) {
    const m = /^#\/(chats|groups|projects)\/~([^?]+)(.*)$/.exec(to); if (!m) return to;
    const list = m[1] === 'chats' ? (await this.api('chats?limit=300')).chats : m[1] === 'groups' ? await this.api('rooms') : (await this.api('state')).projects;
    const one = list.find((x) => (x.title ?? x.name).includes(m[2])); if (!one) throw new Error(`Nothing called “${m[2]}”.`);
    return `#/${m[1]}/${encodeURIComponent(one.id)}${m[3]}`;
  }
  async go(to) { await this.ask({ do: 'go', to }); await wait(350); }
  /** Like a click: it waits until the button is there and can be pressed. */
  async press(label, more = {}) { return this.until(async () => { const r = await this.ask({ do: 'press', label, ...more }); if (r.on === false) throw new Error('It’s off.'); if (!r.ok) throw new Error(r.why ? `It’s ${r.why}.` : 'It didn’t take the press.'); return true; }, `a button “${label}”`); }
  async type(label, text, more = {}) { if (label instanceof RegExp) label = (await this.sees({ role: 'TextArea', label })).label; return this.until(async () => { const role = (await this.all({ label })).find((s) => /^(TextArea|TextField|ComboBox)$/.test(s.role))?.role; return (await this.ask({ do: 'type', label, text, ...(role && { role }), ...more })).ok; }, `a text box “${label}”`); }
  async pick(label, item, more = {}) { return this.until(async () => { const r = await this.ask({ do: 'pick', label, item: [item].flat(), ...more }); if (!r.ok) throw new Error(`${r.why} ${JSON.stringify(r.items ?? '')}`); return true; }, `“${item}” in “${label}”`); }
  key(key, mods = [], window) { return this.ask({ do: 'key', key, mods, window }); }
  menu(...p) { return this.ask({ do: 'menu', path: p }); }
  shot(file, window) { return this.ask({ do: 'shot', path: file, window }); }
}
const same = (a, b) => (b instanceof RegExp ? b.test(a) : a === b);
export const fits = (s, q) => (!q.role || s.role === q.role) && (q.label === undefined || same(s.label, q.label)) && (q.value === undefined || same(s.value, q.value)) && (q.text === undefined || same(s.label, q.text) || same(s.value, q.text)) && (q.on === undefined || s.on === q.on) && (q.chosen === undefined || !!s.chosen === q.chosen);
export const tree = (seen) => seen.map((s) => `${' '.repeat(s.depth)}${s.role} “${s.label.slice(0, 110)}”${s.value ? ` = “${s.value.slice(0, 70)}”` : ''}${s.chosen ? ' *' : ''}${s.on ? '' : ' off'} ${Math.round(s.x)},${Math.round(s.y)} ${Math.round(s.w)}x${Math.round(s.h)}`).join('\n');
