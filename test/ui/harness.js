'use strict';
// Loads the real renderer in a headless browser with a fake window.lightsOut in
// place of the preload bridge. The fake runs the real controller, so only the
// side effects are pretend.
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { pathToFileURL } = require('url');
const { loadSound } = require('../../src/main/audio-files.js');

const root = path.join(__dirname, '..', '..');
const rendererUrl = (file) => pathToFileURL(path.join(root, 'src', 'renderer', file)).href;

function loadPlaywright() {
  const tries = [() => require('playwright')];
  if (process.env.PLAYWRIGHT_PATH) tries.unshift(() => require(process.env.PLAYWRIGHT_PATH));
  tries.push(() => require(path.join(execSync('npm root -g').toString().trim(), 'playwright')));
  for (const attempt of tries) {
    try { return attempt(); } catch { /* next */ }
  }
  throw new Error('Playwright not found. Run `npm install`, or set PLAYWRIGHT_PATH.');
}

async function launch() {
  const { chromium } = loadPlaywright();
  try {
    return await chromium.launch();
  } catch {
    return chromium.launch({ channel: 'msedge' }); // Windows already has Edge
  }
}

const shared = ['time', 'engine', 'settings-schema', 'words', 'activity', 'controller']
  .map((name) => fs.readFileSync(path.join(root, 'src', 'shared', name + '.js'), 'utf8'))
  .join('\n;\n');

// Runs in the page, before the page's own scripts.
function stub(config) {
  const calls = { power: [], start: [], saved: [], window: [], notify: [], snooze: [] };
  const fake = {
    calls,
    unsaved: config.unsaved || { unsaved: false, failed: false, titles: [] },
    job: { ok: true, running: true, idle: false },
    jobs: config.jobs || [
      { name: 'HandBrake', detail: 'CPU 62% · 18.4 MB/s' },
      { name: 'steam', detail: 'CPU 9% · 42.0 MB/s' },
      { name: 'blender', detail: 'CPU 31%' },
      { name: 'firefox', detail: 'CPU 4% · 120 KB/s' }
    ],
    listFails: !!config.listFails
  };
  window.__fake = fake;
  const load = () => JSON.parse(localStorage.getItem('lo-settings') || 'null') || config.settings || {};
  let controller = null;
  const listeners = [];
  const settingsListeners = [];
  window.__push = (next) => settingsListeners.forEach((fn) => fn(next));

  function ready() {
    if (controller) return controller;
    const { schema } = window.LO;
    controller = window.LO.controller.createController({
      checkUnsaved: async () => fake.unsaved,
      runPower: async (action, options) => { calls.power.push({ action, dryRun: options.dryRun }); },
      sampleJob: async () => fake.job,
      notify: (title) => calls.notify.push(title),
      emit: (snap) => listeners.forEach((fn) => fn(snap)),
      isDryRun: () => config.dryRun !== false,
      // config.hibernate: false simulates a PC with hibernate turned off.
      canHibernate: () => config.hibernate !== false
    });
    fake.controller = controller;
    fake.settings = () => schema.sanitizeSettings(load());
    setInterval(() => { if (controller.isActive()) controller.tick(); }, 250);
    return controller;
  }

  window.lightsOut = {
    getInitial: async () => ({ snapshot: ready().snapshot(), settings: fake.settings() }),
    saveSettings: async (patch) => {
      calls.saved.push(patch);
      const next = Object.assign(fake.settings(), window.LO.schema.sanitizePatch(patch));
      localStorage.setItem('lo-settings', JSON.stringify(next));
      return next;
    },
    start: async (request) => {
      calls.start.push(request);
      // Like the main process: the warning length comes from the saved settings.
      return ready().start(Object.assign({}, request, { warnSeconds: fake.settings().warnSeconds }));
    },
    cancel: async () => ready().cancel(),
    snooze: async (minutes) => { calls.snooze.push(minutes); return ready().snooze(minutes); },
    openApp: async () => calls.window.push('open-app'),
    loadSound: async (scene) => {
      const base64 = await window.__readSound(scene);
      return base64 ? Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)) : null;
    },
    hidePanel: async () => calls.window.push('hide-panel'),
    onSettings: (fn) => { settingsListeners.push(fn); return () => {}; },
    dismiss: async () => ready().dismiss(),
    listProcesses: async () => (fake.listFails ? { ok: false, items: [] } : { ok: true, items: fake.jobs }),
    minimize: async () => calls.window.push('minimize'),
    close: async () => calls.window.push('close'),
    // Phone remote: what the main process would report.
    remoteInfo: async () => (config.remote ? Object.assign({}, config.remote, calls.forgot ? { phones: 0 } : {}) : { on: false, phones: 0 }),
    remoteForget: async () => { calls.forgot = true; return Object.assign({}, config.remote, { phones: 0 }); },
    onRemote: () => () => {},
    // About: config.update is what "Check for updates" finds ({ state, latest }).
    appInfo: async () => ({ version: config.version }),
    checkUpdate: async () => { (calls.updateChecks = calls.updateChecks || []).push(1); return Object.assign({ current: '1.0.0' }, config.update || { state: 'latest', latest: '1.0.0' }); },
    openLink: async (name) => { (calls.links = calls.links || []).push(name); return true; },
    onState: (fn) => { listeners.push(fn); return () => {}; }
  };
}

/** A page showing the app, with a controllable clock. */
async function openApp(browser, { config = {}, time, file = 'index.html', reducedMotion = 'no-preference', deviceScaleFactor = 1 } = {}) {
  const context = await browser.newContext({
    viewport: { 'index.html': { width: 420, height: 810 }, 'panel.html': { width: 280, height: 344 } }[file] || { width: 1280, height: 720 },
    reducedMotion,
    deviceScaleFactor
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    // Font stylesheets are absent until `npm install`; that is expected.
    if (m.type() === 'error' && !/ERR_FILE_NOT_FOUND/.test(m.text())) errors.push(m.text());
  });
  // The clock only moves when a test moves it, so slow machines cannot flake.
  const start = (time || new Date(2026, 10, 28, 22, 0, 0)).getTime();
  await page.clock.install({ time: start - 1000 });
  await page.clock.pauseAt(start);
  await page.exposeFunction('__readSound', async (scene) => {
    const bytes = await loadSound(scene);
    return bytes && bytes.toString('base64');
  });
  // The app's real version, as the About section would show it.
  const withVersion = Object.assign({ version: require('../../package.json').version }, config);
  await page.addInitScript({ content: shared + '\n;(' + stub.toString() + ')(' + JSON.stringify(withVersion) + ');' });
  await page.goto(rendererUrl(file));
  await page.waitForFunction((name) => {
    if (name === 'index.html') return document.getElementById('clockText').textContent !== '';
    if (name === 'panel.html') return document.getElementById('start').textContent !== '';
    return true;
  }, file);
  return { page, context, errors };
}

module.exports = { launch, openApp, root };
