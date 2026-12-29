// A real browser for the tests. It opens the app's pages, clicks, types and reads them the way you do. It's told what to do in Chrome's own
// protocol over a pipe, so nothing has to be installed for it.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import { SLOW } from './helper.mjs';

const MAC = (name) => `/Applications/${name}.app/Contents/MacOS/${name}`;
const CHROME = [process.env.ACC_BROWSER, '/opt/pw-browsers/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', MAC('Google Chrome'), MAC('Chromium'), MAC('Microsoft Edge')].find((f) => f && fs.existsSync(f));
/** For every test here: left out on a computer without such a browser. */
export const NEEDS = { skip: CHROME ? false : 'there is no Chrome here' };
const KEYS = { Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Tab: 9, Home: 36, End: 35 };
const tidy = (s) => s.replace(/\s+/g, ' ').trim();

export async function browser(port) {
  if (!CHROME) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-browser-')), root = process.getuid?.() === 0 || process.env.CI;
  const child = spawn(CHROME, ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', ...(root ? ['--no-sandbox'] : []), 'about:blank'], { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const asked = new Map(), hears = new Map(); let n = 0, rest = Buffer.alloc(0);
  child.stdio[4].on('data', (d) => {
    rest = Buffer.concat([rest, d]);
    for (let i; (i = rest.indexOf(0)) >= 0; rest = rest.subarray(i + 1)) {
      const m = JSON.parse(rest.subarray(0, i));
      if (m.id) { const [ok, no] = asked.get(m.id); asked.delete(m.id); if (m.error) no(new Error(m.error.message)); else ok(m.result); } else hears.get(m.sessionId)?.(m);
    }
  });
  const say = (method, params = {}, sessionId) => new Promise((ok, no) => { asked.set(++n, [ok, no]); child.stdio[3].write(`${JSON.stringify({ id: n, method, params, sessionId })}\0`); });
  const over = new Promise((r) => child.once('close', r)), soon = (ms) => new Promise((r) => { setTimeout(r, ms).unref(); });
  child.stdio[3].on('error', () => {}); // it's gone already
  after(async () => { // closed the way you'd quit it, so that none of its helpers still writes into its folder
    say('Browser.close').catch(() => {}); await Promise.race([over, soon(5000)]);
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* all of them are gone */ }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  /** A window of its own on one page. what: { width, height, dark } */
  return async function open(hash, { width = 1280, height = 860, dark = false } = {}) {
    const { browserContextId } = await say('Target.createBrowserContext');
    const { targetId } = await say('Target.createTarget', { url: 'about:blank', browserContextId, width, height });
    const { sessionId } = await say('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => say(method, params, sessionId), errors = [];
    hears.set(sessionId, ({ method, params: p }) => {
      if (method === 'Runtime.exceptionThrown') errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text);
      if (method === 'Log.entryAdded' && p.entry.level === 'error') errors.push(`${p.entry.text} ${p.entry.url || ''}`);
      if (method === 'Runtime.consoleAPICalled' && p.type === 'error') errors.push(p.args.map((a) => a.value ?? a.description).join(' '));
    });
    await Promise.all(['Page', 'Runtime', 'Log'].map((d) => send(`${d}.enable`)));
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await send('Page.navigate', { url: `http://localhost:${port}/${hash}` });

    /** Runs a function in the page. */
    const run = async (fn, ...args) => {
      const { result, exceptionDetails: e } = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true });
      if (e) throw new Error(e.exception?.description || e.text);
      return result.value;
    };
    const text = async (at = 'body') => tidy(await run((s) => [...document.querySelectorAll(s)].map((e) => e.innerText).join('\n'), at));
    const wait = async (fn, why, ms = 12_000) => {
      const end = Date.now() + ms * SLOW;
      for (;;) {
        let r; try { r = await fn(); } catch (e) { if (Date.now() > end) throw e; }
        if (r) return r;
        if (Date.now() > end) throw new Error(`${typeof why === 'function' ? await why() : why}\nWhat the page says: ${(await text((await run(() => !!document.querySelector('dialog[open]'))) ? 'dialog[open]' : 'body')).slice(0, 1500)}\nIts errors: ${errors.join(' | ') || 'none'}`);
        await new Promise((ok) => setTimeout(ok, 40));
      }
    };
    /** Where something you can press is, by the name you read there. Only if nothing covers it. */
    const spot = (name, at = 'body') => run(async (name, regex, at) => {
      const is = regex ? new RegExp(...regex) : null, visible = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
      const names = (e) => [e.getAttribute('aria-label'), e.innerText, e.labels?.[0]?.innerText, e.placeholder, e.title].filter(Boolean).map((s) => s.replace(/\s+/g, ' ').trim());
      const sheet = at === 'body' && [...document.querySelectorAll('dialog[open]')].at(-1); // what's behind an open dialog can't be pressed
      const all = (sheet ? [sheet] : [...document.querySelectorAll(at)]).flatMap((r) => [...r.querySelectorAll('a[href], button, input, select, textarea, summary, [role^="menuitem"], [role="radio"], [role="tab"], [role="switch"], [role="option"]')]).filter(visible);
      const e = is ? all.find((x) => names(x).some((s) => is.test(s))) : all.find((x) => names(x).includes(name)) || all.find((x) => names(x).some((s) => s.startsWith(name)));
      if (!e || e.disabled) return null;
      e.scrollIntoView({ block: 'center', inline: 'nearest' });
      const from = e.getBoundingClientRect(); await new Promise((ok) => { setTimeout(ok, 300); requestAnimationFrame(() => requestAnimationFrame(ok)); }); // it has to stand still first
      const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, top = document.elementFromPoint(x, y); if (from.left !== r.left || from.top !== r.top) return null;
      if (!window.aim) addEventListener('click', ({ target: t }) => { const live = t.closest('a, button, label, input, select, textarea, summary, [role=button], [role=radio], [role=switch], [role=option], [role=tab], [role^=menuitem]'); const same = live && !window.aim.isConnected && live.outerHTML === window.aim.outerHTML; /* drawn anew just then */ if (!same && !window.aim.contains(t) && !(live && t.contains(window.aim))) window.missed = { what: t.outerHTML.slice(0, 160), again: !live }; }, true); window.aim = e; window.missed = null;
      return e === top || e.contains(top) || top?.contains(e) && !top.matches('body, html, .scrim, dialog') || e.labels?.[0]?.contains(top) ? { x, y } : null;
    }, name instanceof RegExp ? '' : name, name instanceof RegExp ? [name.source, name.flags] : null, at);
    /** If the page moved just then and the click landed on nothing, it presses again, as you would. On something else, that's an error. */
    const click = async (name, at, tries = 3) => {
      const { x, y } = await wait(() => spot(name, at), `Nothing to press called ${name}`);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
      const missed = await run(() => window.missed).catch(() => null); // the page may be gone by now
      if (missed?.again && tries > 1) return click(name, at, tries - 1);
      if (missed) throw new Error(`The page moved just then: pressing ${name} hit ${missed.what}`);
    };
    const key = async (k, { meta = false } = {}) => { for (const type of [k.length === 1 && !meta ? 'keyDown' : 'rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: KEYS[k] ? k : `Key${k.toUpperCase()}`, windowsVirtualKeyCode: KEYS[k] || k.toUpperCase().charCodeAt(0), modifiers: meta ? 4 : 0, ...(k === 'Enter' && type !== 'keyUp' && { type: 'keyDown', text: '\r' }), ...(k.length === 1 && !meta && type === 'keyDown' && { text: k }) }); };
    const has = async (what, at) => { const t = await text(at); return what instanceof RegExp ? what.test(t) : t.includes(what); };
    return {
      run, text, click, key, errors, send,
      /** Waits until the page says this. */
      see: (what, at) => wait(() => has(what, at), `Never saw ${what}${at ? ` in ${at}` : ''}`),
      gone: (what, at) => wait(async () => !(await has(what, at)), `${what} never went away`),
      until: (fn, why = `Waited for ${fn}`) => wait(fn, why),
      type: async (into, words) => { await click(into); await send('Input.insertText', { text: words }); },
      choose: async (menu, option) => { await wait(() => spot(menu), `No menu called ${menu}`); await run((menu, option) => { const e = [...document.querySelectorAll('select')].find((s) => [s.getAttribute('aria-label'), s.labels?.[0]?.innerText].some((n) => n?.replace(/\s+/g, ' ').trim().startsWith(menu))); e.value = [...e.options].find((o) => o.text === option).value; e.dispatchEvent(new Event('change', { bubbles: true })); }, menu, option); },
      go: (hash) => run((h) => { location.hash = h; }, hash),
      photo: async (file) => fs.writeFileSync(file, Buffer.from((await send('Page.captureScreenshot')).data, 'base64')),
      close: async () => { hears.delete(sessionId); await say('Target.disposeBrowserContext', { browserContextId }); },
    };
  };
}
