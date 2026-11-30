// All the wording that depends on timer state.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./time.js'));
  else (root.LO = root.LO || {}).words = factory(root.LO.time);
})(globalThis, function (time) {
  'use strict';

  const VERBS = {
    shutdown: { at: 'Shuts down at', when: 'Shuts down', doing: 'Shutting down', plain: 'shut down', past: 'shut down' },
    sleep: { at: 'Sleeps at', when: 'Sleeps', doing: 'Going to sleep', plain: 'sleep', past: 'put to sleep' },
    hibernate: { at: 'Hibernates at', when: 'Hibernates', doing: 'Hibernating', plain: 'hibernate', past: 'hibernated' }
  };

  /** The ending that will really happen, given the unsaved-work check and whether this PC can hibernate. */
  function effectiveEnding(snap) {
    if (snap.finalEnding) return snap.finalEnding;
    const target = snap.check && snap.check.unsaved ? 'hibernate' : snap.ending;
    return target === 'hibernate' && snap.hibernateOff ? 'sleep' : target;
  }

  /** "7 h 32 min", "45 min", "less than a minute". */
  function duration(ms) {
    const mins = Math.floor(Math.max(0, ms) / 60000);
    if (mins < 1) return 'less than a minute';
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (!h) return m + ' min';
    return m ? h + ' h ' + m + ' min' : h + ' h';
  }

  function warningTitle(snap) {
    const secs = Math.max(1, Math.ceil(snap.remainingMs / 1000));
    // A long warning reads as a clock (2:45), the last minute in seconds.
    const left = secs > 60 ? Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0') : secs + 's';
    return VERBS[effectiveEnding(snap)].doing + ' in ' + left;
  }

  function warningDetail(snap) {
    const away = snap.recovered ? 'Your PC was away. ' : '';
    const c = snap.check;
    const off = !!snap.hibernateOff;
    const offNote = 'Hibernate is off on this PC, so it will sleep instead.';
    if (!c || c.pending) return away + 'Checking for unsaved work…';
    if (!c.unsaved) return away + (off && snap.ending === 'hibernate' ? offNote : 'Nothing unsaved found. Sweet dreams.');
    if (snap.ending === 'hibernate') return away + (off ? offNote : 'Hibernating keeps your open work safe.');
    if (c.failed) return away + 'Could not check for unsaved work, so it will ' + (off ? 'sleep.' : 'hibernate.');
    if (off) return away + 'Something looks unsaved. ' + offNote;
    return away + 'Something looks unsaved, so it will hibernate instead.';
  }

  /** What happened while the PC was off, for the wake-up screen. */
  function sleptLine(snap, r) {
    const from = time.formatHHMM(r.sleptAt);
    const length = duration(r.wokeAt - r.sleptAt);
    if (snap.noHibernate) return 'Hibernate is off on this PC, so it slept instead: from ' + from + ' for ' + length + '.';
    if ((snap.finalEnding || snap.ending) === 'hibernate') return 'Your PC hibernated at ' + from + ' and slept ' + length + '.';
    return 'Your PC went to sleep at ' + from + ' and slept ' + length + '.';
  }

  /** "Good morning" from 5:00 to 11:59, otherwise "Welcome back". */
  const greeting = (when) => {
    const h = new Date(when).getHours();
    return h >= 5 && h < 12 ? 'Good morning' : 'Welcome back';
  };

  /** Headline, detail line and button for the Goodnight screen. */
  function goodnight(snap) {
    const ending = snap.finalEnding || snap.ending;
    const switched = snap.finalEnding && snap.finalEnding !== snap.ending;
    const back = 'Back to the app';
    if (snap.phase === 'done') {
      const r = snap.result || {};
      if (r.ok === false) {
        return { title: 'Still awake', detail: 'Your PC could not ' + VERBS[ending].plain + '. It is still on.', button: back };
      }
      if (r.dryRun) {
        return { title: 'Goodnight', detail: 'Dry run: your PC would have ' + (ending === 'sleep' ? 'gone to sleep.' : VERBS[ending].past + '.'), button: back };
      }
      // Only say "welcome back" when the PC really went off and came back.
      if (r.slept) return { title: greeting(r.wokeAt), detail: sleptLine(snap, r), button: back, morning: true };
      if (ending === 'shutdown') return { title: 'Still awake', detail: 'Your PC is still on. An open app may have stopped the shutdown.', button: back };
      return { title: 'Still awake', detail: 'Your PC didn\'t ' + VERBS[ending].plain + '. It\'s still on.', button: back };
    }
    let detail = VERBS[ending].doing + ' now…';
    if (!snap.finalEnding) detail = 'Checking for unsaved work…';
    else if (snap.noHibernate) {
      detail = (snap.check && snap.check.unsaved && snap.ending !== 'hibernate' ? 'Something looks unsaved. ' : '') +
        'Hibernate is off on this PC, so it\'s going to sleep instead…';
    } else if (switched && snap.check && snap.check.unsaved) {
      detail = (snap.check.failed ? 'Could not check for unsaved work. ' : 'Something looks unsaved. ') + 'Hibernating instead…';
    }
    return { title: 'Goodnight', detail, button: snap.phase === 'goodnight' ? 'Keep my PC on' : null };
  }

  /** "Shuts down at 23:15" line while setting up a timer. */
  function idleSummary(settings, now, hibernateOff) {
    const verb = VERBS[settings.ending === 'hibernate' && hibernateOff ? 'sleep' : settings.ending];
    if (settings.mode === 'done') return '2 quiet minutes, then ' + verb.plain;
    const end = settings.mode === 'at'
      ? time.nextOccurrence(settings.atH, settings.atM, now)
      : now + selectedMinutes(settings) * 60000;
    return verb.at + ' ' + time.formatHHMM(end);
  }

  function runningSummary(snap) {
    const verb = VERBS[effectiveEnding(snap)];
    if (snap.endsAt === null) return verb.when + ' when ' + snap.jobName + ' is done';
    return verb.at + ' ' + time.formatHHMM(snap.endsAt);
  }

  const selectedMinutes = (settings) => (settings.sel === 'custom' ? settings.customMinutes : settings.sel);

  return { VERBS, effectiveEnding, duration, warningTitle, warningDetail, goodnight, idleSummary, runningSummary, selectedMinutes };
});
