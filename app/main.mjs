// The Mac app: one main window, a floating widget on every display, a small window for a quick question, notices, and a menu bar item.
import { app, BrowserWindow, Menu, Notification, Tray, dialog, globalShortcut, ipcMain, nativeImage, nativeTheme, powerMonitor, screen, session, shell, systemPreferences, utilityProcess } from 'electron';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { installed, question, sameApp, welcome } from './home.mjs';
import { moved, point, range, settled } from './place.mjs';

const MAC = process.platform === 'darwin';
const DIR = import.meta.dirname;
const PRELOAD = path.join(DIR, 'preload.cjs');
const DEMO = process.argv.includes('--demo');
if (process.env.ACC_USER_DATA) app.setPath('userData', process.env.ACC_USER_DATA);
if (DEMO) app.setPath('userData', `${app.getPath('userData')} Sample`);
/** Only a copy in an Applications folder can update itself. Any other one first offers to move, even while an older version is open. */
const ASTRAY = MAC && app.isPackaged && !DEMO && !app.isInApplicationsFolder();
if (!ASTRAY && !app.requestSingleInstanceLock()) app.exit(0);
/** The app itself, as a new version would replace it. The sample never replaces anything. */
const BUNDLE = DEMO ? '' : process.env.ACC_BUNDLE || (MAC && /^(\/.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(process.execPath)?.[1]) || '';

let origin = null, server = null, main = null, tray = null, live = null, update = null, quitting = false, crashes = 0;
const widgets = new Map();
const STATE = path.join(app.getPath('userData'), 'windows.json');
const saved = (() => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } })();
const remember = (patch) => { Object.assign(saved, patch); try { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(saved)); } catch { /* only window positions */ } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PACE = Number(process.env.ACC_PACE) || 1, MIN = 60_000;

// ---- The local server ----
/** Apps opened from Finder don't get the Terminal's PATH, so ask the login shell for it. */
const shellPath = () => new Promise((done) => {
  if (process.platform === 'win32' || process.env.ACC_KEEP_PATH) return done('');
  execFile(process.env.SHELL || '/bin/zsh', ['-ilc', 'printf "__ACC__%s__ACC__" "$PATH"'], { timeout: 5000 }, (_e, out) => done(/__ACC__(.*?)__ACC__/s.exec(out || '')?.[1] || ''));
});
function startServer(PATH) {
  return new Promise((ready, fail) => {
    server = utilityProcess.fork(path.join(DIR, 'server.mjs'), [], { serviceName: 'AI Command Center Server', stdio: 'pipe', env: { ...process.env, ACC_NODE: process.execPath, ACC_BUNDLE: BUNDLE, ...(DEMO && { ACC_DEMO_APP: '1' }) } });
    let problem = '';
    server.stderr?.on('data', (d) => { problem = (problem + d).slice(-4000); process.stderr.write(d); });
    server.on('message', (m) => {
      if (m.port) { origin = `http://localhost:${m.port}`; ready(); PATH.then((p) => server?.postMessage({ path: p })); }
      if (m.live) { live = m.live; update = m.update; show(); }
      if (m.restart) restart(m.restart.quiet);
      if (m.notice) notice(m.notice).then((why) => server?.postMessage({ noticed: why }));
    });
    server.on('exit', (code) => {
      if (quitting) return;
      if (!origin) return fail(new Error(problem.trim().split('\n').slice(-6).join('\n') || `The server stopped with code ${code}.`));
      if (++crashes > 5) return;
      // Same address as before, so open windows reconnect by themselves.
      process.env.ACC_PORT = new URL(origin).port;
      setTimeout(() => startServer(PATH).catch(() => {}), 800 * crashes);
    });
  });
}

