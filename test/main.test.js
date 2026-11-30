'use strict';
// Boots src/main/main.js against a fake Electron and a fake child_process, so
// the wiring (IPC, window, tray, quit) is exercised without running Electron.
// Nothing real is ever executed here.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const childProcess = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { EventEmitter } = require('events');

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lights-out-main-'));
const executed = [];
const fakePower = { hibernate: true }; // what powercaps.ps1 "finds"

childProcess.execFile = (file, args, options, done) => {
  executed.push({ file: path.win32.basename(file), args });
  const script = path.basename(String(args.at(-1)));
  let out = '';
  if (script === 'windows.ps1') out = '[{"title":"Program Manager"}]';
  if (script === 'processes.ps1') out = '{"cores":4,"rows":[{"name":"steam","cpu":50,"io":1000}]}';
  if (script === 'powercaps.ps1') out = JSON.stringify({ hibernate: fakePower.hibernate, sleep: true });
  setImmediate(done, null, out, '');
};

const app = new EventEmitter();
const state = { windows: [], handlers: {}, quitCalls: 0, exited: false, blockers: [], notes: [], trayMenu: null, trayEvents: {}, tooltip: '', trayGone: false };

app.isPackaged = false;
app.requestSingleInstanceLock = () => true;
app.setAppUserModelId = (id) => { state.aumid = id; };
app.commandLine = { appendSwitch: () => {} };
state.login = [];
app.setLoginItemSettings = (o) => state.login.push(o);
app.getLoginItemSettings = () => ({ openAtLogin: state.login.length ? state.login.at(-1).openAtLogin : false });
app.getPath = () => userData;
app.getVersion = () => '1.0.0';
app.whenReady = () => Promise.resolve();
app.quit = () => {
  state.quitCalls++;
  let prevented = false;
  app.emit('before-quit', { preventDefault: () => { prevented = true; } });
  if (!prevented) state.exited = true;
};

class FakeWindow extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.visible = false;
    this.alive = true;
    this.sent = [];
    this.webContents = Object.assign(new EventEmitter(), {
      send: (channel, data) => this.sent.push([channel, data]),
      setWindowOpenHandler: () => {},
      setZoomFactor: () => {}
    });
    this.once('newListener', () => {});
    state.windows.push(this);
  }
  loadFile(file) { this.file = path.basename(file); setImmediate(() => this.emit('ready-to-show')); }
  show() { this.visible = true; }
  showInactive() { this.visible = true; }
  hide() { this.visible = false; }
  focus() {}
  moveTop() {}
  setAlwaysOnTop(on, level) { this.onTop = level; }
  restore() {}
  minimize() {}
  isMinimized() { return false; }
  isVisible() { return this.visible; }
  isDestroyed() { return !this.alive; }
  destroy() { this.alive = false; }
  close() {
    let prevented = false;
    this.emit('close', { preventDefault: () => { prevented = true; } });
    if (!prevented) {
      this.alive = false;
      this.emit('closed');
    }
  }
  loadURL() {}
  setIgnoreMouseEvents() {}
  getBounds() { return this.options; }
  setAlwaysOnTop() {}
  setOpacity() {}
  setBounds() {}
}

class FakeNotification extends EventEmitter {
  static isSupported() { return true; }
  constructor(options) { super(); this.options = options; }
  show() { state.notes.push(this.options.title); }
}

const electron = {
  app,
  BrowserWindow: FakeWindow,
  ipcMain: { handle: (channel, fn) => { state.handlers[channel] = fn; } },
  Notification: FakeNotification,
  powerMonitor: new EventEmitter(),
  powerSaveBlocker: { start: () => { state.blockers.push('start'); return 1; }, stop: () => state.blockers.push('stop') },
  screen: Object.assign(new EventEmitter(), {
    getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1040 } }),
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1032 } }),
    getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } }]
  }),
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t },
  Tray: class {
    getBounds() { return { x: 1800, y: 1040, width: 24, height: 40 }; }
    on(name, fn) { state.trayEvents[name] = fn; }
    setImage() {}
    setToolTip(t) { state.tooltip = t; }
    popUpContextMenu(m) { state.trayMenu = m; }
    destroy() { state.trayGone = true; }
  },
  nativeImage: { createFromBitmap: () => ({ addRepresentation() {} }) },
  shell: { openExternal: (url) => { (state.opened = state.opened || []).push(url); } }
};

const originalLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (request === 'electron') return electron;
  return originalLoad.call(this, request, ...rest);
};

delete process.env.LIGHTS_OUT_DRY_RUN;
console.log = () => {};
// The installer left its choices behind (Start with Windows ticked).
fs.writeFileSync(path.join(userData, 'install-options.json'), '{"startWithWindows":true}');
const main = require('../src/main/main.js');
const openTrayMenu = () => { state.trayEvents['right-click'](); return state.trayMenu; };

const senderUrl = pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'index.html')).href;
const invoke = (channel, payload, url = senderUrl, sender) =>
  Promise.resolve().then(() => state.handlers[channel]({ senderFrame: { url }, sender }, payload));
const mainWindow = () => state.windows.find((w) => w.file === 'index.html');

test.after(() => fs.rmSync(userData, { recursive: true, force: true }));

test('screen and powerMonitor are not touched before the app is ready', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
  assert.doesNotMatch(source, /\{[^}]*\b(screen|powerMonitor)\b[^}]*\}\s*=\s*electron/);
});

test('the taskbar app ID matches the installer, and development runs use their own', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(state.aumid, pkg.build.appId + '.dev', 'this test run is a development run');
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
  assert.match(source, new RegExp("const APP_ID = '" + pkg.build.appId.replace(/./g, '\.') + "'"));
});

test('the installer Start with Windows choice is used once, then the note is removed', async () => {
  await settle();
  assert.equal(fs.existsSync(path.join(userData, 'install-options.json')), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).startWithWindows, true);
  await invoke('save-settings', { startWithWindows: false });
});

test('window is locked down', async () => {
  await settle();
  const w = mainWindow();
  assert.equal(w.options.frame, false);
  assert.equal(w.options.width, 420);
  assert.equal(w.options.height, 810);
  const prefs = w.options.webPreferences;
  assert.deepEqual([prefs.contextIsolation, prefs.nodeIntegration, prefs.sandbox], [true, false, true]);
  assert.equal(w.visible, true);
});

test('IPC refuses other senders', async () => {
  for (const url of ['https://example.com/', 'file:///C:/other.html', '']) {
    await assert.rejects(invoke('start', { mode: 'time', minutes: 15, ending: 'shutdown' }, url), /Untrusted/);
  }
  assert.equal(main.trusted({}), false);
  // Same file, escaped or capitalised differently, is still ours.
  const odd = senderUrl.replace('index.html', 'goodnight.html').replace(/renderer/, 'Renderer') + '?x#y';
  assert.equal(main.trusted({ senderFrame: { url: odd } }), true);
  assert.equal(main.trusted({ senderFrame: { url: senderUrl.replace('index.html', 'scenes/pixel.js') } }), false);
  assert.equal(main.trusted({ senderFrame: null }), false);
});

