'use strict';
// The phone remote: the server's safety rules, pairing, the API, and the real
// phone page in a browser against the real timer logic (dry run, fake power).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createRemote, isPrivate, isLocalHost, homeAddresses, phoneName } = require('../src/main/remote.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lights-out-remote-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

function request(port, method, route, { headers = {}, body, host, from } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({
      host: '127.0.0.1', port, method, path: route, localAddress: from,
      headers: Object.assign({ Host: host || '127.0.0.1:' + port }, data ? { 'Content-Length': data.length } : {}, headers)
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}
const json = (token) => Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {});

function makeRemote(extra = {}) {
  const calls = { saved: [], start: [], snooze: [], cancel: 0, dismiss: 0 };
  const clock = { t: 1000000 };
  const settings = { scene: 'moon', ending: 'shutdown', sel: 30, customMinutes: 90, sound: true, jobName: 'secret-app' };
  const remote = createRemote({
    snapshot: () => ({ phase: 'running', remainingMs: 600000, ratio: 0.5, check: { pending: false, unsaved: true, failed: false, titles: ['Bank statement.xlsx - Excel'] } }),
    settings: () => settings,
    saveSettings: (patch) => { calls.saved.push(patch); Object.assign(settings, patch); },
    start: async (r) => { calls.start.push(r); return { ok: true }; },
    snooze: (m) => calls.snooze.push(m),
    cancel: () => { calls.cancel++; },
    dismiss: () => { calls.dismiss++; },
    file: path.join(dir, 'phones-' + Math.random().toString(36).slice(2) + '.json'),
    log: () => {},
    ...extra
  }, { host: '127.0.0.1', port: 0, now: () => clock.t, interfaces: { 'Wi-Fi': [{ family: 'IPv4', address: '192.168.1.20', internal: false }] } });
  return { remote, calls, clock, settings };
}
const codeOf = (info) => /#pair=([A-Z0-9]+)$/.exec(info.url)[1];

test('addresses: home networks only, and only local names', () => {
  for (const a of ['192.168.1.5', '10.0.0.2', '172.16.4.1', '172.31.255.1', '127.0.0.1', '::1', '::ffff:192.168.0.9', 'fe80::1', 'fd12::3']) assert.equal(isPrivate(a), true, a);
  for (const a of ['8.8.8.8', '172.32.0.1', '11.1.1.1', '::ffff:1.2.3.4', '2001:db8::1', '', undefined]) assert.equal(isPrivate(a), false, String(a));
  for (const h of ['192.168.1.20:47800', 'localhost:47800', 'my-pc.local', '[::1]:47800']) assert.equal(isLocalHost(h), true, h);
  for (const h of ['evil.example.com', 'evil.example.com:47800', '8.8.8.8:47800', 'localhost.evil.com', '']) assert.equal(isLocalHost(h), false, h);
});

test('the PC\'s home address: Wi-Fi or cable first, virtual adapters left out', () => {
  assert.deepEqual(homeAddresses({
    'vEthernet (WSL)': [{ family: 'IPv4', address: '172.20.0.1', internal: false }],
    'Loopback': [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    'Ethernet 2': [{ family: 'IPv4', address: '169.254.3.3', internal: false }],
    'Wi-Fi': [{ family: 'IPv6', address: 'fe80::1', internal: false }, { family: 'IPv4', address: '192.168.1.20', internal: false }],
    'Some VPN': [{ family: 'IPv4', address: '10.8.0.2', internal: false }]
  }), ['192.168.1.20']);
  assert.equal(phoneName('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'), 'iPhone');
  assert.equal(phoneName('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit'), 'Pixel 8');
  assert.equal(phoneName('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit'), 'Android phone');
});

test('serves only its own files, with a strict page policy', async () => {
  const { remote } = makeRemote();
  const { port } = await remote.enable();
  try {
    const page = await request(port, 'GET', '/');
    assert.equal(page.status, 200);
    assert.match(page.headers['content-type'], /text\/html/);
    assert.match(page.headers['content-security-policy'], /default-src 'self'/);
    assert.equal(page.headers['x-frame-options'], 'DENY');
    assert.match(page.text, /Pair this phone/);
    assert.equal((await request(port, 'GET', '/lib/pixel.js')).status, 200);
    const manifest = await request(port, 'GET', '/manifest.webmanifest');
    assert.equal(manifest.status, 200);
    assert.deepEqual(manifest.json.icons.map((i) => i.sizes), ['192x192', '512x512']);
    for (const icon of ['/icon.png', '/icon-192.png', '/icon-512.png']) {
      const r = await request(port, 'GET', icon);
      assert.equal(r.status, 200, icon);
      assert.equal(r.headers['content-type'], 'image/png', icon);
    }
    for (const bad of ['/../main/main.js', '/main/main.js', '/%2e%2e/main/remote.js', '/remote/index.html', '/src/preload.js', '/settings.json']) {
      assert.equal((await request(port, 'GET', bad)).status, 404, bad);
    }
    // A website's name in the address (DNS tricks) is refused, even for the page.
    assert.equal((await request(port, 'GET', '/', { host: 'evil.example.com' })).status, 403);
  } finally {
    await remote.disable();
  }
});

test('pairing: the code from the QR works once, and the key is stored only as a hash', async () => {
  const { remote, clock } = makeRemote();
  const { port } = await remote.enable();
  try {
    const info = remote.pairingInfo();
    assert.match(info.url, /^http:\/\/192\.168\.1\.20:\d+\/#pair=[A-Z0-9]{10}$/);
    assert.equal(info.phones, 0);
    assert.equal((await request(port, 'POST', '/api/pair', { headers: json(), body: { code: 'WRONGCODE1' } })).status, 403);
    const code = codeOf(info);
    const ok = await request(port, 'POST', '/api/pair', { headers: Object.assign(json(), { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)' }), body: { code } });
    assert.equal(ok.status, 200);
    assert.match(ok.json.token, /^[A-Za-z0-9_-]{40,}$/);
    assert.equal((await request(port, 'POST', '/api/pair', { headers: json(), body: { code } })).status, 403, 'used once');
    const stored = fs.readFileSync(remote.pairingInfo() && path.join(dir, fs.readdirSync(dir).find((f) => f.endsWith('.json') && fs.readFileSync(path.join(dir, f), 'utf8').includes('iPhone'))), 'utf8');
    assert.ok(!stored.includes(ok.json.token), 'the key itself is never written');
    assert.match(stored, /"hash": "[0-9a-f]{64}"/);
    assert.equal(remote.pairingInfo().phones, 1);
    // A code runs out after 10 minutes.
    const later = codeOf(remote.pairingInfo());
    clock.t += 11 * 60000;
    assert.equal((await request(port, 'POST', '/api/pair', { headers: json(), body: { code: later } })).status, 403, 'expired');
  } finally {
    await remote.disable();
  }
});

test('pairing: guessing is locked out', async () => {
  const { remote } = makeRemote();
  const { port } = await remote.enable();
  try {
    const code = codeOf(remote.pairingInfo());
    for (let i = 0; i < 8; i++) await request(port, 'POST', '/api/pair', { headers: json(), body: { code: 'GUESS' + i + 'AAAA' } });
    assert.equal((await request(port, 'POST', '/api/pair', { headers: json(), body: { code } })).status, 429, 'even the right code waits');
  } finally {
    await remote.disable();
  }
});

test('the API: paired phones only, JSON only, small, and timer actions only', async () => {
  const { remote, calls, settings } = makeRemote();
  const { port } = await remote.enable();
  try {
    const { token } = (await request(port, 'POST', '/api/pair', { headers: json(), body: { code: codeOf(remote.pairingInfo()) } })).json;
    assert.equal((await request(port, 'GET', '/api/state')).status, 401);
    assert.equal((await request(port, 'GET', '/api/state', { headers: { Authorization: 'Bearer ' + 'x'.repeat(43) } })).status, 401);
    const st = await request(port, 'GET', '/api/state', { headers: json(token) });
    assert.equal(st.status, 200);
    assert.deepEqual(st.json.snapshot.check, { pending: false, unsaved: true, failed: false }, 'window titles stay on the PC');
    assert.ok(!st.text.includes('Bank statement') && !st.text.includes('secret-app'));
    assert.deepEqual(Object.keys(st.json.settings).sort(), ['customMinutes', 'ending', 'scene', 'sel', 'sound']);

    // Other web pages cannot send JSON without asking first, so plain text is refused.
    assert.equal((await request(port, 'POST', '/api/cancel', { headers: { 'Content-Type': 'text/plain', Authorization: 'Bearer ' + token }, body: '{}' })).status, 415);
    assert.equal((await request(port, 'POST', '/api/start', { headers: json(token), body: 'x'.repeat(5000) })).status, 413);
    assert.equal(calls.cancel, 0);

    const started = await request(port, 'POST', '/api/start', { headers: json(token), body: { minutes: 30, ending: 'sleep', scene: 'cat', mode: 'done', jobName: 'x' } });
    assert.equal(started.status, 200);
    assert.deepEqual(calls.start.at(-1), { mode: 'time', minutes: 30, ending: 'sleep' }, 'always a plain countdown');
    assert.deepEqual(calls.saved.at(-1), { scene: 'cat', ending: 'sleep' });
    await request(port, 'POST', '/api/settings', { headers: json(token), body: { scene: 'nope', ending: 'format', sel: 999, dryRun: false, startWithWindows: true } });
    assert.equal(calls.saved.length, 1, 'nothing else can be changed');
    assert.equal(settings.scene, 'cat');
    await request(port, 'POST', '/api/snooze', { headers: json(token), body: { minutes: 999 } });
    await request(port, 'POST', '/api/snooze', { headers: json(token), body: { minutes: 30 } });
    assert.deepEqual(calls.snooze, [15, 30]);
    await request(port, 'POST', '/api/cancel', { headers: json(token), body: {} });
    await request(port, 'POST', '/api/dismiss', { headers: json(token), body: {} });
    assert.deepEqual([calls.cancel, calls.dismiss], [1, 1]);
    assert.equal((await request(port, 'POST', '/api/power', { headers: json(token), body: {} })).status, 404);
    assert.equal((await request(port, 'GET', '/api/start', { headers: json(token) })).status, 405);

    // Forget cuts every phone off.
    remote.forgetAll();
    assert.equal((await request(port, 'GET', '/api/state', { headers: json(token) })).status, 401);
  } finally {
    await remote.disable();
  }
});

test('switching it off closes the port', async () => {
  const { remote } = makeRemote();
  const { port } = await remote.enable();
  assert.equal(remote.isOn(), true);
  await remote.disable();
  assert.equal(remote.isOn(), false);
  await assert.rejects(request(port, 'GET', '/'), /ECONNREFUSED/);
  assert.deepEqual(remote.pairingInfo(), { on: false, phones: 0 });
});


test('pairing: one device guessing does not lock out the others', async () => {
  const { remote } = makeRemote();
  const { port } = await remote.enable();
  try {
    const code = codeOf(remote.pairingInfo());
    for (let i = 0; i < 8; i++) await request(port, 'POST', '/api/pair', { headers: json(), body: { code: 'GUESS' + i + 'AAAA' }, from: '127.0.0.2' });
    assert.equal((await request(port, 'POST', '/api/pair', { headers: json(), body: { code: 'ANYTHING12' }, from: '127.0.0.2' })).status, 429, 'the guesser is locked');
    assert.equal((await request(port, 'POST', '/api/pair', { headers: json(), body: { code } })).status, 200, 'the real phone still pairs');
  } finally {
    await remote.disable();
  }
});

test('pairing: a code with non-English letters is just a wrong code', async () => {
  const { remote } = makeRemote();
  const { port } = await remote.enable();
  try {
    remote.pairingInfo();
    const r = await request(port, 'POST', '/api/pair', { headers: json(), body: { code: 'ÄÖÜßéèàçñø' } });
    assert.equal(r.status, 403);
  } finally {
    await remote.disable();
  }
});

test('the API: a start that fails changes nothing, and lengths match the app', async () => {
  const { remote, calls } = makeRemote({ start: async (r) => { calls.start.push(r); return { ok: false, error: 'A timer is already running.' }; } });
  const { port } = await remote.enable();
  try {
    const { token } = (await request(port, 'POST', '/api/pair', { headers: json(), body: { code: codeOf(remote.pairingInfo()) } })).json;
    const r = await request(port, 'POST', '/api/start', { headers: json(token), body: { minutes: 30, ending: 'sleep', scene: 'cat' } });
    assert.equal(r.status, 400);
    assert.deepEqual(calls.saved, [], 'scene and ending are kept only when the timer starts');
    for (const minutes of [1, 14, 20, 0, -15, 735, 30.5, '30', null]) {
      const bad = await request(port, 'POST', '/api/start', { headers: json(token), body: { minutes, ending: 'sleep' } });
      assert.equal(bad.status, 400, String(minutes));
    }
    assert.equal(calls.start.length, 1, 'bad lengths never reach the timer');
  } finally {
    await remote.disable();
  }
});

test('switching it off while it is still starting leaves it off', async () => {
  const { remote } = makeRemote();
  const starting = remote.enable();
  await remote.disable();
  assert.deepEqual(await starting, { ok: false, cancelled: true, error: 'Turned off.' });
  assert.equal(remote.isOn(), false);
  // On, off, on, off in a row: the last call wins, so it ends up off.
  const a = remote.enable();
  remote.disable();
  const b = remote.enable();
  await remote.disable();
  await a;
  assert.equal((await b).cancelled, true);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(remote.isOn(), false, 'nothing left listening');
  // Off, then on again, while the first start is still running: it ends up on.
  const first = remote.enable();
  remote.disable();
  const second = remote.enable();
  await first;
  const on = await second;
  assert.equal(on.ok, true);
  assert.equal(remote.isOn(), true);
  await remote.disable();
});

// ---- the real phone page --------------------------------------------------

test('the phone page: pair, start, add time, cancel, scenes, offline, forgotten', async () => {
  const { launch } = require('./ui/harness.js');
  const { createController } = require('../src/shared/controller.js');
  const schema = require('../src/shared/settings-schema.js');
  let settings = schema.sanitizeSettings({ scene: 'aurora', ending: 'sleep' });
  const controller = createController({
    now: Date.now,
    checkUnsaved: async () => ({ unsaved: false, failed: false, titles: [] }),
    runPower: async () => {},
    sampleJob: async () => ({ ok: true, running: true, idle: false }),
    isDryRun: () => true,
    emit: () => {}
  });
  const ticker = setInterval(() => controller.tick(), 250);
  const remote = createRemote({
    snapshot: () => controller.snapshot(),
    settings: () => settings,
    saveSettings: (patch) => { settings = schema.sanitizeSettings(Object.assign({}, settings, patch)); },
    start: async (r) => controller.start(Object.assign({}, r, { warnSeconds: settings.warnSeconds })),
    snooze: (m) => controller.snooze(m),
    cancel: () => controller.cancel(),
    dismiss: () => controller.dismiss(),
    file: path.join(dir, 'phones-page.json'),
    log: () => {}
  }, { host: '127.0.0.1', port: 0, interfaces: { 'Wi-Fi': [{ family: 'IPv4', address: '127.0.0.1', internal: false }] } });
  const browser = await launch();
  try {
    const { port } = await remote.enable();
    const info = remote.pairingInfo();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://127.0.0.1:' + port + '/#pair=' + codeOf(info));
    await page.waitForSelector('#idleView:not([hidden])', { timeout: 10000 });
    assert.equal(await page.evaluate(() => location.hash), '', 'the code is removed from the address');
    assert.ok(await page.evaluate(() => localStorage.getItem('lo-remote-token')), 'paired');
    assert.equal(await page.getAttribute('#phone', 'data-scene'), 'aurora', 'the PC\'s scene');
    assert.equal(await page.getAttribute('[data-ending="sleep"]', 'aria-pressed'), 'true');
    assert.match(await page.textContent('#connText'), /Connected/);

    // The same animated scene as the PC.
    const frame = () => page.evaluate(() => { const c = document.querySelector('[data-scene-host="aurora"] canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0; for (let i = 0; i < d.length; i += 16) h = (h * 31 + d[i] + d[i + 1]) >>> 0; return h; });
    const f1 = await frame();
    await page.waitForTimeout(600);
    assert.notEqual(await frame(), f1, 'the scene moves');

    // Choosing on the phone changes the PC.
    await page.tap('[data-scene="cat"]');
    await page.waitForFunction(() => document.getElementById('phone').dataset.scene === 'cat');
    assert.equal(settings.scene, 'cat');
    await page.tap('[data-min="15"]');
    assert.match(await page.textContent('#startBtn'), /15 min/);

    await page.tap('#startBtn');
    await page.waitForSelector('#runView:not([hidden])');
    assert.equal(controller.snapshot().phase, 'running');
    assert.match(await page.textContent('#clock'), /^1[45]:\d\d$/);
    assert.match(await page.textContent('#runSummary'), /^Sleeps at \d\d:\d\d$/);
    await page.tap('#snoozeBtn');
    await page.waitForFunction(() => /^(29|30):\d\d$/.test(document.getElementById('clock').textContent));
    await page.tap('#cancelBtn');
    await page.waitForSelector('#idleView:not([hidden])');
    assert.equal(controller.snapshot().phase, 'idle');

    // The PC goes away: the phone says so, and comes back by itself.
    await remote.disable();
    await page.waitForSelector('#offView:not([hidden])', { timeout: 8000 });
    assert.match(await page.textContent('#offTitle'), /Can't reach your PC/);
    await remote.enable(); // same port is free again; port 0 picks a new one, so reload
    // Forgotten on the PC: the phone asks to pair again.
    remote.forgetAll();
    const port2 = remote.port();
    await page.goto('http://127.0.0.1:' + port2 + '/');
    await page.evaluate((t) => localStorage.setItem('lo-remote-token', t), 'x'.repeat(43));
    await page.reload();
    await page.waitForSelector('#pairView:not([hidden])', { timeout: 8000 });
    assert.match(await page.textContent('#pairError'), /forgotten/);
    assert.deepEqual(errors, []);
    await context.close();

    // Safari words a lost connection "Load failed"; the phone still explains it.
    const safari = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await safari.addInitScript(() => {
      const real = window.fetch;
      window.fetch = (url, opts) => (String(url).includes('/api/pair') ? Promise.reject(new TypeError('Load failed')) : real(url, opts));
    });
    const sp = await safari.newPage();
    await sp.goto('http://127.0.0.1:' + port2 + '/#pair=' + codeOf(remote.pairingInfo()));
    await sp.waitForSelector('#pairView:not([hidden])', { timeout: 8000 });
    await sp.waitForFunction(() => /Could not reach your PC/.test(document.getElementById('pairError').textContent));
    await safari.close();
  } finally {
    clearInterval(ticker);
    await remote.disable();
    await browser.close();
  }
});
