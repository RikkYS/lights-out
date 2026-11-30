// Orchestrates one timer run: warning, unsaved-work check, Goodnight screen,
// power action. All side effects are injected, so it runs the same under
// Electron, in unit tests and in the browser UI tests.
//
// Phases: idle -> running -> goodnight -> acting -> done -> idle
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./time.js'), require('./engine.js'), require('./settings-schema.js'));
  } else {
    (root.LO = root.LO || {}).controller = factory(root.LO.time, root.LO.engine, root.LO.schema);
  }
})(globalThis, function (time, engineLib, schema) {
  'use strict';

  const GOODNIGHT_MS = 4000;
  const CHECK_TIMEOUT_MS = 20000;
  const SAMPLE_EVERY_MS = 5000;
  const STALL_MS = time.CONSTANTS.OVERDUE_MS;
  // How long the screen stays black after a real command before we conclude
  // that nothing happened and the PC is still on. Windows normally goes down or
  // to sleep first; writing the hibernation file can take a while, so sleep and
  // hibernate get longer.
  const SETTLE_MS = 30000;
  const SETTLE_SLEEP_MS = 90000;

  const WORDS = {
    shutdown: { doing: 'Shutting down', done: 'shut down' },
    sleep: { doing: 'Going to sleep', done: 'sleep' },
    hibernate: { doing: 'Hibernating', done: 'hibernate' }
  };

  function createController(deps) {
    const now = deps.now || Date.now;
    const engine = engineLib.createEngine({ now });
    const log = deps.log || (() => {});

    let phase = 'idle';
    let run = 0; // bumps on every start/cancel; stale async work checks it
    let ending = 'shutdown';
    let warned = false;
    let check = null; // { unsaved, failed, titles } | 'pending' | null
    let checkId = 0;
    let goodnight = null; // { since, result }
    let finalEnding = null;
    let result = null; // { ok, dryRun, action, error }
    let sampling = false;
    let lastSample = -Infinity;
    let recovered = false;
    let lastTick = 0;
    let pending = null; // a command was issued; waiting to see what happens
    let woke = false; // the PC woke up while the action was in progress
    let warnMs = time.CONSTANTS.WARNING_MS; // this run's warning length
    let noHibernate = false; // this run sleeps because hibernate is off (or failed)

    /** True when Windows says this PC can't hibernate (unknown counts as can). */
    const hibernateOff = () => !!deps.canHibernate && safely('hibernate check', () => deps.canHibernate()) === false;

    function snapshot() {
      const info = phase === 'running' ? engine.info() : null;
      return {
        phase,
        ending,
        finalEnding,
        now: now(),
        kind: info ? info.kind : null,
        remainingMs: info ? info.remainingMs : (phase === 'idle' ? null : 0),
        ratio: info ? info.ratio : (phase === 'idle' ? 1 : 0),
        warning: info ? info.warning : false,
        warnMs,
        endsAt: info ? info.endsAt : null,
        jobName: info ? info.jobName : null,
        elapsedMs: info ? info.elapsedMs : null,
        exited: info ? info.exited : false,
        recovered,
        check: check === 'pending' ? { pending: true } : check,
        result,
        hibernateOff: hibernateOff(),
        noHibernate,
        dryRun: !!deps.isDryRun()
      };
    }

    const emit = () => { if (deps.emit) deps.emit(snapshot()); };

    function safely(what, fn) {
      try {
        const r = fn();
        if (r && typeof r.catch === 'function') return r.catch((e) => log(what + ' failed: ' + e.message));
        return r;
      } catch (e) {
        log(what + ' failed: ' + e.message);
        return undefined;
      }
    }

    /** Ask for unsaved work. Any failure counts as "unsaved" (the safe side). */
    function startCheck() {
      const id = ++checkId;
      const myRun = run;
      check = 'pending';
      Promise.resolve()
        .then(() => deps.checkUnsaved())
        .then(
          (r) => {
            if (!r || typeof r.unsaved !== 'boolean') return { unsaved: true, failed: true, titles: [] };
            return { unsaved: r.unsaved || !!r.failed, failed: !!r.failed, titles: r.titles || [] };
          },
          (e) => {
            log('unsaved check failed: ' + (e && e.message));
            return { unsaved: true, failed: true, titles: [] };
          }
        )
        .then((r) => {
          if (id !== checkId || myRun !== run) return;
          check = r;
          emit();
        });
    }

    function reset() {
      run++;
      checkId++;
      engine.stop();
      phase = 'idle';
      warned = false;
      check = null;
      goodnight = null;
      finalEnding = null;
      result = null;
      recovered = false;
      pending = null;
      woke = false;
      noHibernate = false;
      sampling = false;
      lastSample = -Infinity;
    }

    function start(request) {
      if (phase !== 'idle' && phase !== 'done') return { ok: false, error: 'A timer is already running.' };
      const req = schema.sanitizeStartRequest(request);
      if (!req) return { ok: false, error: 'That timer setting is not valid.' };
      reset();
      ending = req.ending;
      warnMs = req.warnMs;
      const t = now();
      lastTick = t;
      if (req.mode === 'time') engine.startTimed(t + req.minutes * 60000, req.minutes * 60000, warnMs);
      else if (req.mode === 'at') {
        const endAt = time.nextOccurrence(req.atH, req.atM, t);
        engine.startTimed(endAt, endAt - t, warnMs);
      } else engine.startWatch(req.jobName, warnMs);
      phase = 'running';
      if (deps.onActive) safely('power blocker', () => deps.onActive(true));
      tick();
      return { ok: true };
    }

    function cancel() {
      if (phase !== 'running' && phase !== 'goodnight') return false;
      reset();
      if (deps.onActive) safely('power blocker', () => deps.onActive(false));
      emit();
      return true;
    }

    /** Leave the Goodnight screen after the action ran (or was a dry run). */
    function dismiss() {
      if (phase !== 'done') return false;
      reset();
      emit();
      return true;
    }

    function snooze(minutes) {
      if (phase !== 'running') return false;
      // Only the two amounts the buttons offer.
      engine.snooze(minutes === 30 ? 2 * time.CONSTANTS.SNOOZE_MS : time.CONSTANTS.SNOOZE_MS);
      recovered = false;
      tick();
      return true;
    }

    function pollJob() {
      const info = engine.info();
      if (!info || info.kind !== 'watch' || sampling || now() - lastSample < SAMPLE_EVERY_MS) return;
      const myRun = run;
      sampling = true;
      lastSample = now();
      Promise.resolve()
        .then(() => deps.sampleJob(info.jobName))
        .catch((e) => {
          log('process sample failed: ' + (e && e.message));
          return { ok: false };
        })
        .then((r) => {
          if (myRun !== run) return;
          sampling = false;
          if (phase !== 'running') return;
          engine.sample(r);
          tick();
        });
    }

    function enterGoodnight() {
      phase = 'goodnight';
      goodnight = { since: now() };
      finalEnding = null;
      engine.stop();
      startCheck(); // always re-check: the warning-time answer may be stale
    }

    function decide() {
      const unsaved = check.unsaved && ending !== 'hibernate';
      const target = unsaved ? 'hibernate' : ending;
      // Hibernate turned off on this PC: sleep, which also keeps open work.
      noHibernate = target === 'hibernate' && hibernateOff();
      finalEnding = noHibernate ? 'sleep' : target;
      if (unsaved && finalEnding !== ending && deps.notify) {
        const off = noHibernate;
        safely('notify', () => deps.notify(off ? 'Sleeping instead' : 'Hibernating instead',
          check.failed
            ? 'Could not check for unsaved work, so your PC will ' + (off ? 'sleep' : 'hibernate') + ' to be safe.'
            : 'Something looks unsaved, so your PC will ' + (off ? 'sleep instead. Hibernate is off on this PC.' : 'hibernate instead.')));
      }
    }

    async function act() {
      const myRun = run;
      const action = finalEnding;
      const dryRun = !!deps.isDryRun();
      const stale = () => myRun !== run;
      phase = 'acting';
      const issued = now();
      emit();
      let outcome = await attempt(action, dryRun);
      if (!outcome.ok && action === 'hibernate') {
        // Hibernation can be disabled. Sleep also keeps open work; never fall
        // back to shutting down.
        const fallback = await attempt('sleep', dryRun);
        if (fallback.ok) {
          finalEnding = 'sleep';
          noHibernate = true;
          outcome = fallback;
        }
      }
      if (stale()) return;
      if (deps.onActive) safely('power blocker', () => deps.onActive(false));
      // A command that only returned after a sleep (sleep.ps1 does) is finished.
      const slept = woke || now() - issued >= STALL_MS;
      if (outcome.ok && !dryRun && !slept) {
        // Stay on the black screen: Windows is about to go down or to sleep.
        pending = { since: now(), issued, outcome };
        emit();
        return;
      }
      await finish(outcome.ok && !dryRun ? Object.assign({}, outcome, { slept: true, sleptAt: issued, wokeAt: now() }) : outcome);
    }

    async function finish(outcome) {
      pending = null;
      phase = 'done';
      result = outcome;
      if (!outcome.ok && deps.notify) {
        safely('notify', () => deps.notify('Lights Out could not ' + WORDS[finalEnding].done, 'Your PC is still on.'));
      }
      emit();
    }

    /**
     * The black screen ends. `slept` says whether the PC really went off (a wake
     * was seen) or the wait simply ran out with the PC still on.
     */
    function settle(slept) {
      const extra = slept ? { slept: true, sleptAt: pending.issued, wokeAt: now() } : { slept: false };
      finish(Object.assign({}, pending.outcome, extra)).catch((e) => log('finishing failed: ' + e.message));
    }

    async function attempt(action, dryRun) {
      try {
        await deps.runPower(action, { dryRun });
        return { ok: true, dryRun, action };
      } catch (e) {
        log('power action ' + action + ' failed: ' + (e && e.message));
        return { ok: false, dryRun, action, error: String((e && e.message) || e) };
      }
    }

    /** The PC slept during Goodnight: warn again instead of acting on wake. */
    function backToWarning() {
      checkId++;
      check = null;
      goodnight = null;
      finalEnding = null;
      woke = false;
      warned = false;
      recovered = true;
      engine.startTimed(now() + warnMs, warnMs, warnMs);
      phase = 'running';
    }

    /** Called when Windows reports that the PC woke up. */
    function resume() {
      if (phase === 'goodnight' || phase === 'acting') woke = true;
      if (phase === 'acting' && pending) settle(true);
      else if (phase === 'goodnight' && !goodnight.acting) backToWarning();
      else if (phase === 'running' && engine.resume()) {
        recovered = true;
        warned = false;
      }
      lastTick = now();
      tick();
    }

    function tick() {
      const stalled = now() - lastTick > STALL_MS;
      lastTick = now();
      if (phase === 'goodnight' && stalled && !goodnight.acting) backToWarning();
      if (phase === 'acting' && pending) {
        // A long gap between ticks means the PC was off, even if the wake event
        // hasn't arrived yet; a plain timeout means nothing happened.
        if (stalled) settle(true);
        else if (now() - pending.since >= (finalEnding === 'shutdown' ? SETTLE_MS : SETTLE_SLEEP_MS)) settle(false);
      }
      if (phase === 'running') {
        if (engine.tick().recovered) {
          recovered = true;
          warned = false;
        }
        const info = engine.info();
        if (info.remainingMs === 0) {
          enterGoodnight();
        } else {
          if (info.warning && !warned) {
            warned = true;
            startCheck();
            if (deps.notify) {
              const secs = Math.ceil(info.remainingMs / 1000);
              const when = secs > 90 ? Math.round(secs / 60) + ' minutes' : secs + ' seconds';
              const shown = ending === 'hibernate' && hibernateOff() ? 'sleep' : ending;
              safely('notify', () => deps.notify(WORDS[shown].doing + ' in ' + when,
                'Open Lights Out to add 15 minutes or cancel.'));
            }
            if (deps.onWarning) safely('show window', () => deps.onWarning());
          } else if (!info.warning && warned) {
            warned = false;
            checkId++;
            check = null;
          }
          pollJob();
        }
      }
      if (phase === 'goodnight' && !goodnight.acting) {
        const waited = now() - goodnight.since;
        if (check === 'pending' && waited > CHECK_TIMEOUT_MS) {
          checkId++;
          check = { unsaved: true, failed: true, titles: [] };
        }
        if (check !== 'pending') {
          if (!finalEnding) decide();
          if (waited >= GOODNIGHT_MS) {
            goodnight.acting = true;
            act().catch((e) => log('action failed: ' + e.message));
          }
        }
      }
      emit();
    }

    return {
      start, cancel, snooze, dismiss, tick, resume, snapshot,
      isActive: () => phase === 'running' || phase === 'goodnight' || phase === 'acting'
    };
  }

  return { createController, GOODNIGHT_MS, CHECK_TIMEOUT_MS, SAMPLE_EVERY_MS, SETTLE_MS, SETTLE_SLEEP_MS, WORDS };
});
