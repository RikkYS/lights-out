// The tray card. Like the main window, it only draws what the main process says.
(function () {
  'use strict';
  const { time, words, sounds, scenes } = window.LO;
  const api = window.lightsOut;
  const $ = (id) => document.getElementById(id);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const LABELS = { shutdown: 'Shut down', sleep: 'Sleep', hibernate: 'Hibernate' };
  const ENDINGS = Object.keys(LABELS);

  let settings = null;
  let snap = { phase: 'idle' };
  let error = '';
  let busy = false;
  const updaters = {};

  const text = (el, value) => { if (el.textContent !== value) el.textContent = value; };
  const show = (el, visible) => { if (el.hidden === visible) el.hidden = !visible; };

  // The card offers the three presets; a custom length stays the app's business.
  const minutes = () => ([15, 30, 60].includes(settings.sel) ? settings.sel : words.selectedMinutes(settings));

  function render() {
    if (!settings) return;
    const running = snap.phase === 'running';
    const idle = snap.phase === 'idle';
    window.LO.motion.set(settings.motion);
    $('card').dataset.scene = settings.scene;
    for (const host of all('[data-scene-host]')) show(host, host.dataset.sceneHost === settings.scene);
    if (!updaters[settings.scene]) {
      updaters[settings.scene] = scenes[settings.scene].mount(document.querySelector('[data-scene-host="' + settings.scene + '"]'));
    }
    updaters[settings.scene](running ? snap.ratio : 1, time.sceneEndAt(snap, Date.now()));
    show($('dry'), !!snap.dryRun);
    show($('idleView'), idle);
    show($('runView'), running);
    show($('endView'), !idle && !running);

    if (idle) {
      for (const b of all('[data-minutes]')) b.setAttribute('aria-pressed', String(Number(b.dataset.minutes) === minutes()));
      text($('start'), 'Start · ' + time.formatHHMM(Date.now() + minutes() * 60000));
      text($('ending'), 'Then: ' + LABELS[settings.ending] + ' ▾');
      text($('error'), error);
      show($('error'), !!error);
      // The error takes the heading's place, so nothing moves out of view.
      show($('heading'), !error);
    } else if (running) {
      const waiting = snap.remainingMs === null;
      text($('clock'), waiting ? time.formatClock(Math.floor(snap.elapsedMs / 1000) * 1000) : time.formatClock(snap.remainingMs));
      text($('summary'), snap.warning ? words.warningTitle(snap) : words.runningSummary(snap));
      document.querySelector('.time').classList.toggle('warning', !!snap.warning);
      $('fill').style.width = Math.round(snap.ratio * 100) + '%';
      text($('sound'), settings.sound ? '♪ ' + sounds.SOUNDS[settings.scene].name : 'Sound off');
    } else {
      const g = words.goodnight(snap);
      text($('endTitle'), g.title);
      text($('endDetail'), g.detail);
      show($('endButton'), !!g.button);
      text($('endButton'), g.button || '');
    }
  }

  async function change(patch) {
    Object.assign(settings, patch);
    error = '';
    render();
    await api.saveSettings(patch);
  }

  async function start() {
    if (busy) return;
    busy = true;
    error = '';
    let reply;
    try {
      reply = await api.start({ mode: 'time', minutes: minutes(), ending: settings.ending });
    } catch {
      reply = { ok: false, error: 'Could not start the timer.' };
    }
    busy = false;
    if (reply && !reply.ok) {
      error = reply.error;
      render();
    }
  }

  function bind() {
    for (const b of all('[data-minutes]')) b.addEventListener('click', () => change({ sel: Number(b.dataset.minutes), mode: 'time' }));
    for (const b of all('[data-snooze]')) b.addEventListener('click', () => api.snooze(Number(b.dataset.snooze)));
    for (const b of all('.open')) b.addEventListener('click', () => api.openApp());
    $('ending').addEventListener('click', () => change({ ending: ENDINGS[(ENDINGS.indexOf(settings.ending) + 1) % ENDINGS.length] }));
    $('start').addEventListener('click', start);
    $('cancel').addEventListener('click', () => api.cancel());
    $('endButton').addEventListener('click', () => (snap.phase === 'done' ? api.dismiss() : api.cancel()));
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape') api.hidePanel(); });
  }

  async function init() {
    const initial = await api.getInitial();
    settings = initial.settings;
    snap = initial.snapshot;
    bind();
    api.onState((next) => {
      snap = next;
      if (next.phase !== 'idle') error = '';
      render();
    });
    api.onSettings((next) => {
      settings = next;
      render();
    });
    render();
    setInterval(() => { if (snap.phase === 'idle') render(); }, 1000);
  }

  init();
})();
