'use strict';
// Electron main process. It owns the timer; the renderer only draws it.
const electron = require('electron');
const fs = require('fs');
const path = require('path');
const { fileURLToPath } = require('url');

// `screen` and `powerMonitor` are reached through `electron.` later: they may
// only be touched once the app is ready.
const { app, BrowserWindow, ipcMain, Notification, powerSaveBlocker, Menu } = electron;

const time = require('../shared/time.js');
const schema = require('../shared/settings-schema.js');
const { resolveDryRun } = require('../shared/power-commands.js');
const { createController } = require('../shared/controller.js');
const { createSettingsStore } = require('./settings.js');
const { createTray } = require('./tray.js');
const { createPanel } = require('./panel.js');
const { loadSound } = require('./audio-files.js');
const { runPower } = require('./power.js');
const { checkUnsaved } = require('./unsaved.js');
const { listBusy, sampleJob } = require('./processes.js');
const { runScript } = require('./powershell.js');
const { createRemote } = require('./remote.js');
const updates = require('./updates.js');
const qrcode = require('qrcode-generator');

const APP_ID = 'com.lightsout.timer';
const RENDERER_DIR = path.join(__dirname, '..', 'renderer');
const PRELOAD = path.join(__dirname, '..', 'preload.js');
const BG = '#0B1026';

let win = null;
let tray = null;
let panel = null;
let store = null;
let controller = null;
let remote = null;
let goodnightWindows = [];
let appZoom = 1;
let blockerId = null;
let ticker = null;
let quitting = false;
let cleaning = false;
let cleanedUp = false;
let canHibernate = null; // null until Windows has answered; then true or false

/**
 * Ask Windows whether this PC can hibernate (turned off on many laptops). Read-only,
 * no admin rights. If the answer changes, the windows update their notes at once.
 */
async function checkHibernate() {
  try {
    const caps = await runScript('powercaps');
    const next = typeof caps.hibernate === 'boolean' ? caps.hibernate : null;
    if (next !== canHibernate) {
      canHibernate = next;
      if (controller) broadcast(controller.snapshot());
    }
  } catch (e) {
    console.warn('Could not read the power options: ' + e.message);
  }
}

const isDryRun = () => resolveDryRun({
  env: process.env, settingsDryRun: store.get().dryRun, isPackaged: app.isPackaged
});

function lockDown(w) {
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (event) => event.preventDefault());
}

const webPreferences = (extra) => Object.assign({
  preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true,
  backgroundThrottling: false, spellcheck: false
}, extra);

function showWindow({ focus = true } = {}) {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  if (focus) {
    win.show();
    win.focus();
  } else if (!win.isVisible()) win.showInactive();
}

/** What closing the window does: 'quit', 'hide' (a timer runs) or 'tray' (the phone remote is on). */
function onClose({ quitting, timerActive, remoteOn }) {
  if (quitting) return 'quit';
  if (timerActive) return 'hide';
  if (remoteOn) return 'tray'; // the phone must still reach it
  return 'quit';
}

// Minimizing sends the app to the tray (the moon by the clock), not the
// taskbar. The first time ever, a notification says where it went: Windows
// often tucks tray icons away behind the ^ arrow.
function hideToTray() {
  if (!win || win.isDestroyed()) return;
  win.hide();
  if (!store.get().trayHintShown) {
    store.update({ trayHintShown: true });
    notify('Lights Out is in the tray', 'It keeps running by the clock. Double-click the moon icon to open it again.');
  }
}

// Start with Windows. Only the installed app registers itself: a development
// run would register electron.exe. Started this way it stays in the tray.
const LOGIN_ARGS = ['--hidden'];
const startedHidden = process.argv.includes('--hidden');

/**
 * Where Windows should start it from. The portable version runs from a temporary
 * copy, so it registers the portable file itself (electron-builder names it in
 * PORTABLE_EXECUTABLE_FILE); the installed app uses its own path as usual.
 */
function loginItem(extra = {}) {
  const portable = process.env.PORTABLE_EXECUTABLE_FILE;
  return Object.assign({ args: LOGIN_ARGS }, portable ? { path: portable } : {}, extra);
}

function applyStartWithWindows(on) {
  if (!app.isPackaged || typeof app.setLoginItemSettings !== 'function') return;
  try {
    app.setLoginItemSettings(loginItem({ openAtLogin: !!on }));
  } catch (e) {
    console.warn('Could not change Start with Windows: ' + e.message);
  }
}

