'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { runPower } = require('../src/main/power.js');
const { runScript, scriptPath } = require('../src/main/powershell.js');
const { checkUnsaved } = require('../src/main/unsaved.js');
const { listBusy, sampleJob } = require('../src/main/processes.js');
const { createSettingsStore } = require('../src/main/settings.js');
const { createTray } = require('../src/main/tray.js');
const { createPanel } = require('../src/main/panel.js');

const quiet = () => {};

test('dry run never executes anything', async () => {
  for (const dryRun of [true, undefined, null, 0, 'false']) {
    let calls = 0;
    const logs = [];
    await runPower('shutdown', { dryRun, execFile: () => calls++, log: (m) => logs.push(m) });
    assert.equal(calls, 0, String(dryRun));
    assert.match(logs[0], /DRY RUN.*shutdown\.exe \/s \/t 0/);
  }
});

test('real run uses execFile with fixed arguments', async () => {
  const calls = [];
  await runPower('hibernate', {
    dryRun: false, log: quiet,
    execFile: (file, args, options, done) => { calls.push({ file, args }); done(null, '', ''); }
  });
  assert.match(calls[0].file, /System32\\shutdown\.exe$/);
  assert.deepEqual(calls[0].args, ['/h']);
});

test('a failed command rejects with its message', async () => {
  await assert.rejects(
    runPower('hibernate', { dryRun: false, log: quiet, execFile: (f, a, o, done) => done(new Error('x'), '', 'Hibernation is not enabled.') }),
    /Hibernation is not enabled/
  );
  await assert.rejects(runPower('rm -rf', { dryRun: false }), /Unknown power action/);
});

test('sleep: really sleeps via the bundled script, and reports when Windows refuses', async () => {
  const calls = [];
  const fake = (stdout) => (file, args, options, done) => { calls.push({ file, args, options }); done(null, stdout, ''); };
  await runPower('sleep', { dryRun: false, log: quiet, execFile: fake('{"ok":true}') });
  assert.match(calls[0].file, /System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/);
  assert.deepEqual(calls[0].args.slice(0, 5), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File']);
  assert.match(calls[0].args[5], /scripts[\\/]sleep\.ps1$/);
  assert.equal(fs.existsSync(calls[0].args[5]), true);
  assert.ok(calls[0].options.timeout >= 12 * 3600 * 1000, 'it only returns after the PC wakes');
  await assert.rejects(runPower('sleep', { dryRun: false, log: quiet, execFile: fake('{"ok":false,"error":"Windows did not go to sleep."}') }), /did not go to sleep/);
  await assert.rejects(runPower('sleep', { dryRun: false, log: quiet, execFile: fake('garbage') }), /did not go to sleep/);
  // Dry run only logs it.
  const logs = [];
  await runPower('sleep', { dryRun: true, log: (m) => logs.push(m), execFile: () => { throw new Error('ran'); } });
  assert.match(logs[0], /DRY RUN.*powershell\.exe.*sleep\.ps1/);
  // The script asks for sleep (Suspend), never hibernate, and says whether it worked.
  const ps = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'scripts', 'sleep.ps1'), 'utf8');
  assert.match(ps, /SetSuspendState\(\[System\.Windows\.Forms\.PowerState\]::Suspend, \$false, \$false\)/);
  const code = ps.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n'); // comments may name them
  assert.doesNotMatch(code, /Hibernate|rundll32|shutdown/i);
});

