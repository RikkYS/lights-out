'use strict';
// Phone remote: a small web server on the home network, off unless switched on.
//
// Safety rules:
// - It answers devices on private network addresses only (home Wi-Fi), and
//   only under an IP address, "localhost" or a ".local" name, so a website
//   open in a browser cannot reach it by tricking DNS.
// - A phone pairs with a one-time code (in the QR code), valid for 10 minutes,
//   used once; repeated wrong codes lock pairing for a while.
// - Each phone gets its own random key. Only its SHA-256 hash is kept on disk.
// - The API can only read the timer and run timer actions: start a countdown,
//   add time, cancel / keep the PC on, go back, pick the scene and ending.
// - Requests must be JSON (so other web pages cannot send them) and small.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 47800;
const PORT_TRIES = 10;
const PAIR_MS = 10 * 60 * 1000;
const MAX_FAILS = 8; // wrong codes from one address before it is locked out
const MAX_FAILS_ALL = 40; // from all addresses together
const LOCK_MS = 5 * 60 * 1000;
const MAX_PHONES = 5;
const MAX_BODY = 2048;
const MIN_MINUTES = 15; // matches the app's countdown choices
const MAX_MINUTES = 720;
const SCENES = ['moon', 'cat', 'aurora', 'rain'];
const ENDINGS = ['shutdown', 'sleep', 'hibernate'];

const SRC = path.join(__dirname, '..');
// Every file the phone may load, and nothing else.
const FILES = {
  '/': ['remote/index.html', 'text/html; charset=utf-8'],
  '/remote.css': ['remote/remote.css', 'text/css; charset=utf-8'],
  '/remote.js': ['remote/remote.js', 'text/javascript; charset=utf-8'],
  '/lib/time.js': ['shared/time.js', 'text/javascript; charset=utf-8'],
  '/lib/words.js': ['shared/words.js', 'text/javascript; charset=utf-8'],
  '/lib/pixel.js': ['renderer/scenes/pixel.js', 'text/javascript; charset=utf-8'],
  '/icon.png': ['../assets/icon.png', 'image/png'],
  '/icon-192.png': ['../assets/icon-192.png', 'image/png'],
  '/icon-512.png': ['../assets/icon-512.png', 'image/png']
};
const MANIFEST = JSON.stringify({
  name: 'Lights Out', short_name: 'Lights Out', start_url: '/', display: 'standalone',
  background_color: '#0B1026', theme_color: '#0B1026', icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }
  ]
});

/** Strip IPv6 wrapping from an IPv4 address ("::ffff:192.168.1.5"). */
const plain = (address) => String(address || '').replace(/^::ffff:/i, '');

/** Home-network, link-local or this PC: the only places a phone can be. */
function isPrivate(address) {
  const a = plain(address).toLowerCase();
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(a);
  if (v4) {
    const [p, q] = [Number(v4[1]), Number(v4[2])];
    return p === 10 || p === 127 || (p === 172 && q >= 16 && q <= 31) || (p === 192 && q === 168) || (p === 169 && q === 254);
  }
  return a === '::1' || /^fe[89ab][0-9a-f]:/.test(a) || /^f[cd][0-9a-f]{2}:/.test(a);
}

/** The Host header must be an address or a local name, never a website's name. */
function isLocalHost(host) {
  const h = String(host || '').toLowerCase().replace(/:\d+$/, '');
  if (h === 'localhost' || h === '[::1]' || /^[a-z0-9-]+\.local$/.test(h)) return true;
  return /^\d+\.\d+\.\d+\.\d+$/.test(h) && isPrivate(h);
}

/** This PC's addresses on the home network, the likeliest first. */
function homeAddresses(interfaces = os.networkInterfaces()) {
  const skip = /virtual|vmware|vbox|hyper-v|vethernet|wsl|docker|loopback|bluetooth|tailscale|zerotier|hamachi|vpn/i;
  const prefer = /wi-?fi|wlan|wireless|ethernet|lan/i;
  const found = [];
  for (const [name, list] of Object.entries(interfaces || {})) {
    if (skip.test(name)) continue;
    for (const i of list || []) {
      const v4 = i.family === 'IPv4' || i.family === 4;
      if (v4 && !i.internal && isPrivate(i.address) && !i.address.startsWith('169.254.')) found.push({ name, address: i.address });
    }
  }
  found.sort((x, y) => Number(prefer.test(y.name)) - Number(prefer.test(x.name)));
  return found.map((f) => f.address);
}