/** The switch shows what Windows really does (it can be turned off in Task Manager). */
function syncStartWithWindows() {
  if (!app.isPackaged || typeof app.getLoginItemSettings !== 'function') return;
  try {
    const on = !!app.getLoginItemSettings(loginItem()).openAtLogin;
    if (on !== store.get().startWithWindows) store.update({ startWithWindows: on });
  } catch (e) {
    console.warn('Could not read Start with Windows: ' + e.message);
  }
}

/**
 * The installer's choices, read once on the first start: it leaves
 * install-options.json in the settings folder when Start with Windows was ticked.
 */
function applyInstallOptions() {
  const file = path.join(app.getPath('userData'), 'install-options.json');
  let options = null;
  try {
    options = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return; // no file (the usual case) or a broken one
  } finally {
    try { fs.unlinkSync(file); } catch {}
  }
  if (options && options.startWithWindows === true) applySettings({ startWithWindows: true });
}

function createWindow() {
  const fit = time.fitWindow(electron.screen.getPrimaryDisplay().workAreaSize);
  appZoom = fit.zoom;
  win = new BrowserWindow({
    width: fit.width,
    height: fit.height,
    useContentSize: true,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    backgroundColor: BG,
    title: 'Lights Out',
    // The .ico holds every size drawn on its own, so the taskbar icon stays sharp.
    icon: path.join(__dirname, '..', '..', 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: webPreferences({ zoomFactor: fit.zoom })
  });
  lockDown(win);
  win.loadFile(path.join(RENDERER_DIR, 'index.html'));
  win.once('ready-to-show', () => {
    win.webContents.setZoomFactor(fit.zoom);
    if (!startedHidden) win.show();
  });
  // Closing while a timer runs, or while the phone remote is on (so the phone can
  // still reach it), hides to the tray instead. Quit from the tray menu.
  win.on('close', (event) => {
    const what = onClose({ quitting, timerActive: controller.isActive(), remoteOn: !!(remote && remote.isOn()) });
    if (what === 'quit') return;
    event.preventDefault();
    if (what === 'hide') win.hide();
    else hideToTray();
  });
  // Minimized from the taskbar or with Win+Down: to the tray as well.
  win.on('minimize', () => hideToTray());
  // Never block a Windows log-off or shutdown.
  win.on('query-session-end', () => { quitting = true; });
  win.on('session-end', () => { quitting = true; });
  win.on('closed', () => {
    win = null;
    app.quit();
  });
}

/** At zero the whole screen goes black with "Goodnight". */
function syncGoodnight(snap) {
  const wanted = snap.phase === 'goodnight' || snap.phase === 'acting';
  if (wanted && goodnightWindows.length === 0) {
    goodnightWindows = electron.screen.getAllDisplays().map((display) => {
      const w = new BrowserWindow({
        ...display.bounds,
        frame: false,
        resizable: false,
        movable: false,
        minimizable: false,
        skipTaskbar: true,
        show: false,
        transparent: true,
        hasShadow: false,
        enableLargerThanScreen: true,
        webPreferences: webPreferences()
      });
      lockDown(w);
      w.setAlwaysOnTop(true, 'screen-saver');
      w.setBounds(display.bounds);
      w.loadFile(path.join(RENDERER_DIR, 'goodnight.html'));
      w.once('ready-to-show', () => {
        if (w.isDestroyed()) return;
        w.show();
        w.webContents.send('state', controller.snapshot());
      });
      // Never block a Windows shutdown with the black screen.
      w.on('query-session-end', () => { quitting = true; });
      w.on('session-end', () => { quitting = true; });
      // Alt+F4 on the black screen means "keep my PC on".
      w.on('close', (event) => {
        if (quitting || controller.snapshot().phase === 'acting') return;
        event.preventDefault();
        controller.cancel();
      });
      return w;
    });
  } else if (!wanted && goodnightWindows.length > 0) {
    closeGoodnight();
  }
}

function closeGoodnight() {
  for (const w of goodnightWindows) if (!w.isDestroyed()) w.destroy();
  goodnightWindows = [];
}

/** Every window that shows timer state. */
function allPages() {
  return [win, panel && panel.window(), ...goodnightWindows].filter((w) => w && !w.isDestroyed());
}

let lastPhase = 'idle';
function broadcast(snap) {
  syncGoodnight(snap);
  for (const w of allPages()) w.webContents.send('state', snap);
  if (tray) tray.update(snap);
  // Back from sleep, or the action failed: make the result visible.
  if (snap.phase === 'done' && lastPhase !== 'done') showWindow();
  lastPhase = snap.phase;
}

function setActive(active) {
  if (active && blockerId === null) {
    // Keep Windows from idle-sleeping, which would pause the timer.
    blockerId = powerSaveBlocker.start('prevent-app-suspension');
  } else if (!active && blockerId !== null) {
    powerSaveBlocker.stop(blockerId);
    blockerId = null;
  }
}

function notify(title, body) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body });
  n.on('click', () => showWindow());
  n.show();
}

