// The phone remote. It shows the PC's timer and sends timer actions to it.
// The timer itself always lives on the PC; this page only asks and tells.
(function () {
  'use strict';
  const { time, words, scenes } = window.LO;
  const $ = (id) => document.getElementById(id);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const phone = $('phone');
  const KEY = 'lo-remote-token';
  const POLL_MS = 1000;

  let token = null;
  try { token = localStorage.getItem(KEY); } catch { /* private mode: pair each time */ }
  let state = null; // last answer from the PC: { serverNow, snapshot, settings }
  let fetchedAt = 0;
  let fails = 0;
  let busy = false;
  let lastSeenPhase = 'idle';
  let lostAt = null;
  let picked = null; // the length chosen on the phone: 15, 30, 60 or 'custom'
  let warnedBefore = false;
  const updaters = {};

  const text = (el, value) => { if (el.textContent !== value) el.textContent = value; };
  const show = (el, visible) => { if (el.hidden === visible) el.hidden = !visible; };
  const pressed = (el, on) => el.setAttribute('aria-pressed', String(on));

  // ---- talking to the PC -----------------------------------------------------

  function saveToken(value) {
    token = value;
    try { if (value) localStorage.setItem(KEY, value); else localStorage.removeItem(KEY); } catch { /* ignore */ }
  }

  async function call(path, body) {
    const options = { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' };
    if (body) { options.headers['Content-Type'] = 'application/json'; options.body = JSON.stringify(body); }
    const res = await fetch(path, options);
    if (res.status === 401) {
      saveToken(null);
      showPair('This phone was forgotten on the PC. Scan the code in Settings again.');
      throw new Error('not paired');
    }
    const data = await res.json().catch(() => ({}));
    if (data && data.snapshot) take(data);
    return { ok: res.ok, data };
  }

  function take(data) {
    state = data;
    fetchedAt = Date.now();
    fails = 0;
    lostAt = null;
    lastSeenPhase = data.snapshot.phase;
    if (picked === null) picked = data.settings.sel;
  }

  async function poll() {
    if (!token) return;
    try {
      await call('/api/state');
    } catch (e) {
      if (e.message !== 'not paired') {
        fails++;
        if (fails >= 3 && lostAt === null) lostAt = Date.now();
      }
    }
    render();
  }

  async function pairWith(code) {
    try {
      const res = await fetch('/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }), cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token) throw new Error(data.error || 'Pairing did not work. Scan the code again.');
      saveToken(data.token);
      return true;
    } catch (e) {
      // fetch() fails with a TypeError whose text differs per browser
      // ("Failed to fetch", Safari's "Load failed", Firefox's "NetworkError...").
      showPair(e instanceof TypeError ? 'Could not reach your PC. Is your phone on the same Wi-Fi?' : e.message);
      return false;
    }
  }

  async function act(path, body) {
    if (busy) return null;
    busy = true;
    renderButtons();
    try {
      return await call(path, body || {});
    } catch {
      return null;
    } finally {
      busy = false;
      render();
    }
  }

  // ---- screens -----------------------------------------------------------------

  function setView(view) {
    phone.dataset.view = view;
    show($('pairView'), view === 'pair');
    show($('offView'), view === 'off');
    show($('idleView'), view === 'idle');
    show($('runView'), view === 'run');
    show($('gnView'), view === 'gn');
  }

  function showPair(message) {
    setView('pair');
    setConn(false, 'Not paired');
    text($('pairError'), message || '');
    show($('pairError'), !!message);
  }

  function setConn(ok, label) {
    $('conn').classList.toggle('ok', ok);
    text($('connText'), label);
  }

  /** Time left now, from the PC's last answer and how long ago it came. */
  function remainingNow(snap) {
    if (snap.remainingMs === null || snap.remainingMs === undefined) return null;
    return snap.phase === 'running' ? Math.max(0, snap.remainingMs - (Date.now() - fetchedAt)) : snap.remainingMs;
  }

  function renderScene(snap, settings, left) {
    phone.dataset.scene = settings.scene;
    for (const host of all('[data-scene-host]')) show(host, host.dataset.sceneHost === settings.scene);
    if (!updaters[settings.scene]) updaters[settings.scene] = scenes[settings.scene].mount(document.querySelector('[data-scene-host="' + settings.scene + '"]'));
    const live = Object.assign({}, snap, { remainingMs: left });
    updaters[settings.scene](snap.phase === 'running' ? snap.ratio : 1, time.sceneEndAt(live, Date.now()));
  }

  function renderButtons() {
    for (const b of all('#runView button, #warnCard button, #idleView button, #gnButton')) b.disabled = busy;
  }

  function render() {
    if (!token) return;
    if (!state || lostAt !== null) {
      if (state === null && fails < 3) { setView('loading'); setConn(false, 'Connecting…'); return; }
      // The PC went quiet. After Goodnight that is expected: it is asleep or off.
      const afterNight = ['goodnight', 'acting', 'done'].includes(lastSeenPhase);
      setView('off');
      setConn(false, afterNight ? 'PC asleep' : 'Not connected');
      text($('offTitle'), afterNight ? 'Goodnight' : "Can't reach your PC");
      text($('offDetail'), afterNight
        ? 'Your PC went to sleep or shut down at ' + time.formatHHMM(lostAt || Date.now()) + '. The remote comes back when it is on again.'
        : 'It may be asleep or off, or Phone remote is switched off. Your phone needs to be on the same Wi-Fi.');
      show($('warnCard'), false);
      return;
    }
    setConn(true, 'Connected to your PC');
    const snap = state.snapshot;
    const s = state.settings;
    const left = remainingNow(snap);
    renderScene(snap, s, left);
    renderButtons();

    if (snap.phase === 'idle') {
      setView('idle');
      const minutes = picked === 'custom' ? s.customMinutes : picked;
      for (const b of all('[data-min]')) pressed(b, String(picked) === b.dataset.min);
      text($('customChip'), String(s.customMinutes));
      for (const b of all('[data-ending]')) pressed(b, b.dataset.ending === s.ending);
      for (const b of all('[data-scene]')) pressed(b, b.dataset.scene === s.scene);
      const ends = s.ending === 'hibernate' && snap.hibernateOff ? 'sleep' : s.ending; // hibernate turned off on the PC
      text($('idleSummary'), words.VERBS[ends].at + ' ' + time.formatHHMM(Date.now() + minutes * 60000));
      text($('startBtn'), 'Start on PC · ' + time.formatClock(minutes * 60000).replace(/:00$/, '') + (minutes < 60 ? ' min' : ''));
      show($('warnCard'), false);
      phone.classList.remove('warned');
      warnedBefore = false;
    } else if (snap.phase === 'running') {
      setView('run');
      const watching = left === null;
      text($('clock'), watching ? time.formatClock(Math.floor(((snap.elapsedMs || 0) + Date.now() - fetchedAt) / 1000) * 1000) : time.formatClock(left));
      text($('ringLabel'), watching ? 'watching ' + snap.jobName : (snap.exited ? snap.jobName + ' has closed' : 'until goodnight'));
      $('arc').setAttribute('stroke-dashoffset', (100 * (1 - snap.ratio)).toFixed(2));
      text($('runSummary'), words.runningSummary(snap));
      text($('soundLine'), s.sound ? 'The scene sound is playing on your PC' : '');
      const warning = left !== null && left > 0 && left <= (snap.warnMs || time.CONSTANTS.WARNING_MS);
      show($('warnCard'), warning);
      phone.classList.toggle('warned', warning);
      if (warning) {
        const live = Object.assign({}, snap, { remainingMs: left });
        text($('warnTitle'), words.warningTitle(live));
        text($('warnDetail'), words.warningDetail(snap));
        $('warnCard').style.setProperty('--wp', Math.min(1, left / (snap.warnMs || 60000)).toFixed(3));
        if (!warnedBefore && navigator.vibrate) navigator.vibrate([120, 80, 120]);
      }
      warnedBefore = warning;
    } else {
      setView('gn');
      show($('warnCard'), false);
      phone.classList.remove('warned');
      const g = words.goodnight(snap);
      text($('gnTitle'), g.title);
      text($('gnDetail'), g.detail);
      show($('gnButton'), !!g.button);
      text($('gnButton'), g.button === 'Back to the app' ? 'Back' : g.button || '');
    }
  }

  // ---- input -------------------------------------------------------------------

  function bind() {
    for (const b of all('[data-min]')) {
      b.addEventListener('click', () => {
        picked = b.dataset.min === 'custom' ? 'custom' : Number(b.dataset.min);
        render();
        act('/api/settings', { sel: picked });
      });
    }
    for (const b of all('[data-ending]')) b.addEventListener('click', () => act('/api/settings', { ending: b.dataset.ending }));
    for (const b of all('[data-scene]')) b.addEventListener('click', () => act('/api/settings', { scene: b.dataset.scene }));
    $('startBtn').addEventListener('click', async () => {
      const s = state.settings;
      const minutes = picked === 'custom' ? s.customMinutes : picked;
      const r = await act('/api/start', { minutes, ending: s.ending, scene: s.scene });
      const error = r && !r.ok ? (r.data && r.data.error) || 'Could not start the timer.' : (r ? '' : 'Could not reach your PC.');
      text($('startError'), error);
      show($('startError'), !!error);
    });
    $('snoozeBtn').addEventListener('click', () => act('/api/snooze', { minutes: 15 }));
    $('warnSnooze').addEventListener('click', () => act('/api/snooze', { minutes: 15 }));
    $('cancelBtn').addEventListener('click', () => act('/api/cancel'));
    $('warnCancel').addEventListener('click', () => act('/api/cancel'));
    $('gnButton').addEventListener('click', () => act(state && state.snapshot.phase === 'done' ? '/api/dismiss' : '/api/cancel'));
  }

  function fit() {
    const w = $('stagewrap').clientWidth || 372;
    $('stage').style.setProperty('--k', (w / 372).toFixed(4));
  }

  async function init() {
    for (const b of all('[data-scene]')) b.style.setProperty('--thumb', 'url("' + window.LO.sceneThumbnail(b.dataset.scene) + '")');
    bind();
    fit();
    window.addEventListener('resize', fit);
    // A pairing code arrives in the address (#pair=...), from the QR code. It
    // can also arrive while this page is already open (only the # part changes).
    window.addEventListener('hashchange', checkPairCode);
    await checkPairCode();
    if (!token && phone.dataset.view !== 'pair') showPair('');
  }

  let running = false;
  async function checkPairCode() {
    const m = /[#&]pair=([A-Z0-9]{6,20})/.exec(location.hash);
    if (m) {
      history.replaceState(null, '', location.pathname);
      await pairWith(m[1]);
    }
    if (token) startPolling();
  }

  function startPolling() {
    if (running) return;
    running = true;
    poll();
    setInterval(poll, POLL_MS);
    setInterval(render, 250);
    // Coming back to the page: catch up at once.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  }

  init();
})();
