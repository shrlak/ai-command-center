// The Mac app: one main window, a floating widget on every display, and a menu bar item.
import { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, nativeTheme, powerMonitor, screen, session, shell, systemPreferences, utilityProcess } from 'electron';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { moved, point, range, settled } from './place.mjs';

const MAC = process.platform === 'darwin';
const DIR = import.meta.dirname;
const PRELOAD = path.join(DIR, 'preload.cjs');
const DEMO = process.argv.includes('--demo');
if (process.env.ACC_USER_DATA) app.setPath('userData', process.env.ACC_USER_DATA);
if (DEMO) app.setPath('userData', `${app.getPath('userData')} Sample`);
if (!app.requestSingleInstanceLock()) app.exit(0);
/** The app itself, as a new version would replace it. The sample never replaces anything. */
const BUNDLE = DEMO ? '' : process.env.ACC_BUNDLE || (MAC && /^(\/.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(process.execPath)?.[1]) || '';

let origin = null, server = null, main = null, tray = null, live = null, update = null, quitting = false, crashes = 0;
const widgets = new Map();
const STATE = path.join(app.getPath('userData'), 'windows.json');
const saved = (() => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } })();
const remember = (patch) => { Object.assign(saved, patch); try { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(saved)); } catch { /* only window positions */ } };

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
      if (m.restart && startInstaller(true)) app.quit();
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
/** Starts the new version's installer. It waits until this app has quit, swaps the two, and opens the new one if asked to. */
function startInstaller(reopen) {
  if (!update || installing) return false;
  const keep = Object.fromEntries(['HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'PATH'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  const child = spawn('/bin/bash', [update.script, '--swap'], { cwd: '/', detached: true, stdio: 'ignore', env: { ...keep, ...update.env, ACC_PID: String(process.pid), ACC_REOPEN: reopen ? '1' : '' } });
  child.on('error', () => { installing = false; });
  child.unref();
  return (installing = true);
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
function openMain(to) {
  if (main && !main.isDestroyed()) {
    if (main.isMinimized()) main.restore();
    main.show(); main.focus();
    if (to) main.webContents.send('go', to);
    return;
  }
  const b = saved.main, seen = b && screen.getAllDisplays().some(({ workArea: w }) => b.x < w.x + w.width - 80 && b.x + b.width > w.x + 80 && b.y >= w.y - 10 && b.y < w.y + w.height - 80);
  main = new BrowserWindow({ width: 1280, height: 820, ...(seen ? b : {}), minWidth: 480, minHeight: 560, show: false, title: 'AI Command Center', backgroundColor: nativeTheme.shouldUseDarkColors ? '#0d0d0f' : '#ececed', ...(MAC ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 22, y: 23 } } : { icon: path.join(DIR, '..', 'web', 'icon.png') }), webPreferences: WEB });
  lockDown(main);
  main.once('ready-to-show', () => { main.show(); placeWidgets(); });
  main.on('close', (e) => { remember({ main: main.getNormalBounds() }); if (MAC && !quitting) { e.preventDefault(); if (main.isFullScreen()) { main.once('leave-full-screen', () => main.hide()); main.setFullScreen(false); } else main.hide(); } });
  main.on('closed', () => { main = null; placeWidgets(); });
  for (const ev of ['focus', 'blur', 'hide', 'show', 'minimize', 'restore']) main.on(ev, () => setTimeout(placeWidgets, 60));
  main.loadURL(`${origin}/${to || ''}`);
}

// ---- The widget: one per display, on every Space, also over full-screen apps ----
/** The strip rests in the middle of its window, which has room for the opened card on both sides. The rest of it is see-through and lets clicks pass. */
const STAGE = { width: 760, height: 760 };
function newWidget(id) {
  const w = new BrowserWindow({ ...STAGE, show: false, frame: false, transparent: true, hasShadow: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, enableLargerThanScreen: true, skipTaskbar: true, acceptFirstMouse: true, alwaysOnTop: true, title: 'AI Command Center widget', ...(MAC && { type: 'panel', roundedCorners: false }), webPreferences: { ...WEB, backgroundThrottling: false } });
  w.setAlwaysOnTop(true, 'pop-up-menu');
  // Keeps the Dock icon: without skipTransformProcessType macOS would turn this into a background app.
  if (MAC) w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  w.setIgnoreMouseEvents(true, { forward: true });
  lockDown(w);
  w.strip = { width: 26, height: 150 };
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

// ---- Menu bar and Dock ----
const left = (l) => l?.short ?? l?.long;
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
    ...three.map(([id, l]) => ({ label: `${l.name}: ${left(l) ? `${left(l).left}% left${left(l).resetsAt ? ` until ${time(left(l).resetsAt)}` : ''}${l.short && l.long ? `, week ${l.long.left}%` : ''}` : 'not known yet'}`, click: () => openMain(`#/usage/${id}`) })),
    { type: 'separator' },
    ...lines.map((label) => ({ label, click: () => openMain('#/usage/mac') })),
    ...(lines.length ? [{ type: 'separator' }] : []),
    ...live.sessions.slice(0, 5).map((s) => ({ label: `${s.title.length > 48 ? `${s.title.slice(0, 47).trimEnd()}…` : s.title}${s.tasks ? ` (${s.tasks.done} of ${s.tasks.total})` : ''}`, click: () => openMain(s.kind === 'group' ? `#/groups/${s.id}` : `#/chats/${encodeURIComponent(s.id)}`) })),
    ...(live.waiting ? [{ label: live.waiting === 1 ? '1 chat is waiting for you' : `${live.waiting} chats are waiting for you`, click: () => openMain('#/chats?show=waiting') }] : []),
    ...(live.sessions.length || live.waiting ? [{ type: 'separator' }] : []),
    { label: 'Open AI Command Center', click: () => openMain() },
    { label: 'New Group', click: () => openMain('#/groups/new') },
    { label: 'Show Widget', type: 'checkbox', checked: live.ui.widget, click: () => setUi({ widget: !live.ui.widget }) },
    { label: 'Settings…', click: () => openMain('#/settings') },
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
    ...(MAC ? [{ label: app.name, submenu: [{ role: 'about' }, ...restartItem(), { type: 'separator' }, { label: 'Settings…', accelerator: 'Cmd+,', click: () => openMain('#/settings') }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] }] : []),
    { label: 'File', submenu: [{ label: 'New Group', accelerator: 'CmdOrCtrl+N', click: () => openMain('#/groups/new') }, { label: 'Connect or Import Chats…', click: () => openMain('#/settings/sync') }, { type: 'separator' }, MAC ? { role: 'close' } : { role: 'quit' }] },
    { role: 'editMenu' },
    { label: 'View', submenu: [tab('Home', '#/home', 1), tab('Groups', '#/groups', 2), tab('Chats', '#/chats', 3), tab('Usage', '#/usage', 4), tab('Projects', '#/projects', 5), { type: 'separator' }, { label: 'Show Widget', type: 'checkbox', checked: live?.ui.widget !== false, click: () => setUi({ widget: !live?.ui.widget }) }, { type: 'separator' }, { role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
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
ipcMain.handle('pick-folder', async (e) => { if (!ours(e)) return null; const r = await dialog.showOpenDialog(main, { title: 'Choose folder', buttonLabel: 'Choose', properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? null : r.filePaths[0]; });
ipcMain.handle('get-login', (e) => ours(e) && app.getLoginItemSettings().openAtLogin);
ipcMain.handle('set-login', (e, on) => { if (!ours(e)) return false; app.setLoginItemSettings({ openAtLogin: on === true }); return app.getLoginItemSettings().openAtLogin; });

app.on('second-instance', () => { if (origin) openMain(); });
app.on('activate', () => { if (origin) openMain(); });
app.on('before-quit', () => { quitting = true; if (main && !main.isDestroyed()) remember({ main: main.getNormalBounds() }); });
app.on('will-quit', () => { server?.kill(); if (update?.onQuit && !shutdown) startInstaller(false); });
app.on('window-all-closed', () => { if (!MAC) app.quit(); });

app.whenReady().then(async () => {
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
  // Opened by the login item: only the widget and the menu bar item, no window in the way.
  if (!app.getLoginItemSettings().wasOpenedAtLogin) openMain();
  placeWidgets();
});