/** Only our own pages. Paths are compared, not URL strings, whose escaping can differ. */
function trusted(event) {
  const url = event && event.senderFrame && event.senderFrame.url;
  if (typeof url !== 'string' || !url.startsWith('file:')) return false;
  try {
    return path.dirname(fileURLToPath(url)).toLowerCase() === RENDERER_DIR.toLowerCase();
  } catch {
    return false;
  }
}

function handle(channel, fn) {
  ipcMain.handle(channel, (event, payload) => {
    if (!trusted(event)) throw new Error('Untrusted sender');
    return fn(payload, event);
  });
}

function registerIpc() {
  handle('get-initial', () => ({ settings: store.get(), snapshot: controller.snapshot() }));
  handle('save-settings', (patch, event) => applySettings(patch, event.sender));
  handle('start', (request) => startTimer(request));
  handle('remote-info', () => remoteInfo());
  handle('remote-forget', () => {
    if (remote) remote.forgetAll();
    return remoteInfo();
  });
  handle('cancel', () => controller.cancel());
  handle('snooze', (minutes) => controller.snooze(minutes));
  handle('open-app', () => {
    if (panel) panel.hide();
    showWindow();
  });
  handle('load-sound', (scene) => loadSound(scene));
  handle('hide-panel', () => { if (panel) panel.hide(); });
  handle('dismiss', () => controller.dismiss());
  handle('list-processes', async () => {
    try {
      return { ok: true, items: await listBusy() };
    } catch (e) {
      console.warn('Could not list processes: ' + e.message);
      return { ok: false, items: [] };
    }
  });
  handle('minimize', () => hideToTray());
  handle('close', () => { if (win) win.close(); });
  handle('app-info', () => ({ version: app.getVersion() }));
  handle('check-update', () => updates.checkForUpdate({ current: app.getVersion() }));
  // Only the named pages in updates.LINKS; the page can't ask for any other address.
  handle('open-link', (name) => {
    if (!Object.prototype.hasOwnProperty.call(updates.LINKS, name)) return false;
    electron.shell.openExternal(updates.LINKS[name]);
    return true;
  });
}

/**
 * Save a settings change from a window (sender) or the phone (no sender) and
 * pass it on. Echoing to the sender could undo a newer click.
 */
function applySettings(patch, sender = null) {
  const settings = store.update(patch);
  const has = (key) => patch && Object.prototype.hasOwnProperty.call(patch, key);
  if (has('startWithWindows')) applyStartWithWindows(settings.startWithWindows);
  if (has('phoneRemote')) setRemote(settings.phoneRemote);
  for (const w of allPages()) {
    if (w.webContents !== sender) w.webContents.send('settings', settings);
  }
  return settings;
}

/** Start a timer from a window or the phone: one path, one set of checks. */
async function startTimer(request) {
  // Waiting for a program that is not running would shut down a minute later.
  const checked = schema.sanitizeStartRequest(request);
  if (checked && checked.mode === 'done') {
    const state = await sampleJob(checked.jobName);
    if (!state.ok) return { ok: false, error: 'Could not read the running programs.' };
    if (!state.running) return { ok: false, error: checked.jobName + ' is not running.' };
  }
  quitting = false; // in case Windows once began, then abandoned, a log-off
  checkHibernate(); // hibernate may have been switched on or off since the app started
  // The warning length comes from the saved settings, not from the page.
  const withWarning = request && typeof request === 'object' && !Array.isArray(request)
    ? Object.assign({}, request, { warnSeconds: store.get().warnSeconds }) : request;
  return controller.start(withWarning);
}

// ---- phone remote ----------------------------------------------------------