test('preload channels all have handlers', () => {
  const preload = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.js'), 'utf8');
  const used = [...preload.matchAll(/call\('([a-z-]+)'/g)].map((m) => m[1]);
  // Each page that listens for something must have it sent by main.
  assert.match(preload, /ipcRenderer\.on\('settings'/);
  assert.deepEqual(used.sort(), Object.keys(state.handlers).sort());
});

test('settings are saved and bad values dropped', async () => {
  const saved = await invoke('save-settings', { scene: 'rain', ending: 'sleep', dryRun: false, atH: 99 });
  assert.equal(saved.scene, 'rain');
  assert.notEqual(saved.atH, 99);
  const onDisk = JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8'));
  assert.equal(onDisk.scene, 'rain');
  assert.equal(onDisk.dryRun, false);
});

test('processes are listed', async () => {
  const reply = await invoke('list-processes');
  assert.equal(reply.ok, true);
  assert.equal(reply.items[0].name, 'steam');
});

test('while a timer runs, close hides to the tray; cancel releases everything', async () => {
  assert.equal((await invoke('start', { mode: 'time', minutes: 15, ending: 'shutdown' })).ok, true);
  assert.equal((await invoke('start', { mode: 'time', minutes: 15, ending: 'shutdown' })).ok, false);
  await settle();
  const w = mainWindow();
  await invoke('close');
  assert.equal(w.alive, true);
  assert.equal(w.visible, false);
  assert.match(openTrayMenu()[0].label, /left$/);
  assert.match(state.tooltip, /left \(dry run\)$/);
  assert.equal(state.blockers.at(-1), 'start');
  openTrayMenu().find((i) => i.label === 'Open Lights Out').click();
  assert.equal(w.visible, true);
  openTrayMenu().find((i) => i.label === 'Cancel timer').click();
  assert.equal(state.blockers.at(-1), 'stop');
  assert.equal(openTrayMenu()[0].label, 'No timer running');
  assert.equal(w.sent.at(-1)[1].phase, 'idle');
  assert.equal(w.sent.at(-1)[1].dryRun, true, 'unpackaged runs are dry runs');
});

test('minimizing hides to the tray; the hint shows only the first time ever', async () => {
  const w = mainWindow();
  const settingsFile = path.join(userData, 'settings.json');
  const hints = () => state.notes.filter((t) => t === 'Lights Out is in the tray').length;
  assert.equal(w.visible, true);
  await invoke('minimize');
  assert.equal(w.visible, false, 'the − button hides it');
  assert.equal(w.alive, true);
  assert.equal(hints(), 1);
  assert.equal(JSON.parse(fs.readFileSync(settingsFile, 'utf8')).trayHintShown, true, 'remembered across restarts');
  state.trayEvents['double-click']();
  assert.equal(w.visible, true, 'double-clicking the tray icon brings it back');
  w.emit('minimize'); // from the taskbar or Win+Down
  assert.equal(w.visible, false);
  openTrayMenu().find((i) => i.label === 'Open Lights Out').click();
  assert.equal(w.visible, true);
  assert.equal(hints(), 1, 'no second hint');
  assert.deepEqual(state.windows.filter((x) => x.file === 'index.html').length, 1, 'still the same window');
});

test('the warning length comes from Settings, never from the page', async () => {
  await invoke('save-settings', { warnSeconds: 180 });
  assert.equal((await invoke('start', { mode: 'time', minutes: 15, ending: 'shutdown', warnSeconds: 30 })).ok, true);
  await settle();
  assert.equal(mainWindow().sent.filter((m) => m[0] === 'state').at(-1)[1].warnMs, 180000);
  await invoke('cancel');
  await invoke('save-settings', { warnSeconds: 60 });
});

test('Start with Windows: the installed app registers itself, hidden; a dev run does not', async () => {
  await invoke('save-settings', { startWithWindows: true });
  assert.equal(state.login.length, 0, 'development runs never register electron.exe');
  app.isPackaged = true;
  try {
    await invoke('save-settings', { startWithWindows: true });
    assert.deepEqual(state.login.at(-1), { openAtLogin: true, args: ['--hidden'] });
    await invoke('save-settings', { startWithWindows: false });
    assert.deepEqual(state.login.at(-1), { openAtLogin: false, args: ['--hidden'] });
    await invoke('save-settings', { sound: true });
    assert.equal(state.login.length, 2, 'other settings leave it alone');
    // The portable version registers the portable file, not its temporary copy.
    process.env.PORTABLE_EXECUTABLE_FILE = 'D:\\Tools\\Lights-Out-Portable-1.0.0.exe';
    await invoke('save-settings', { startWithWindows: true });
    assert.deepEqual(state.login.at(-1), { openAtLogin: true, args: ['--hidden'], path: 'D:\\Tools\\Lights-Out-Portable-1.0.0.exe' });
    await invoke('save-settings', { startWithWindows: false });
    delete process.env.PORTABLE_EXECUTABLE_FILE;
  } finally {
    app.isPackaged = false;
  }
});

test('"when done" refuses a program that is not running', async () => {
  const gone = await invoke('start', { mode: 'done', jobName: 'closed-already', ending: 'shutdown' });
  assert.deepEqual(gone, { ok: false, error: 'closed-already is not running.' });
  assert.equal((await invoke('start', { mode: 'done', jobName: 'steam', ending: 'shutdown' })).ok, true);
  await invoke('cancel');
});

test('waking from sleep asks the timer to re-check', async () => {
  await invoke('start', { mode: 'time', minutes: 15, ending: 'shutdown' });
  const before = mainWindow().sent.length;
  electron.powerMonitor.emit('resume');
  assert.ok(mainWindow().sent.length > before);
  await invoke('cancel');
});

test('tray card: opens on click, stays in step, never closes the app', async () => {
  state.trayEvents.click();
  await settle();
  const card = state.windows.find((w) => w.file === 'panel.html');
  assert.ok(card && card.visible);
  assert.equal(card.options.skipTaskbar, true);
  assert.deepEqual([card.options.webPreferences.contextIsolation, card.options.webPreferences.nodeIntegration, card.options.webPreferences.sandbox], [true, false, true]);
  assert.deepEqual(card.sent.map((s) => s[0]).slice(-2), ['settings', 'state']);
  assert.ok(card.x === undefined);

  // A change made in the card reaches the main window but is not echoed back.
  const main = mainWindow();
  const cardUrl = senderUrl.replace('index.html', 'panel.html');
  const before = card.sent.length;
  await invoke('save-settings', { sel: 60 }, cardUrl, card.webContents);
  assert.equal(main.sent.at(-1)[0], 'settings');
  assert.equal(card.sent.length, before);

  await invoke('start', { mode: 'time', minutes: 15, ending: 'shutdown' }, cardUrl);
  await invoke('snooze', 30, cardUrl);
  assert.ok(card.sent.at(-1)[1].remainingMs > 44 * 60000);
  await invoke('cancel', undefined, cardUrl);

  card.emit('blur');
  assert.equal(card.visible, false);
  state.trayEvents.click(); // the same click that blurred it
  assert.equal(card.visible, false);
  await new Promise((resolve) => setTimeout(resolve, 350));
  state.trayEvents.click();
  assert.equal(card.visible, true);
  card.close();
  assert.equal(card.alive, true, 'Alt+F4 only hides it');
  assert.equal(card.visible, false);
  await invoke('open-app', undefined, cardUrl);
  assert.equal(main.visible, true);
});

test('quitting mid-timer cleans up, and no power command ever ran', async () => {
  await invoke('start', { mode: 'time', minutes: 15, ending: 'shutdown' });
  await settle();
  app.quit();
  app.quit(); // a second request while cleaning up
  await settle();
  await settle();
  assert.equal(state.exited, true);
  assert.equal(state.trayGone, true);
  assert.equal(state.blockers.at(-1), 'stop');
  assert.ok(executed.every((c) => c.file === 'powershell.exe'), JSON.stringify(executed.map((c) => c.file)));
});

test('About: version, and links only to the named GitHub pages', async () => {
  assert.deepEqual(await invoke('app-info'), { version: '1.0.0' });
  state.opened = [];
  assert.equal(await invoke('open-link', 'releases'), true);
  for (const bad of ['https://evil.example/', 'constructor', '__proto__', '', null, 42]) {
    assert.equal(await invoke('open-link', bad), false, String(bad));
  }
  assert.deepEqual(state.opened, ['https://github.com/RikkYS/lights-out/releases/latest']);
  await assert.rejects(invoke('open-link', 'repo', 'https://example.com/'), /Untrusted/);
});

test('closing the window: stays in the tray while a timer runs or the phone remote is on', () => {
  assert.equal(main.onClose({ quitting: false, timerActive: false, remoteOn: false }), 'quit');
  assert.equal(main.onClose({ quitting: false, timerActive: true, remoteOn: false }), 'hide');
  assert.equal(main.onClose({ quitting: false, timerActive: false, remoteOn: true }), 'tray', 'the phone can still reach it');
  assert.equal(main.onClose({ quitting: true, timerActive: true, remoteOn: true }), 'quit', 'Quit and Windows log-off always win');
});

test('a PC with hibernate turned off: the app knows, and checks again on every start', async () => {
  await settle();
  assert.equal(mainWindow().sent.filter((m) => m[0] === 'state').at(-1)[1].hibernateOff, false, 'this fake PC can hibernate');
  fakePower.hibernate = false;
  assert.equal((await invoke('start', { mode: 'time', minutes: 15, ending: 'hibernate' })).ok, true);
  await settle();
  await settle();
  const snap = mainWindow().sent.filter((m) => m[0] === 'state').at(-1)[1];
  assert.equal(snap.hibernateOff, true);
  await invoke('cancel');
  fakePower.hibernate = true;
  assert.ok(executed.some((c) => String(c.args.at(-1)).endsWith('powercaps.ps1')));
});