// ---- A new version of the app ----
let installing = false, shutdown = false;
/** Starts the new version's installer. It waits until this app has quit, swaps the two, and opens the new one if asked to: 'open', or 'quiet' for behind everything else. */
function startInstaller(reopen = '') {
  if (!update || installing) return false;
  const keep = Object.fromEntries(['HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'PATH'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  const child = spawn('/bin/bash', [update.script, '--swap'], { cwd: '/', detached: true, stdio: 'ignore', env: { ...keep, ...update.env, ACC_PID: String(process.pid), ACC_REOPEN: reopen } });
  child.on('error', () => { installing = false; });
  child.unref();
  return (installing = true);
}
/** quiet: nobody is at the Mac. The new version finds a note with what was open, so it comes back the same way. */
function restart(quiet) {
  if (!startInstaller(quiet ? 'quiet' : 'open')) return;
  const open = main && !main.isDestroyed() && main.isVisible();
  if (quiet) remember({ back: { at: Date.now(), ...(open && { page: /#.*|$/.exec(main.webContents.getURL())[0], full: main.isFullScreen() }) } });
  app.quit();
}
let picking = false;
/** While a new version waits, the server hears once a minute how long nobody has touched the Mac. */
function watchForAway() {
  let locked = false, back = Date.now();
  const here = () => { back = Date.now(); };
  powerMonitor.on('lock-screen', () => { locked = true; });
  powerMonitor.on('unlock-screen', () => { locked = false; here(); });
  powerMonitor.on('resume', here);
  setInterval(() => { if (update?.onQuit && !picking && !quitting) server?.postMessage({ away: { locked, idle: Math.min(powerMonitor.getSystemIdleTime(), (Date.now() - back) / 1000 / PACE) } }); }, MIN * PACE);
}

// ---- The right place ----
const found = () => installed(['/Applications', path.join(app.getPath('home'), 'Applications')]);
/** Says whether one of the Mac's own tools did its job. */
const tool = (name, ...args) => new Promise((done) => execFile(`/usr/bin/${name}`, args, (e) => done(!e)));
/** Ends the version in Applications. It may have an update of its own waiting, which goes in when it quits. */
async function closeOld(at) {
  await tool('pkill', '-f', `${at}/Contents/MacOS/`);
  for (let i = 0; i < 100 && await tool('pgrep', '-f', `${at}/Contents/MacOS/|install\\.sh --swap`); i++) await sleep(200);
}
/** What macOS reads in an app's signature. It doesn't check whether the files still match. */
const signature = (at) => new Promise((done) => execFile('/usr/bin/codesign', ['-dvvv', at], (_e, _out, said) => done(said)));
/** The version in Applications takes over. macOS would run a downloaded one from a hidden place, so it loses that mark, as it does when it's moved.
 *  But only if it's the very same app as this one, which was allowed to open. About any other version, macOS asks as usual. */
async function handOver(at) {
  remember({ handed: Date.now() });
  if (sameApp(await signature(BUNDLE), await signature(at)) && await tool('codesign', '--verify', '--deep', at)) await tool('xattr', '-d', '-r', 'com.apple.quarantine', at);
  spawn('/usr/bin/open', [at], { detached: true, stdio: 'ignore' }).unref();
  app.quit();
  return false;
}
/** Offers to move this copy to Applications. stay: the version that was told not to. Returns true if this copy goes on where it is. */
async function settle(stay) {
  const here = app.getVersion(), plan = () => { there = found(); return welcome({ here, there: there?.version, stay, handed: Date.now() - saved.handed < MIN }); };
  let there, what = plan(), why = 'The older version is still open.';
  if (what === 'open') return handOver(there.path);
  if (what === 'stay') return true;
  const { response } = await dialog.showMessageBox(question({ here, there: there?.version }));
  if (response !== 0) { remember({ stay: here }); return true; }
  if (there) {
    await closeOld(there.path);
    what = plan();
    if (what === 'open') return handOver(there.path);
    // Electron only replaces what's in the Applications folder for everyone.
    if (there?.path.startsWith(app.getPath('home'))) await shell.trashItem(there.path).catch(() => {});
  }
  // The copy in Applications opens as soon as this one has quit.
  try { if (app.moveToApplicationsFolder({ conflictHandler: (conflict) => conflict === 'exists' })) return false; } catch (e) { why = `${e.message}.`; }
  dialog.showErrorBox('The app couldn’t be moved', `${why} Quit AI Command Center everywhere, then drag it to Applications in the Finder.`);
  return true;
}
const setUi = (patch) => server?.postMessage({ settings: { ui: patch } });

// ---- Windows ----
const WEB = { preload: PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false };
function lockDown(win) {
  const wc = win.webContents;
  const outside = (url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); };
  wc.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' }; });
  wc.on('will-navigate', (e, url) => { if (new URL(url).origin !== origin) { e.preventDefault(); outside(url); } });
  wc.on('did-fail-load', (_e, code, _d, _u, isMain) => { if (isMain && code !== -3 && !quitting) setTimeout(() => { if (!win.isDestroyed()) win.reload(); }, 1000); });
}
/** quiet: shows it without coming to the front. */
function openMain(to, quiet) {
  if (main && !main.isDestroyed()) {
    if (main.isMinimized()) main.restore();
    main.show(); main.focus();
    if (to) main.webContents.send('go', to);
    return;
  }
  const b = saved.main, seen = b && screen.getAllDisplays().some(({ workArea: w }) => b.x < w.x + w.width - 80 && b.x + b.width > w.x + 80 && b.y >= w.y - 10 && b.y < w.y + w.height - 80);
  main = new BrowserWindow({ width: 1280, height: 820, ...(seen ? b : {}), minWidth: 480, minHeight: 560, show: false, title: 'AI Command Center', backgroundColor: nativeTheme.shouldUseDarkColors ? '#0d0d0f' : '#ececed', ...(MAC ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 22, y: 23 } } : { icon: path.join(DIR, '..', 'web', 'icon.png') }), webPreferences: WEB });
  lockDown(main);
  main.once('ready-to-show', () => { if (quiet) main.showInactive(); else main.show(); if (quiet?.full) main.setFullScreen(true); placeWidgets(); });
  main.on('close', (e) => { remember({ main: main.getNormalBounds() }); if (MAC && !quitting) { e.preventDefault(); if (main.isFullScreen()) { main.once('leave-full-screen', () => main.hide()); main.setFullScreen(false); } else main.hide(); } });
  main.on('closed', () => { main = null; placeWidgets(); });
  for (const ev of ['focus', 'blur', 'hide', 'show', 'minimize', 'restore']) main.on(ev, () => setTimeout(placeWidgets, 60));
  main.loadURL(`${origin}/${to || ''}`);
}

// ---- The widget: one per display, on every Space, also over full-screen apps ----
/** The strip rests in the middle of its window, which has room for the opened card on both sides. The rest of it is see-through and lets clicks pass. */
const STAGE = { width: 840, height: 760 };
function newWidget(id) {
  const w = new BrowserWindow({ ...STAGE, show: false, frame: false, transparent: true, hasShadow: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, enableLargerThanScreen: true, skipTaskbar: true, acceptFirstMouse: true, alwaysOnTop: true, title: 'AI Command Center widget', ...(MAC && { type: 'panel', roundedCorners: false }), webPreferences: { ...WEB, backgroundThrottling: false } });
  w.setAlwaysOnTop(true, 'pop-up-menu');
  // Keeps the Dock icon: without skipTransformProcessType macOS would turn this into a background app.
  if (MAC) w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  w.setIgnoreMouseEvents(true, { forward: true });
  lockDown(w);
  w.strip = { width: 26, height: 174 };
  w.displayId = id;
  w.spot = saved.strips?.[id] || { x: 1, y: .5 };
  w.webContents.on('did-finish-load', () => { w.ready = true; w.told = ''; placeWidgets(); });
  w.on('closed', () => { clearInterval(w.moving); if (widgets.get(id) === w) widgets.delete(id); });
  w.loadURL(`${origin}/widget.html`);
  widgets.set(id, w);
  return w;
}
/** Puts the window where the strip belongs, and tells the page what it needs to know: the card opens towards the middle of the screen and stays on it. */
function place(w, d) {
  const a = d.workArea, { x: cx, y: cy } = point(w.spot, range(w.strip, a));
  w.setBounds({ x: cx - STAGE.width / 2, y: cy - STAGE.height / 2, ...STAGE });
  if (!w.ready || w.moving) return;
  // The system may have put the window somewhere else, so the page hears where the strip really is.
  const b = w.getBounds(), at = { side: w.spot.x < .5 ? 'left' : 'right', x: cx - b.x, y: cy - b.y, top: Math.max(0, a.y - b.y), bottom: Math.min(b.height, a.y + a.height - b.y) }, key = JSON.stringify(at);
  if (w.told !== key) { w.told = key; w.webContents.send('widget-place', at); }
}
function placeWidgets() {
  if (!origin || quitting) return;
  const displays = screen.getAllDisplays(), want = live?.ui.widget !== false;
  // The main window has the same widget in its corner, so the floating one steps aside there.
  const inUse = main && !main.isDestroyed() && main.isFocused() && main.isVisible();
  for (const [id, w] of widgets) if (!want || !displays.some((d) => d.id === id)) { widgets.delete(id); w.destroy(); }
  if (!want) return;
  for (const d of displays) {
    const w = widgets.get(d.id) || newWidget(d.id);
    if (!w.moving) place(w, d);
    const hide = inUse && screen.getDisplayMatching(main.getBounds()).id === d.id;
    if (hide) w.hide(); else if (w.ready && !w.isVisible()) { w.showInactive(); w.moveTop(); }
  }
}
/** Sixty times a second until step() says it's done. */
function move(w, step) {
  clearInterval(w.moving);
  w.moving = setInterval(() => { if (w.isDestroyed() || step() === false) { clearInterval(w.moving); w.moving = null; } }, 1000 / 60);
}
function drag(w, on) {
  const d = screen.getAllDisplays().find((x) => x.id === w.displayId);
  if (!d) return;
  const r = range(w.strip, d.workArea);
  if (on) {
    const p = screen.getCursorScreenPoint(), from = { ...w.spot };
    move(w, () => { const n = screen.getCursorScreenPoint(); w.spot = moved(from, r, n.x - p.x, n.y - p.y); place(w, d); });
    return;
  }
  // It glides to where it comes to rest.
  const to = settled(w.spot, r), from = { ...w.spot }, start = Date.now();
  remember({ strips: { ...saved.strips, [w.displayId]: to } });
  const still = systemPreferences.getAnimationSettings?.().prefersReducedMotion;
  move(w, () => {
    const t = still ? 1 : Math.min(1, (Date.now() - start) / 320), e = 1 - (1 - t) ** 3;
    w.spot = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e };
    if (t < 1) return place(w, d);
    clearInterval(w.moving); w.moving = null; placeWidgets();
  });
}

// ---- Notices ----
const notices = new Map(); // id → the notice on the screen. Without a reference, macOS would forget what a click on it means.
/** The page that shows this is in front right now. */
const looking = (to) => { if (!to || !main || main.isDestroyed() || !main.isFocused() || !main.isVisible()) return false; const at = /#[^?]*|$/.exec(main.webContents.getURL())[0]; try { return decodeURIComponent(at) === decodeURIComponent(to); } catch { return false; } };
/** Resolves with null once it's shown, or with the reason why macOS doesn't show it. */
function notice(n) {
  if (!Notification.isSupported()) return Promise.resolve('This computer can’t show notifications.');
  if (looking(n.to)) return Promise.resolve(null);
  notices.get(n.id)?.close();
  const x = new Notification({ title: n.title, ...(MAC && n.subtitle && { subtitle: n.subtitle }), body: !MAC && n.subtitle ? `${n.subtitle}\n${n.body || ''}` : n.body || '' });
  notices.delete(n.id); notices.set(n.id, x);
  if (notices.size > 60) notices.delete(notices.keys().next().value);
  x.on('click', () => { notices.delete(n.id); if (/^https:\/\//.test(n.url || '')) shell.openExternal(n.url); else openMain(n.to); });
  return new Promise((done) => {
    x.on('show', () => done(null));
    x.on('failed', (_e, why) => { console.error('Notification:', why); done(String(why || 'macOS didn’t show it.')); });
    setTimeout(() => done('macOS didn’t show it.'), 5000);
    x.show();
  });
}

// ---- A quick question, from any app ----
const ASK = { width: 640, height: 132, most: 620 };
let ask = null, keys = null, keysWork = false, holding = false;
/** Returns false if macOS or another app already uses these keys. */
function setKeys(next) {
  if (next === keys) return keysWork;
  if (keys && keysWork) globalShortcut.unregister(keys);
  keys = next; keysWork = false;
  try { keysWork = !!next && globalShortcut.register(next, toggleAsk); } catch { /* not a shortcut */ }
  return keysWork;
}
function toggleAsk() {
  if (!origin || quitting) return;
  if (ask?.isVisible()) return ask.hide();
  if (!ask) {
    ask = new BrowserWindow({ width: ASK.width, height: ASK.height, show: false, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, title: 'Quick question', backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1c1f' : '#ffffff', ...(MAC && { type: 'panel' }), webPreferences: WEB });
    ask.setAlwaysOnTop(true, 'floating');
    if (MAC) ask.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    lockDown(ask);
    // Clicking anywhere else puts it away. What you wrote and what's being answered stays.
    ask.on('blur', () => { if (ask?.isVisible() && !holding) ask.hide(); });
    ask.on('focus', () => { holding = false; });
    ask.on('closed', () => { ask = null; });
    ask.webContents.once('did-finish-load', appear);
    ask.loadURL(`${origin}/quick.html`);
  } else appear();
}
/** On the display where the pointer is, a little above the middle. */
function appear() {
  if (!ask) return;
  holding = false;
  const a = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea, b = ask.getBounds();
  ask.setBounds({ ...b, x: Math.round(a.x + (a.width - b.width) / 2), y: Math.round(a.y + a.height * .2) });
  ask.show(); ask.focus();
  ask.webContents.send('quick');
}

// ---- Menu bar and Dock ----
const left = (l) => l?.now;
const other = (l) => (l.short && l.long ? (l.now.label === l.long.label ? `, ${l.short.label} ${l.short.left}%` : `, week ${l.long.left}%`) : '');
/** Only if one of the two limits won't last until its reset at this pace. */
const ends = (l) => { const at = Math.min(...[l.short, l.long].map((w) => (w?.runsOutAt > Date.now() ? w.runsOutAt : Infinity))); return at < Infinity ? `, runs out around ${time(at)} at this pace` : ''; };
const time = (at) => new Intl.DateTimeFormat(undefined, new Date(at).toDateString() === new Date().toDateString() ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(at);
const GB = 2 ** 30, speed = (n) => (n < 999_500 ? `${Math.round(n / 1000)} KB/s` : `${(n / 1e6).toFixed(1)} MB/s`);
/** This computer's two lines in the menu. */
const machine = () => {
  const m = live.system?.memory, n = live.system?.network;
  return [
    m && `Memory: ${(m.used / GB).toFixed(1)} of ${Math.round(m.total / GB)} GB used${m.level ? `, pressure ${{ normal: 'normal', warning: 'high', critical: 'critical' }[m.level]}` : ''}`,
    n && `Network: ${speed(n.down)} down, ${speed(n.up)} up`,
  ].filter(Boolean);
};
/** Settings opens, looks for new versions right away and says what it found. */
const checkItem = () => ({ label: 'Check for Updates…', click: () => openMain('#/settings/updates?check=now') });
/** Only there when a new version is waiting. */
const restartItem = () => (update ? [{ label: 'Restart to Update', click: () => server?.postMessage({ restart: true }) }] : []);
let shown = '', listed = '', menuOpen = false;
function show() {
  if (!live) return;
  const base = JSON.stringify([live.ui, live.waiting, update?.version]);
  if (base !== shown) {
    shown = base;
    nativeTheme.themeSource = { light: 'light', dark: 'dark' }[live.ui.appearance] || 'system';
    if (MAC) app.dock?.setBadge(live.waiting ? String(live.waiting) : '');
    buildMenu();
    placeWidgets();
    setKeys(live.ui.quick || '');
  }
  showTray();
}
/** The menu bar item. An open menu is left alone and catches up when it closes. */
function showTray() {
  const lines = machine();
  const key = JSON.stringify([live.limits, live.ui, live.waiting, update?.version, live.sessions.map((s) => [s.id, s.title, s.detail, s.tasks]), lines]);
  if (menuOpen || key === listed) return;
  listed = key;
  if (!tray) {
    const icon = nativeImage.createFromPath(path.join(DIR, '..', 'assets', 'trayTemplate.png')); // picks up trayTemplate@2x.png too
    icon.setTemplateImage(true);
    tray = new Tray(icon);
    tray.setToolTip('AI Command Center');
  }
  const three = Object.entries(live.limits);
  if (MAC) tray.setTitle(live.ui.menuBar ? ` ${three.map(([, l]) => (left(l) ? `${left(l).left}%` : '–')).join('  ')}` : '', { fontType: 'monospacedDigit' });
  const menu = Menu.buildFromTemplate([
    ...three.map(([id, l]) => ({ label: `${l.name}: ${left(l) ? `${left(l).left}% left${left(l).resetsAt ? ` until ${time(left(l).resetsAt)}` : ''}${other(l)}${ends(l)}` : 'not known yet'}`, click: () => openMain(`#/usage/${id}`) })),
    { type: 'separator' },
    ...lines.map((label) => ({ label, click: () => openMain('#/usage/mac') })),
    ...(lines.length ? [{ type: 'separator' }] : []),
    ...live.sessions.slice(0, 5).map((s) => ({ label: `${s.title.length > 48 ? `${s.title.slice(0, 47).trimEnd()}…` : s.title}${s.tasks ? ` (${s.tasks.done} of ${s.tasks.total})` : ''}`, click: () => openMain(s.kind === 'group' ? `#/groups/${s.id}` : `#/chats/${encodeURIComponent(s.id)}`) })),
    ...(live.waiting ? [{ label: live.waiting === 1 ? '1 new reply' : `${live.waiting} new replies`, click: () => openMain('#/chats?show=waiting') }] : []),
    ...(live.sessions.length || live.waiting ? [{ type: 'separator' }] : []),
    { label: 'Open AI Command Center', click: () => openMain() },
    { label: 'Quick Question', ...(keysWork && { accelerator: keys, registerAccelerator: false }), click: toggleAsk },
    { label: 'New Group', click: () => openMain('#/groups/new') },
    { label: 'Show Widget', type: 'checkbox', checked: live.ui.widget, click: () => setUi({ widget: !live.ui.widget }) },
    { label: 'Settings…', click: () => openMain('#/settings') },
    checkItem(),
    ...restartItem(),
    { type: 'separator' },
    { label: 'Quit AI Command Center', click: () => app.quit() },
  ]);
  menu.on('menu-will-show', () => { menuOpen = true; });
  menu.on('menu-will-close', () => { menuOpen = false; setTimeout(show, 200); });
  tray.setContextMenu(menu);
}
function buildMenu() {
  const tab = (label, hash, n) => ({ label, accelerator: `CmdOrCtrl+${n}`, click: () => openMain(hash) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(MAC ? [{ label: app.name, submenu: [{ role: 'about' }, checkItem(), ...restartItem(), { type: 'separator' }, { label: 'Settings…', accelerator: 'Cmd+,', click: () => openMain('#/settings') }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] }] : []),
    { label: 'File', submenu: [{ label: 'New Group', accelerator: 'CmdOrCtrl+N', click: () => openMain('#/groups/new') }, { label: 'Connect or Import Chats…', click: () => openMain('#/settings/sync') }, { type: 'separator' }, MAC ? { role: 'close' } : { role: 'quit' }] },
    { role: 'editMenu' },
    { label: 'View', submenu: [tab('Home', '#/home', 1), tab('Groups', '#/groups', 2), tab('Chats', '#/chats', 3), tab('Usage', '#/usage', 4), tab('Projects', '#/projects', 5), { type: 'separator' }, { label: 'Split Screen', accelerator: 'CmdOrCtrl+\\', click: () => openMain(main && !main.isDestroyed() ? 'split' : '#/chats') }, { label: 'Show Widget', type: 'checkbox', checked: live?.ui.widget !== false, click: () => setUi({ widget: !live?.ui.widget }) }, { type: 'separator' }, { role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
  ]));
}

// ---- What the pages may ask for ----
const ours = (e) => { try { return new URL(e.senderFrame.url).origin === origin; } catch { return false; } };
const widgetOf = (e) => (ours(e) ? [...widgets.values()].find((w) => !w.isDestroyed() && w.webContents === e.sender) : null);
ipcMain.on('open-main', (e, to) => { if (ours(e) && /^#\/[\w/?=&%.:-]*$/.test(to)) openMain(to); });
ipcMain.on('widget-hit', (e, on) => { widgetOf(e)?.setIgnoreMouseEvents(!on, { forward: true }); });
ipcMain.on('widget-drag', (e, on) => { const w = widgetOf(e); if (w) drag(w, on === true); });
ipcMain.on('widget-size', (e, s) => { const w = widgetOf(e); if (!w || !(s.width > 0 && s.width <= STAGE.width && s.height > 0 && s.height <= STAGE.height)) return; w.strip = s; const d = screen.getAllDisplays().find((x) => x.id === w.displayId); if (d && !w.moving) place(w, d); });
ipcMain.handle('pick-folder', async (e) => { if (!ours(e)) return null; picking = true; try { const r = await dialog.showOpenDialog(main, { title: 'Choose folder', buttonLabel: 'Choose', properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? null : r.filePaths[0]; } finally { picking = false; } });
const asks = (e) => ours(e) && ask && !ask.isDestroyed() && e.sender === ask.webContents;
ipcMain.on('quick-size', (e, height) => { if (!asks(e) || !(height > 0)) return; const b = ask.getBounds(), h = Math.round(Math.min(ASK.most, Math.max(80, height))); if (h !== b.height) ask.setBounds({ ...b, height: h }); });
ipcMain.on('quick-close', (e) => { if (asks(e)) ask.hide(); });
/** While you choose a file, the window stays. */
ipcMain.on('quick-hold', (e) => { if (asks(e)) holding = true; });
ipcMain.handle('get-quick', (e) => (ours(e) ? { key: keys || '', works: keysWork } : null));
/** Tries the keys first, so Settings can say at once if another app has them. Then the ones from before stay. */
ipcMain.handle('set-quick', (e, key) => { if (!ours(e)) return false; const was = keys; if (setKeys(key) || !key) { listed = ''; showTray(); return true; } setKeys(was); return false; });
ipcMain.handle('test-notice', (e) => (ours(e) ? notice({ id: 'test', title: 'Notifications work', body: 'This is how AI Command Center tells you that an answer is ready.', to: '#/home' }) : null));
ipcMain.handle('save-file', async (e, name, text) => {
  if (!ours(e)) return null;
  picking = true;
  try {
    const r = await dialog.showSaveDialog(main, { defaultPath: name.replace(/[/\\:\0]/g, ' ').slice(0, 100), filters: [{ name: 'Markdown', extensions: ['md'] }, { name: 'Text', extensions: ['txt'] }] });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, text);
    return path.basename(r.filePath);
  } finally { picking = false; }
});
ipcMain.on('move-home', (e) => { if (ours(e) && ASTRAY) settle(); });
ipcMain.handle('get-login', (e) => ours(e) && app.getLoginItemSettings().openAtLogin);
ipcMain.handle('set-login', (e, on) => { if (!ours(e)) return false; app.setLoginItemSettings({ openAtLogin: on === true }); return app.getLoginItemSettings().openAtLogin; });

app.on('second-instance', () => { if (origin) openMain(); });
app.on('activate', () => { if (origin) openMain(); });
app.on('before-quit', () => { quitting = true; if (main && !main.isDestroyed()) remember({ main: main.getNormalBounds() }); });
app.on('will-quit', () => { globalShortcut.unregisterAll(); server?.kill(); if (update?.onQuit && !shutdown) startInstaller(); });
app.on('window-all-closed', () => { if (!MAC) app.quit(); });

app.whenReady().then(async () => {
  if (ASTRAY && (!(await settle(saved.stay)) || !app.requestSingleInstanceLock())) return app.quit();
  session.defaultSession.setPermissionRequestHandler((_wc, what, done) => done(what === 'clipboard-sanitized-write'));
  session.defaultSession.setPermissionCheckHandler((_wc, what) => what === 'clipboard-sanitized-write');
  buildMenu();
  try { await startServer(shellPath()); } catch (e) {
    dialog.showErrorBox('AI Command Center couldn’t start', e.message);
    quitting = true;
    return app.quit();
  }
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(ev, () => setTimeout(placeWidgets, 300));
  // Nothing is swapped while the Mac shuts down. There's another chance next time.
  powerMonitor.on('shutdown', () => { shutdown = true; });
  // While the Mac slept, the connection to the mailbox went stale without anyone noticing.
  powerMonitor.on('resume', () => server?.postMessage({ wake: true }));
  if (!DEMO) watchForAway();
  // Opened by the login item: only the widget and the menu bar item, no window in the way. After an update that went in by itself
  // it's the same, unless the window was open.
  const { back } = saved;
  if (back) remember({ back: undefined });
  if (Date.now() - back?.at < 10 * MIN) { if (back.page !== undefined) openMain(back.page, back); }
  else if (!app.getLoginItemSettings().wasOpenedAtLogin) openMain();
  placeWidgets();
});