let remoteError = null;
async function setRemote(on) {
  if (!remote) return;
  if (on) {
    const r = await remote.enable();
    // Switched off again before it finished starting: that's not an error.
    remoteError = r.ok || r.cancelled ? null : 'The phone remote could not start: ' + r.error;
  } else {
    remoteError = null;
    await remote.disable();
  }
  if (win && !win.isDestroyed()) win.webContents.send('remote', remoteInfo());
}

/** What Settings shows: on/off, the pairing link as a QR grid, paired phones. */
function remoteInfo() {
  if (!remote) return { on: false, phones: 0 };
  const info = remote.pairingInfo();
  info.error = remoteError;
  if (info.url) {
    const q = qrcode(0, 'M');
    q.addData(info.url);
    q.make();
    const n = q.getModuleCount();
    info.qr = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => (q.isDark(r, c) ? '1' : '0')).join(''));
  }
  return info;
}

async function cleanUp() {
  if (ticker) clearInterval(ticker);
  if (remote) await remote.disable();
  ticker = null;
  controller.cancel();
  closeGoodnight();
  if (panel) panel.destroy();
  setActive(false);
  if (tray) tray.destroy();
  tray = null;
}

function init() {
  Menu.setApplicationMenu(null);
  store = createSettingsStore(path.join(app.getPath('userData'), 'settings.json'));
  controller = createController({
    canHibernate: () => canHibernate,
    checkUnsaved: () => checkUnsaved(),
    runPower: (action, options) => runPower(action, options),
    sampleJob: (name) => sampleJob(name),
    notify,
    onWarning: () => showWindow({ focus: false }),
    onActive: setActive,
    emit: broadcast,
    isDryRun,
    log: (message) => console.warn(message)
  });

  remote = createRemote({
    snapshot: () => controller.snapshot(),
    settings: () => store.get(),
    saveSettings: (patch) => applySettings(patch),
    start: (request) => startTimer(request),
    snooze: (minutes) => controller.snooze(minutes),
    cancel: () => controller.cancel(),
    dismiss: () => controller.dismiss(),
    file: path.join(app.getPath('userData'), 'phones.json'),
    onChange: () => { if (win && !win.isDestroyed()) win.webContents.send('remote', remoteInfo()); },
    log: (message) => console.warn(message)
  });
  if (store.get().phoneRemote) setRemote(true);
  registerIpc();
  syncStartWithWindows();
  applyInstallOptions();
  createWindow();
  panel = createPanel(electron, {
    webPreferences: webPreferences({ zoomFactor: appZoom }),
    zoom: appZoom,
    page: path.join(RENDERER_DIR, 'panel.html'),
    prepare: lockDown,
    // It may have missed changes while hidden or before it existed.
    onShow: (w) => {
      w.webContents.send('settings', store.get());
      w.webContents.send('state', controller.snapshot());
    },
    isQuitting: () => quitting,
    setQuitting: () => { quitting = true; }
  });
  tray = createTray(electron, {
    onPanel: (bounds) => panel.toggle(bounds),
    onSnooze: () => controller.snooze(),
    onCancel: () => controller.cancel(),
    onOpen: () => {
      panel.hide();
      showWindow();
    },
    onQuit: () => app.quit()
  });
  tray.update(controller.snapshot());

  ticker = setInterval(() => { if (controller.isActive()) controller.tick(); }, 250);
  electron.powerMonitor.on('resume', () => controller.resume());
  checkHibernate();

  if (isDryRun()) console.log('Lights Out is in DRY RUN mode: power actions are only logged.');
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // The taskbar remembers an icon per app ID. Development runs (plain
  // Electron, its atom icon) get their own ID, so they never leave that icon
  // behind for the real app. Must match "appId" in package.json.
  app.setAppUserModelId(app.isPackaged ? APP_ID : APP_ID + '.dev');
  // The ambient sound must be able to start without a fresh click.
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  app.on('second-instance', () => showWindow());
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (event) => {
    quitting = true;
    if (cleanedUp || !controller) return;
    event.preventDefault();
    if (cleaning) return; // a second quit request while the first is working
    cleaning = true;
    cleanUp()
      .catch((e) => console.warn('Cleanup failed: ' + e.message))
      .then(() => {
        cleanedUp = true;
        app.quit();
      });
  });
  app.whenReady().then(init);
}

module.exports = { trusted, onClose };