const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const sameHash = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
// Pairing code: 10 characters, no look-alikes (0/O, 1/I/L).
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(crypto.randomBytes(10), (b) => ALPHABET[b % ALPHABET.length]).join('');

/** A short, readable name for a paired phone, from its browser. */
function phoneName(userAgent) {
  const ua = String(userAgent || '');
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  const android = /Android[^;)]*;\s*([^;)]+?)(?:\s+Build|\))/.exec(ua);
  if (android && android[1] && !/^(K|wv)$/.test(android[1].trim())) return android[1].trim().slice(0, 40);
  if (/Android/.test(ua)) return 'Android phone';
  return 'Browser';
}

/**
 * deps: snapshot(), settings(), saveSettings(patch), start(request) -> Promise<{ok,error}>,
 * snooze(minutes), cancel(), dismiss(), file (where paired phones are kept), log.
 */
function createRemote(deps, { host = '0.0.0.0', port = PORT, now = Date.now, interfaces } = {}) {
  const log = deps.log || console.warn;
  let server = null;
  let boundPort = null;
  const sockets = new Set();
  let pairing = null; // { code, until }
  let fails = []; // wrong codes from anyone
  let lockedUntil = 0;
  const tries = new Map(); // address -> { fails, lockedUntil }

  function loadPhones() {
    try {
      const data = JSON.parse(fs.readFileSync(deps.file, 'utf8'));
      return Array.isArray(data.phones) ? data.phones.filter((p) => p && typeof p.hash === 'string' && /^[0-9a-f]{64}$/.test(p.hash)) : [];
    } catch {
      return [];
    }
  }
  let phones = loadPhones();
  function savePhones() {
    try {
      fs.mkdirSync(path.dirname(deps.file), { recursive: true });
      fs.writeFileSync(deps.file + '.tmp', JSON.stringify({ phones }, null, 2));
      fs.renameSync(deps.file + '.tmp', deps.file);
    } catch (e) {
      log('Could not save paired phones: ' + e.message);
    }
  }

  function phoneFor(req) {
    const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization || '');
    if (!m) return null;
    const h = hash(m[1]);
    return phones.find((p) => sameHash(p.hash, h)) || null;
  }

  function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
    const data = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    res.writeHead(status, Object.assign({
      'Content-Type': type,
      'Content-Length': data.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Cross-Origin-Resource-Policy': 'same-origin'
    }, extra));
    res.end(data);
  }

  function readJson(req) {
    return new Promise((resolve, reject) => {
      if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return reject(Object.assign(new Error('JSON only'), { status: 415 }));
      const tooLarge = () => Object.assign(new Error('Too large'), { status: 413 });
      // Refuse a big request before reading it; answer it, then drop the rest.
      if (Number(req.headers['content-length']) > MAX_BODY) { req.resume(); return reject(tooLarge()); }
      let size = 0;
      let over = false;
      const chunks = [];
      req.on('data', (c) => {
        if (over) return;
        size += c.length;
        if (size > MAX_BODY) {
          over = true;
          reject(tooLarge());
        } else chunks.push(c);
      });
      req.on('end', () => {
        if (over) return;
        try {
          const v = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
          resolve(v && typeof v === 'object' && !Array.isArray(v) ? v : {});
        } catch {
          reject(Object.assign(new Error('Bad JSON'), { status: 400 }));
        }
      });
      req.on('error', reject);
    });
  }

  /** What the phone sees: the timer, minus anything private (window titles). */
  function state() {
    const snap = Object.assign({}, deps.snapshot());
    if (snap.check && typeof snap.check === 'object') snap.check = { pending: !!snap.check.pending, unsaved: !!snap.check.unsaved, failed: !!snap.check.failed };
    const s = deps.settings();
    return {
      serverNow: now(),
      snapshot: snap,
      settings: { scene: s.scene, ending: s.ending, sel: s.sel, customMinutes: s.customMinutes, sound: s.sound }
    };
  }

  async function api(req, res, route) {
    if (route === '/api/pair') {
      if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
      const body = await readJson(req);
      const t = now();
      if (t < lockedUntil) return send(res, 429, { error: 'Too many tries. Wait a few minutes, then scan the code again.' });
      // Locks count per address, so one device guessing can't lock out the real phone.
      // A wider lock still caps guesses spread over many addresses.
      const who = plain(req.socket.remoteAddress);
      const mine = tries.get(who) || { fails: [], lockedUntil: 0 };
      if (t < mine.lockedUntil || t < lockedUntil) return send(res, 429, { error: 'Too many tries. Wait a few minutes, then scan the code again.' });
      // Compare bytes, not characters: non-ASCII text has more bytes than letters.
      const given = typeof body.code === 'string' ? Buffer.from(body.code, 'utf8') : null;
      const good = pairing && t < pairing.until && given && given.length === Buffer.byteLength(pairing.code) &&
        crypto.timingSafeEqual(given, Buffer.from(pairing.code));
      if (!good) {
        mine.fails = mine.fails.filter((f) => t - f < PAIR_MS).concat(t);
        if (mine.fails.length >= MAX_FAILS) { mine.lockedUntil = t + LOCK_MS; mine.fails = []; }
        tries.set(who, mine);
        fails = fails.filter((f) => t - f < PAIR_MS).concat(t);
        if (fails.length >= MAX_FAILS_ALL) { lockedUntil = t + LOCK_MS; fails = []; }
        // Forget addresses that have gone quiet, so the list stays small.
        for (const [k, v] of tries) if (!v.fails.some((f) => t - f < PAIR_MS) && t >= v.lockedUntil) tries.delete(k);
        return send(res, 403, { error: 'That code is not valid any more. Open Settings on your PC and scan the new code.' });
      }
      tries.delete(who);
      pairing = null; // one phone per code
      const token = crypto.randomBytes(32).toString('base64url');
      phones.push({ id: crypto.randomBytes(6).toString('hex'), name: phoneName(req.headers['user-agent']), hash: hash(token), paired: t });
      while (phones.length > MAX_PHONES) phones.shift();
      savePhones();
      if (deps.onChange) deps.onChange();
      return send(res, 200, { token });
    }

    const phone = phoneFor(req);
    if (!phone) return send(res, 401, { error: 'This phone is not paired.' });

    if (route === '/api/state' && req.method === 'GET') return send(res, 200, state());
    if (req.method !== 'POST') return send(res, 405, { error: 'Not allowed' });
    const body = await readJson(req);
    if (route === '/api/start') {
      // The same lengths the app offers: 15 to 720 minutes, in 15-minute steps.
      const m = body.minutes;
      if (!Number.isInteger(m) || m < MIN_MINUTES || m > MAX_MINUTES || m % MIN_MINUTES !== 0) {
        return send(res, 400, Object.assign({ ok: false, error: 'Pick 15 minutes or more.' }, state()));
      }
      const reply = await deps.start({ mode: 'time', minutes: m, ending: body.ending });
      // Only keep the phone's scene and ending once the timer really started.
      if (reply && reply.ok) {
        const patch = {};
        if (SCENES.includes(body.scene)) patch.scene = body.scene;
        if (ENDINGS.includes(body.ending)) patch.ending = body.ending;
        if (Object.keys(patch).length) deps.saveSettings(patch);
      }
      return send(res, reply && reply.ok ? 200 : 400, Object.assign({}, reply, state()));
    }
    if (route === '/api/settings') {
      const patch = {};
      if (SCENES.includes(body.scene)) patch.scene = body.scene;
      if (ENDINGS.includes(body.ending)) patch.ending = body.ending;
      if ([15, 30, 60, 'custom'].includes(body.sel)) patch.sel = body.sel;
      if (Object.keys(patch).length) deps.saveSettings(patch);
      return send(res, 200, state());
    }
    if (route === '/api/snooze') {
      deps.snooze(Number.isInteger(body.minutes) && body.minutes > 0 && body.minutes <= 60 ? body.minutes : 15);
      return send(res, 200, state());
    }
    if (route === '/api/cancel') { deps.cancel(); return send(res, 200, state()); }
    if (route === '/api/dismiss') { deps.dismiss(); return send(res, 200, state()); }
    return send(res, 404, { error: 'Not found' });
  }

  async function handle(req, res) {
    try {
      if (!isPrivate(req.socket.remoteAddress)) return send(res, 403, { error: 'Home network only.' });
      if (!isLocalHost(req.headers.host)) return send(res, 403, { error: 'Wrong address.' });
      const route = String(req.url || '/').split('?')[0].split('#')[0];
      if (route.startsWith('/api/')) return await api(req, res, route);
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Not allowed' });
      if (route === '/manifest.webmanifest') return send(res, 200, MANIFEST, 'application/manifest+json');
      const file = FILES[route];
      if (!file) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      const data = await fs.promises.readFile(path.join(SRC, file[0]));
      const extra = route === '/' ? {
        'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
      } : {};
      return send(res, 200, data, file[1], extra);
    } catch (e) {
      if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong.' }, undefined, e.status === 413 ? { Connection: 'close' } : {});
      if (!e.status) log('Phone remote error: ' + e.message);
    }
  }

  function listen(p) {
    return new Promise((resolve, reject) => {
      const s = http.createServer((req, res) => { handle(req, res); });
      s.headersTimeout = 10000;
      s.requestTimeout = 15000;
      s.on('connection', (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
      s.once('error', reject);
      s.listen(p, host, () => { s.removeListener('error', reject); resolve(s); });
    });
  }

  // Each disable() bumps this, so an enable() still starting knows it was turned off.
  let generation = 0;
  let starting = null;

  async function start(gen) {
    for (let i = 0; i < PORT_TRIES; i++) {
      let s;
      try {
        s = await listen(port + (port === 0 ? 0 : i));
      } catch (e) {
        if (e.code !== 'EADDRINUSE' || port === 0) { log('Phone remote could not start: ' + e.message); return { ok: false, error: e.message }; }
        continue;
      }
      if (gen !== generation) {
        // Switched off while it was starting: don't leave it listening.
        await new Promise((resolve) => s.close(() => resolve()));
        return { ok: false, cancelled: true, error: 'Turned off.' };
      }
      server = s;
      boundPort = s.address().port;
      return { ok: true, port: boundPort };
    }
    return { ok: false, error: 'No free port.' };
  }

  function enable() {
    if (server) return Promise.resolve({ ok: true, port: boundPort });
    // Off-then-on while an older start is still running: wait for it, then start
    // again, unless it was switched off again meanwhile (the last call wins).
    if (starting && starting.gen !== generation) {
      const wanted = generation;
      return starting.then(() => (wanted === generation ? enable() : { ok: false, cancelled: true, error: 'Turned off.' }));
    }
    if (!starting) {
      const gen = generation;
      starting = start(gen).finally(() => { starting = null; });
      starting.gen = gen;
    }
    return starting;
  }

  function disable() {
    generation++;
    pairing = null;
    if (!server) return Promise.resolve();
    const s = server;
    server = null;
    boundPort = null;
    for (const socket of sockets) socket.destroy();
    return new Promise((resolve) => s.close(() => resolve()));
  }

  /** A fresh pairing link (for the QR code). Valid 10 minutes, once. */
  function pairingInfo() {
    if (!server) return { on: false, phones: phones.length };
    if (!pairing || now() > pairing.until - 60000) pairing = { code: newCode(), until: now() + PAIR_MS };
    const addresses = homeAddresses(interfaces);
    const address = addresses[0] || null;
    return {
      on: true,
      port: boundPort,
      address,
      url: address ? 'http://' + address + ':' + boundPort + '/#pair=' + pairing.code : null,
      until: pairing.until,
      phones: phones.length,
      phoneNames: phones.map((p) => p.name)
    };
  }

  function forgetAll() {
    phones = [];
    pairing = null;
    savePhones();
  }

  return { enable, disable, pairingInfo, forgetAll, isOn: () => !!server, port: () => boundPort, phoneCount: () => phones.length };
}

module.exports = { createRemote, isPrivate, isLocalHost, homeAddresses, phoneName, PORT };