test('PowerShell is called with a fixed command line', async () => {
  let seen;
  const result = await runScript('processes', {
    env: { LO_TEST: '40' },
    execFile: (file, args, options, done) => { seen = { file, args, options }; done(null, '﻿{"cores":4}\r\n'); }
  });
  assert.deepEqual(result, { cores: 4 });
  assert.match(seen.file, /System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/);
  assert.deepEqual(seen.args.slice(0, 5), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File']);
  assert.equal(seen.args.length, 6);
  assert.equal(seen.options.env.LO_TEST, '40');
  assert.ok(seen.options.timeout > 0);
  await assert.rejects(runScript('processes', { execFile: (f, a, o, done) => done(null, 'garbage') }), /unreadable/);
  assert.throws(() => scriptPath('../../evil'));
  assert.throws(() => scriptPath('volume'), /Unknown script/);
});

test('every bundled script exists', () => {
  for (const name of ['windows', 'processes']) assert.ok(fs.existsSync(scriptPath(name)), name);
});

test('unsaved check fails safe', async () => {
  const failed = { unsaved: true, failed: true, titles: [] };
  assert.deepEqual(await checkUnsaved({ run: async () => { throw new Error('timeout'); }, log: quiet }), failed);
  assert.deepEqual(await checkUnsaved({ run: async () => [] }), failed);
  assert.equal((await checkUnsaved({ run: async () => [{ title: 'Program Manager' }] })).unsaved, false);
});

test('process list and sampling', async () => {
  const run = async () => ({ cores: 2, rows: [{ name: 'steam', cpu: 40, io: 2000000 }] });
  assert.equal((await listBusy({ run }))[0].name, 'steam');
  assert.equal((await sampleJob('steam', { run })).idle, false);
  await assert.rejects(listBusy({ run: async () => ({ rows: [] }) }));
  assert.deepEqual(await sampleJob('steam', { run: async () => { throw new Error('x'); }, log: quiet }), { ok: false });
  assert.deepEqual(await sampleJob('steam', { run: async () => ({}), log: quiet }), { ok: false });
});

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lights-out-'));

test('settings round-trip', () => {
  const dir = tmp();
  const file = path.join(dir, 'nested', 'settings.json');
  const store = createSettingsStore(file, { log: quiet });
  store.update({ scene: 'aurora', mode: 'at', sel: 'custom', customMinutes: 150, atH: 6, atM: 45, ending: 'hibernate', jobName: 'steam' });
  const again = createSettingsStore(file, { log: quiet }).get();
  assert.deepEqual(
    [again.scene, again.mode, again.sel, again.customMinutes, again.atH, again.atM, again.ending, again.jobName],
    ['aurora', 'at', 'custom', 150, 6, 45, 'hibernate', 'steam']
  );
  assert.equal(fs.existsSync(file + '.tmp'), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('settings: corrupt file falls back and is kept aside', () => {
  const dir = tmp();
  const file = path.join(dir, 'settings.json');
  for (const junk of ['{ not json', '[1,2]', 'null', '']) {
    fs.writeFileSync(file, junk);
    const store = createSettingsStore(file, { log: quiet });
    assert.equal(store.get().scene, 'moon');
    assert.equal(fs.readFileSync(file + '.bad', 'utf8'), junk);
    store.update({ scene: 'cat' });
    assert.equal(createSettingsStore(file, { log: quiet }).get().scene, 'cat');
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('settings: hand-edited dryRun survives saves', () => {
  const dir = tmp();
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, '﻿{"dryRun":true}');
  const store = createSettingsStore(file, { log: quiet });
  assert.equal(store.get().dryRun, true);
  store.update({ dryRun: false, scene: 'cat' });
  assert.equal(store.get().dryRun, true);
  assert.equal(createSettingsStore(file, { log: quiet }).get().dryRun, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('settings from an earlier version: removed options are dropped', () => {
  const dir = tmp();
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, '{"scene":"cat","volFade":true,"dim":true,"pendingVolume":42}');
  const store = createSettingsStore(file, { log: quiet });
  assert.deepEqual([store.get().scene, 'volFade' in store.get(), 'dim' in store.get()], ['cat', false, false]);
  store.update({ volFade: true, scene: 'rain' });
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(['volFade' in saved, 'pendingVolume' in saved, saved.scene], [false, false, 'rain']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('settings: an unwritable location does not throw', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'file'), '');
  const store = createSettingsStore(path.join(dir, 'file', 'settings.json'), { log: quiet });
  assert.equal(store.update({ scene: 'cat' }).scene, 'cat');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('tray card: a double-click before it has loaded does not leave it on top', () => {
  const made = [];
  class FakeWindow {
    constructor(options) {
      this.options = options;
      this.shown = 0;
      this.ready = [];
      this.webContents = {};
      made.push(this);
    }
    loadFile() {}
    once(name, fn) { if (name === 'ready-to-show') this.ready.push(fn); }
    on() {}
    setBounds(b) { this.area = b; }
    show() { this.shown++; }
    focus() {}
    moveTop() {}
    setAlwaysOnTop() {}
    hide() {}
    isVisible() { return false; }
    isDestroyed() { return false; }
  }
  const screen = { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 800, height: 600 } }) };
  const panel = createPanel({ BrowserWindow: FakeWindow, screen }, {
    webPreferences: {}, page: 'panel.html', prepare: quiet, onShow: quiet, isQuitting: () => false, setQuitting: quiet, zoom: 0.5, later: quiet
  });
  panel.toggle(); // first click of a double-click
  panel.hide(); // the double-click opens the app
  made[0].ready.forEach((fn) => fn());
  assert.equal(made[0].shown, 0);
  assert.deepEqual([made[0].options.width, made[0].area.height], [140, 172], 'scaled with the app');
});

test('tray card comes to the front, above the taskbar hidden-icons panel', () => {
  const log = [];
  const timers = [];
  let visible = false;
  class FakeWindow {
    constructor() { this.webContents = {}; this.ready = []; }
    loadFile() {}
    once(name, fn) { if (name === 'ready-to-show') this.ready.push(fn); }
    on() {}
    setBounds() {}
    setAlwaysOnTop(on, level) { log.push('onTop:' + on + ':' + level); }
    show() { visible = true; log.push('show'); }
    moveTop() { log.push('moveTop'); }
    focus() { log.push('focus'); }
    hide() { visible = false; log.push('hide'); }
    isVisible() { return visible; }
    isDestroyed() { return false; }
  }
  const screen = { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 800, height: 600 } }) };
  let win;
  const panel = createPanel({ BrowserWindow: class extends FakeWindow { constructor(o) { super(o); win = this; } }, screen }, {
    webPreferences: {}, page: 'panel.html', prepare: quiet, onShow: quiet, isQuitting: () => false, setQuitting: quiet,
    later: (fn, ms) => timers.push({ fn, ms })
  });
  panel.toggle({ x: 700, y: 560, width: 24, height: 24 });
  win.ready.forEach((fn) => fn());
  assert.deepEqual(log, ['onTop:true:pop-up-menu', 'show', 'moveTop', 'focus']);
  assert.equal(timers.length, 1);
  assert.ok(timers[0].ms > 0 && timers[0].ms < 300, 'raised again quickly');
  timers[0].fn();
  assert.deepEqual(log.slice(-1), ['moveTop'], 'moved to the top again, without taking focus again');
  assert.equal(log.filter((x) => x === 'focus').length, 1, 'focus asked for once');
  panel.hide();
  const before = log.length;
  timers[0].fn(); // a late raise after the card was hidden
  assert.equal(log.length, before, 'a hidden card is not brought back');
});

test('tray menu and tooltip follow the timer', () => {
  const log = { images: 0, menus: [], tips: [] };
  const clicked = [];
  const events = {};
  const panelClicks = [];
  class Tray {
    getBounds() { return { x: 1, y: 2, width: 16, height: 16 }; }
    on(name, fn) { events[name] = fn; }
    setImage() { log.images++; }
    setToolTip(t) { log.tips.push(t); }
    popUpContextMenu(m) { log.menus.push(m); }
    destroy() {}
  }
  const tray = createTray(
    { Tray, Menu: { buildFromTemplate: (t) => t }, nativeImage: { createFromBitmap: () => ({ addRepresentation() {} }) } },
    { onPanel: (b) => panelClicks.push(b), onSnooze: () => clicked.push('snooze'), onCancel: () => clicked.push('cancel'), onOpen: quiet, onQuit: quiet }
  );
  tray.update({ phase: 'idle', ratio: 1 });
  tray.update({ phase: 'idle', ratio: 1 });
  assert.equal(log.tips.length, 1, 'only set on changes');
  tray.update({ phase: 'running', ratio: 0.5, remainingMs: 60000 });
  events['right-click']();
  const menu = log.menus.at(-1);
  assert.deepEqual(menu.filter((i) => i.label).map((i) => i.label), ['1:00 left', '+15 min', 'Cancel timer', 'Open Lights Out', 'Quit']);
  menu.find((i) => i.label === '+15 min').click();
  menu.find((i) => i.label === 'Cancel timer').click();
  assert.deepEqual(clicked, ['snooze', 'cancel']);
  events.click();
  assert.equal(panelClicks[0].width, 16, 'a click opens the card');
  assert.equal(log.images, 1);
});

test('updates: version compare and the GitHub check', async () => {
  const updates = require('../src/main/updates.js');
  assert.equal(updates.compare('1.1.0', '1.0.9') > 0, true);
  assert.equal(updates.compare('v1.0.0', '1.0.0'), 0);
  assert.equal(updates.compare('1.0.10', '1.0.9') > 0, true);
  assert.ok(Number.isNaN(updates.compare('1.0.0-beta', '1.0.0')));
  const reply = (body, ok = true) => async (url, options) => {
    assert.equal(url, updates.LATEST_API);
    assert.equal(options.headers['User-Agent'], 'Lights-Out');
    return { ok, json: async () => body };
  };
  assert.deepEqual(await updates.checkForUpdate({ current: '1.0.0', fetch: reply({ tag_name: 'v1.1.0' }) }), { state: 'update', current: '1.0.0', latest: '1.1.0' });
  assert.deepEqual(await updates.checkForUpdate({ current: '1.0.0', fetch: reply({ tag_name: 'v1.0.0' }) }), { state: 'latest', current: '1.0.0', latest: '1.0.0' });
  assert.equal((await updates.checkForUpdate({ current: '1.1.0', fetch: reply({ tag_name: 'v1.0.0' }) })).state, 'latest');
  // A private repo, no network or a strange reply: never throws, just "error".
  assert.equal((await updates.checkForUpdate({ current: '1.0.0', fetch: reply({}, false) })).state, 'error');
  assert.equal((await updates.checkForUpdate({ current: '1.0.0', fetch: reply({ tag_name: 'nightly' }) })).state, 'error');
  assert.equal((await updates.checkForUpdate({ current: '1.0.0', fetch: async () => { throw new Error('offline'); } })).state, 'error');
});

test('updates: the links point at this project on GitHub', () => {
  const { LINKS } = require('../src/main/updates.js');
  const pkg = require('../package.json');
  const repo = pkg.repository.url.replace(/^git\+/, '').replace(/\.git$/, '');
  for (const url of Object.values(LINKS)) assert.ok(url === repo || url.startsWith(repo + '/'), url);
});
