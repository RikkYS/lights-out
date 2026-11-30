// Draws the settings the user picked and the timer state sent by the main
// process. The countdown itself never runs here.
(function () {
  'use strict';
  const { time, words, schema, scenes, sounds } = window.LO;
  const api = window.lightsOut;

  const $ = (id) => document.getElementById(id);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const app = $('app');
  const SAFE_LINES = {
    shutdown: 'Safe shutdown on · hibernates instead if anything is unsaved',
    sleep: 'Sleep keeps everything open and wakes up fast',
    hibernate: 'Safe shutdown on · hibernate keeps everything open'
  };
  // On a PC where hibernate is turned off.
  const OFF_LINES = {
    shutdown: 'Safe shutdown on · sleeps instead if anything is unsaved',
    hibernate: 'Hibernate is off on this PC · it will sleep instead'
  };

  let settings = null;
  let snap = { phase: 'idle', ratio: 1 };
  let jobs = { state: 'empty', items: [] };
  let startError = '';
  let starting = false;
  const updaters = {};
  const ambient = window.LO.createAmbient((scene) => api.loadSound(scene));
  let shownDigits = '';
  let previous = { phase: 'idle', warning: false };

  // Writing only on change keeps screen readers and animations quiet.
  const text = (el, value) => { if (el.textContent !== value) el.textContent = value; };
  const show = (el, visible) => { if (el.hidden === visible) el.hidden = !visible; };
  const pressed = (el, on) => el.setAttribute('aria-pressed', String(on));

  function change(patch) {
    Object.assign(settings, patch);
    startError = '';
    api.saveSettings(patch);
    render();
  }

  // ---- digits -------------------------------------------------------------

  function renderDigits(clock) {
    const box = $('digits');
    const pattern = clock.replace(/\d/g, '0');
    if (pattern !== shownDigits) {
      shownDigits = pattern;
      box.textContent = '';
      for (const ch of pattern) {
        const span = document.createElement('span');
        if (ch === ':') {
          span.className = 'colonchar';
          span.textContent = ':';
        } else {
          span.className = 'digit';
          const column = document.createElement('span');
          column.className = 'column';
          for (let n = 0; n < 10; n++) {
            const item = document.createElement('span');
            item.textContent = String(n);
            column.appendChild(item);
          }
          span.appendChild(column);
        }
        box.appendChild(span);
      }
      box.classList.toggle('long', clock.length > 5);
    }
    Array.from(box.children).forEach((span, i) => {
      if (span.firstElementChild) span.firstElementChild.style.transform = 'translateY(-' + clock[i] + 'em)';
    });
    text($('clockText'), clock);
  }

  /** What the ring shows: digits, label and how much of the ring is left. */
  function ringView() {
    if (snap.phase === 'running') {
      if (snap.kind === 'watch') {
        if (snap.remainingMs === null) {
          // Counting up, so whole seconds passed (formatClock rounds up).
          const passed = Math.floor(snap.elapsedMs / 1000) * 1000;
          return { clock: time.formatClock(passed), label: 'watching ' + snap.jobName, ratio: 1 };
        }
        return {
          clock: time.formatClock(snap.remainingMs),
          label: snap.jobName + (snap.exited ? ' has closed' : ' is quiet'),
          ratio: snap.ratio
        };
      }
      return { clock: time.formatClock(snap.remainingMs), label: 'until goodnight', ratio: snap.ratio };
    }
    if (snap.phase !== 'idle') return { clock: '0:00', label: 'Goodnight', ratio: 0 };
    if (settings.mode === 'done') {
      return {
        clock: time.formatClock(time.CONSTANTS.QUIET_MS),
        label: settings.jobName ? 'quiet after ' + settings.jobName : 'pick a program',
        ratio: 1
      };
    }
    const now = Date.now();
    const ms = settings.mode === 'at'
      ? time.nextOccurrence(settings.atH, settings.atM, now) - now
      : words.selectedMinutes(settings) * 60000;
    return { clock: time.formatClock(ms), label: 'until goodnight', ratio: 1 };
  }

  // ---- "When done" programs ----------------------------------------------

  async function loadJobs() {
    if (jobs.state === 'loading') return;
    jobs = { state: 'loading', items: jobs.items };
    renderJobs();
    let reply;
    try {
      reply = await api.listProcesses();
    } catch {
      reply = { ok: false, items: [] };
    }
    jobs = reply && reply.ok ? { state: 'ready', items: reply.items } : { state: 'error', items: [] };
    // Preselect the busiest one the first time.
    if (!settings.jobName && jobs.items.length) change({ jobName: jobs.items[0].name });
    renderJobs();
    render();
  }

  function jobButton(job, className) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chip ' + className;
    button.dataset.job = job.name;
    button.title = job.name;
    const name = document.createElement('b');
    name.textContent = job.name;
    const detail = document.createElement('small');
    detail.textContent = job.detail;
    button.append(name, detail);
    pressed(button, job.name === settings.jobName);
    button.addEventListener('click', () => {
      if (!schema.isJobName(job.name)) return;
      change({ jobName: job.name });
      closePicker();
      renderJobs();
    });
    return button;
  }

  function note(message) {
    const p = document.createElement('span');
    p.className = 'jobnote';
    p.textContent = message;
    return p;
  }

  function renderJobs() {
    const cards = $('jobCards');
    const list = $('jobList');
    cards.textContent = '';
    list.textContent = '';

    let message = '';
    if (jobs.state === 'loading' && !jobs.items.length) message = 'Looking for busy programs…';
    else if (jobs.state === 'error') message = 'Could not read the running programs.';
    else if (jobs.state === 'ready' && !jobs.items.length) message = 'No programs found.';
    if (message) {
      cards.appendChild(note(message));
      list.appendChild(note(message));
      return;
    }

    // Two cards: the chosen program first, then the busiest of the rest.
    const chosen = jobs.items.find((j) => j.name === settings.jobName) ||
      (settings.jobName && jobs.state === 'ready' ? { name: settings.jobName, detail: 'Not busy right now' } : null);
    const shown = (chosen ? [chosen] : []).concat(jobs.items.filter((j) => j !== chosen)).slice(0, 2);
    // Keep the order stable when the user picks the second card.
    shown.sort((a, b) => jobs.items.indexOf(a) - jobs.items.indexOf(b));
    for (const job of shown) cards.appendChild(jobButton(job, 'jobcard'));
    for (const job of jobs.items) list.appendChild(jobButton(job, ''));
  }

  function openPicker() {
    show($('jobPicker'), true);
    $('panel').inert = true;
    $('closeJobs').focus();
    loadJobs();
  }

  // ---- phone remote ---------------------------------------------------------

  let remoteTimer = null;

  function renderRemote(info) {
    const on = !!(info && info.on && info.qr);
    show($('remoteBox'), on);
    show($('remoteHint'), !on);
    show($('remoteError'), !!(info && info.error));
    text($('remoteError'), (info && info.error) || (settings.phoneRemote && info && info.on && !info.address ? 'No home network found. Connect this PC to Wi-Fi or a cable.' : ''));
    if (settings.phoneRemote && info && info.on && !info.address) show($('remoteError'), true);
    if (!on) return;
    const n = info.qr.length;
    const qr = $('remoteQr');
    qr.setAttribute('viewBox', '0 0 ' + n + ' ' + n);
    let d = '';
    info.qr.forEach((row, y) => { for (let x = 0; x < n; x++) if (row[x] === '1') d += 'M' + x + ' ' + y + 'h1v1h-1z'; });
    qr.innerHTML = '<path fill="#0B1026" d="' + d + '"></path>';
    text($('remoteAddr'), info.url.split('#')[0]);
    text($('remotePhones'), info.phones === 1 ? '1 phone paired ·' : info.phones + ' phones paired ·');
    show($('remoteForget'), info.phones > 0);
    if (!info.phones) text($('remotePhones'), 'No phone paired yet');
  }

  async function refreshRemote() {
    if ($('settingsSheet').hidden) return;
    try { renderRemote(await api.remoteInfo()); } catch { renderRemote(null); }
  }

  // ---- about / updates -----------------------------------------------------
  // Asks GitHub only when "Check for updates" is pressed.

  let newer = null; // the version to offer, once a check found one

  async function showVersion() {
    if ($('aboutVersion').textContent || !api.appInfo) return;
    try { text($('aboutVersion'), (await api.appInfo()).version); } catch { /* stays blank */ }
  }

  function renderUpdate(result) {
    const btn = $('updateBtn');
    btn.disabled = false;
    newer = result && result.state === 'update' ? result.latest : null;
    btn.classList.toggle('newer', !!newer);
    const latest = !!result && result.state === 'latest';
    show(btn, !latest);
    show($('upToDate'), latest);
    if (newer) {
      text(btn, 'Get ' + newer);
      text($('updateHint'), 'A new version is out.');
    } else {
      text(btn, 'Check for updates');
      text($('updateHint'), latest ? 'Checked just now.' : 'Couldn\'t check. Are you online?');
    }
  }

  async function checkUpdate() {
    if (newer) { api.openLink('releases'); return; }
    const btn = $('updateBtn');
    btn.disabled = true;
    text(btn, 'Checking…');
    try { renderUpdate(await api.checkUpdate()); } catch { renderUpdate(null); }
  }

  function openSettings() {
    closePicker();
    show($('settingsSheet'), true);
    showVersion();
    refreshRemote(); // after showing: it only works while the sheet is open
    clearInterval(remoteTimer);
    // The pairing code renews itself; keep the QR code current while it shows.
    remoteTimer = setInterval(refreshRemote, 20000);
    $('panel').inert = true;
    render();
    $('closeSettings').focus();
  }

  function closeSettings() {
    if ($('settingsSheet').hidden) return;
    clearInterval(remoteTimer);
    show($('settingsSheet'), false);
    render();
    $('settingsBtn').focus();
  }

  function closePicker() {
    if ($('jobPicker').hidden) return;
    show($('jobPicker'), false);
    $('panel').inert = false;
    $('moreJobs').focus();
  }

  // ---- render --------------------------------------------------------------

  function render() {
    if (!settings) return;
    const running = snap.phase === 'running';
    const idle = snap.phase === 'idle';
    const over = !idle && !running;

    window.LO.motion.set(settings.motion);
    app.dataset.scene = settings.scene;
    // Stays immersive through Goodnight, so the start panel can't show through the fade-in.
    app.classList.toggle('immersive', running || over);
    for (const host of all('[data-scene-host]')) {
      const name = host.dataset.sceneHost;
      show(host, name === settings.scene);
    }
    if (!updaters[settings.scene]) {
      updaters[settings.scene] = scenes[settings.scene].mount(document.querySelector('[data-scene-host="' + settings.scene + '"]'));
    }

    const ring = ringView();
    updaters[settings.scene](ring.ratio, time.sceneEndAt(snap, Date.now()));
    renderDigits(ring.clock);
    text($('ringLabel'), ring.label);
    $('ringArc').setAttribute('stroke-dashoffset', (100 * (1 - ring.ratio)).toFixed(2));

    show($('dryBadge'), !!snap.dryRun);
    pressed($('soundBtn'), settings.sound);
    show($('volume'), settings.sound);
    if (document.activeElement !== $('volume')) $('volume').value = String(settings.volume);
    ambient.setVolume(settings.volume / 100);
    // Settings sheet
    $('motionBtn').setAttribute('aria-checked', String(!window.LO.motion.still()));
    $('startupSwitch').setAttribute('aria-checked', String(!!settings.startWithWindows));
    $('remoteSwitch').setAttribute('aria-checked', String(!!settings.phoneRemote));
    for (const b of all('[data-warn]')) pressed(b, Number(b.dataset.warn) === settings.warnSeconds);
    pressed($('settingsBtn'), !$('settingsSheet').hidden);
    app.classList.toggle('setting', !$('settingsSheet').hidden);

    // Panel
    for (const b of all('[data-pick-scene]')) pressed(b, b.dataset.pickScene === settings.scene);
    for (const b of all('[data-mode]')) pressed(b, b.dataset.mode === settings.mode);
    for (const b of all('[data-ending]')) pressed(b, b.dataset.ending === settings.ending);
    for (const b of all('[data-preset]')) pressed(b, b.dataset.preset === String(settings.sel));
    show($('modeTime'), settings.mode === 'time');
    show($('modeAt'), settings.mode === 'at');
    show($('modeDone'), settings.mode === 'done');
    const custom = settings.sel === 'custom';
    show($('customBtn'), !custom);
    show($('customBox'), custom);
    text($('customLabel'), time.customLabel(settings.customMinutes));
    $('customMinus').disabled = settings.customMinutes <= time.CONSTANTS.CUSTOM_MIN;
    $('customPlus').disabled = settings.customMinutes >= time.CONSTANTS.CUSTOM_MAX;
    text($('atH'), time.pad(settings.atH));
    text($('atM'), time.pad(settings.atM));
    const off = !!snap.hibernateOff;
    text($('idleSummary'), words.idleSummary(settings, Date.now(), off));
    const safe = off && OFF_LINES[settings.ending] ? OFF_LINES[settings.ending] : SAFE_LINES[settings.ending];
    text($('safeText'), safe);
    $('safeLine').classList.toggle('note', off && settings.ending === 'hibernate');
    text($('startError'), startError);
    // The error takes the safe line's place, so the panel never grows.
    show($('startError'), !!startError);
    show($('safeLine'), !startError);
    // Whether the program is still running is checked again on Start.
    $('startBtn').disabled = settings.mode === 'done' && !(settings.jobName && jobs.state !== 'error');
    $('panel').inert = !idle || !$('jobPicker').hidden || !$('settingsSheet').hidden;

    // Running
    show($('running'), running);
    if (running) {
      text($('runSummary'), words.runningSummary(snap));
      show($('soundStatus'), settings.sound);
      text($('soundName'), sounds.SOUNDS[settings.scene].name);
      // Who recorded it, on hover.
      $('soundName').title = sounds.SOUNDS[settings.scene].credit;
    }
    ambient.play(running && settings.sound ? settings.scene : null);

    // Warning
    const warning = running && snap.warning;
    show($('warning'), warning);
    if (warning) {
      text($('warnTitle'), words.warningTitle(snap));
      text($('warnDetail'), words.warningDetail(snap));
      // The bar along the top of the card drains over the last minute.
      const left = Number.isFinite(snap.remainingMs) ? snap.remainingMs / (snap.warnMs || time.CONSTANTS.WARNING_MS) : 1;
      $('warning').style.setProperty('--wp', Math.min(1, Math.max(0, left)).toFixed(3));
    }
    $('running').inert = warning;
    app.classList.toggle('warned', warning);
    app.classList.toggle('over', over);

    // Goodnight
    show($('goodnight'), over);
    if (over) {
      const g = words.goodnight(snap);
      text($('gnTitle'), g.title);
      text($('gnDetail'), g.detail);
      show($('gnButton'), !!g.button);
      text($('gnButton'), g.button || '');
      // After the PC really went off and came back: the sunrise screen.
      $('goodnight').classList.toggle('morning', !!g.morning);
    } else $('goodnight').classList.remove('morning');

    // Move keyboard focus to the safe choice when something urgent appears.
    if (warning && !previous.warning) $('warnSnooze').focus();
    if (over && previous.phase !== snap.phase && !$('gnButton').hidden) $('gnButton').focus();
    previous = { phase: snap.phase, warning };
  }

  function onState(next) {
    snap = next;
    if (next.phase !== 'idle') {
      startError = '';
      closePicker();
    }
    render();
  }

  // ---- input ---------------------------------------------------------------

  async function start() {
    if (starting) return; // checking a program takes a moment
    starting = true;
    const request = { mode: settings.mode, ending: settings.ending };
    if (settings.mode === 'time') request.minutes = words.selectedMinutes(settings);
    else if (settings.mode === 'at') Object.assign(request, { atH: settings.atH, atM: settings.atM });
    else request.jobName = settings.jobName;
    startError = '';
    $('startBtn').blur();
    let reply;
    try {
      reply = await api.start(request);
    } catch {
      reply = { ok: false, error: 'Could not start the timer.' };
    }
    starting = false;
    if (reply && !reply.ok) {
      startError = reply.error;
      render();
    }
  }

  function bind() {
    for (const b of all('[data-pick-scene]')) {
      // Each scene card shows a small still picture of its scene.
      b.style.setProperty('--thumb', 'url("' + window.LO.sceneThumbnail(b.dataset.pickScene) + '")');
      b.addEventListener('click', () => change({ scene: b.dataset.pickScene }));
    }
    for (const b of all('[data-mode]')) {
      b.addEventListener('click', () => {
        change({ mode: b.dataset.mode });
        if (b.dataset.mode === 'done') loadJobs();
      });
    }
    for (const b of all('[data-ending]')) b.addEventListener('click', () => change({ ending: b.dataset.ending }));
    for (const b of all('[data-preset]')) {
      b.addEventListener('click', () => {
        const value = b.dataset.preset;
        change({ sel: value === 'custom' ? 'custom' : Number(value) });
        if (value === 'custom') $('customPlus').focus();
      });
    }
    const custom = (delta) => change({ customMinutes: time.stepCustom(settings.customMinutes, delta) });
    $('customMinus').addEventListener('click', () => custom(-time.CONSTANTS.CUSTOM_STEP));
    $('customPlus').addEventListener('click', () => custom(time.CONSTANTS.CUSTOM_STEP));
    $('hMinus').addEventListener('click', () => change({ atH: time.stepHour(settings.atH, -1) }));
    $('hPlus').addEventListener('click', () => change({ atH: time.stepHour(settings.atH, 1) }));
    $('mMinus').addEventListener('click', () => change({ atM: time.stepMinute(settings.atM, -5) }));
    $('mPlus').addEventListener('click', () => change({ atM: time.stepMinute(settings.atM, 5) }));
    $('soundBtn').addEventListener('click', () => change({ sound: !settings.sound }));
    // Follow the slider live; save once it is let go.
    $('volume').addEventListener('input', () => ambient.setVolume(Number($('volume').value) / 100));
    $('volume').addEventListener('change', () => change({ volume: Number($('volume').value) }));
    $('motionBtn').addEventListener('click', () => change({ motion: window.LO.motion.still() ? 'on' : 'off' }));
    $('settingsBtn').addEventListener('click', () => ($('settingsSheet').hidden ? openSettings() : closeSettings()));
    $('closeSettings').addEventListener('click', closeSettings);
    $('startupSwitch').addEventListener('click', () => change({ startWithWindows: !settings.startWithWindows }));
    $('remoteSwitch').addEventListener('click', () => {
      change({ phoneRemote: !settings.phoneRemote });
      if (!settings.phoneRemote) renderRemote({ on: false });
    });
    $('remoteForget').addEventListener('click', async () => renderRemote(await api.remoteForget()));
    if (api.onRemote) api.onRemote((info) => { if (!$('settingsSheet').hidden) renderRemote(info); });
    $('updateBtn').addEventListener('click', checkUpdate);
    $('whatsNew').addEventListener('click', () => api.openLink('changelog'));
    $('githubLink').addEventListener('click', () => api.openLink('repo'));
    for (const b of all('[data-warn]')) b.addEventListener('click', () => change({ warnSeconds: Number(b.dataset.warn) }));
    $('minBtn').addEventListener('click', () => api.minimize());
    $('closeBtn').addEventListener('click', () => api.close());
    $('startBtn').addEventListener('click', start);
    $('snoozeBtn').addEventListener('click', () => api.snooze(15));
    $('warnSnooze').addEventListener('click', () => api.snooze(15));
    $('cancelBtn').addEventListener('click', () => api.cancel());
    $('warnCancel').addEventListener('click', () => api.cancel());
    $('gnButton').addEventListener('click', () => (snap.phase === 'done' ? api.dismiss() : api.cancel()));
    $('moreJobs').addEventListener('click', openPicker);
    $('closeJobs').addEventListener('click', closePicker);
    $('refreshJobs').addEventListener('click', loadJobs);

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (!$('settingsSheet').hidden) closeSettings();
      else if (!$('jobPicker').hidden) closePicker();
      else if (snap.phase === 'goodnight' || (snap.phase === 'running' && snap.warning)) api.cancel();
    });

    // Gentle parallax on the scene.
    const move = (x, y) => {
      app.style.setProperty('--px', (x * 10).toFixed(1) + 'px');
      app.style.setProperty('--py', (y * 6).toFixed(1) + 'px');
    };
    app.addEventListener('mousemove', (event) => {
      if (window.LO.motion.still()) return;
      const r = app.getBoundingClientRect();
      move(((event.clientX - r.left) / r.width) * 2 - 1, ((event.clientY - r.top) / r.height) * 2 - 1);
    });
    app.addEventListener('mouseleave', () => move(0, 0));
    window.LO.motion.onChange(() => { move(0, 0); if (settings) render(); });
  }

  async function init() {
    const initial = await api.getInitial();
    settings = initial.settings;
    bind();
    api.onState(onState);
    // Changed from the tray card.
    api.onSettings((next) => {
      settings = next;
      render();
    });
    onState(initial.snapshot);
    if (settings.mode === 'done') loadJobs();
    // Keeps "Shuts down at HH:MM" current while nothing is running.
    setInterval(() => { if (snap.phase === 'idle') render(); }, 1000);
  }

  init();
})();
