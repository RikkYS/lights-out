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

  /** The ending that will really happen, given the unsaved-work check. */
  function effectiveEnding(snap) {
    if (snap.finalEnding) return snap.finalEnding;
    if (snap.check && snap.check.unsaved) return 'hibernate';
    return snap.ending;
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
    if (!c || c.pending) return away + 'Checking for unsaved work…';
    if (!c.unsaved) return away + 'Nothing unsaved found. Sweet dreams.';
    if (snap.ending === 'hibernate') return away + 'Hibernating keeps your open work safe.';
    if (c.failed) return away + 'Could not check for unsaved work, so it will hibernate.';
    return away + 'Something looks unsaved, so it will hibernate instead.';
  }

  /** Headline, detail line and button for the Goodnight screen. */
  function goodnight(snap) {
    const ending = snap.finalEnding || snap.ending;
    const switched = snap.finalEnding && snap.finalEnding !== snap.ending;
    if (snap.phase === 'done') {
      const r = snap.result || {};
      if (r.ok === false) {
        return { title: 'Still awake', detail: 'Your PC could not ' + VERBS[ending].plain + '. It is still on.', button: 'Back to the app' };
      }
      let detail = 'Welcome back.';
      if (r.dryRun) detail = 'Dry run: your PC would have ' + (ending === 'sleep' ? 'gone to sleep.' : VERBS[ending].past + '.');
      else if (ending === 'shutdown') detail = 'Your PC is still on. An open app may have stopped the shutdown.';
      return { title: r.dryRun || ending !== 'shutdown' ? 'Goodnight' : 'Still awake', detail, button: 'Back to the app' };
    }
    let detail = VERBS[ending].doing + ' now…';
    if (!snap.finalEnding) detail = 'Checking for unsaved work…';
    else if (switched && snap.check && snap.check.unsaved) {
      detail = (snap.check.failed ? 'Could not check for unsaved work. ' : 'Something looks unsaved. ') + 'Hibernating instead…';
    }
    return { title: 'Goodnight', detail, button: snap.phase === 'goodnight' ? 'Keep my PC on' : null };
  }

  /** "Shuts down at 23:15" line while setting up a timer. */
  function idleSummary(settings, now) {
    const verb = VERBS[settings.ending];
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

  return { VERBS, effectiveEnding, warningTitle, warningDetail, goodnight, idleSummary, runningSummary, selectedMinutes };
});
