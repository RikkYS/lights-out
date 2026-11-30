// The countdown itself. Everything is derived from absolute timestamps, so a
// late or throttled tick never makes the timer drift.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./time.js'));
  else (root.LO = root.LO || {}).engine = factory(root.LO.time);
})(globalThis, function (time) {
  'use strict';

  const { WARNING_MS, QUIET_MS, OVERDUE_MS, SNOOZE_MS } = time.CONSTANTS;
  // Each run keeps its own warning length (s.warn), chosen in Settings.

  function createEngine({ now }) {
    let s = null; // null = not running

    function startTimed(endAt, totalMs, warn = WARNING_MS) {
      s = { kind: 'timed', endAt, totalMs, warn, lastTick: now() };
    }

    function startWatch(jobName, warn = WARNING_MS) {
      s = {
        kind: 'watch', jobName, warn, startedAt: now(), lastTick: now(),
        quietEndAt: null, holdUntil: null, exited: false
      };
    }

    function stop() { s = null; }

    /** Milliseconds left, or null while a watched job is still busy. */
    function remainingMs() {
      if (!s) return null;
      if (s.kind === 'timed') return Math.max(0, s.endAt - now());
      if (s.quietEndAt === null) return null;
      return Math.max(0, Math.max(s.quietEndAt, s.holdUntil || 0) - now());
    }

    /** 1 at the start, 0 at the end. Drives ring and scene. */
    function ratio() {
      if (!s) return 1;
      const left = remainingMs();
      if (left === null) return 1;
      return time.clamp(left / (s.kind === 'timed' ? s.totalMs : QUIET_MS), 0, 1);
    }

    /**
     * Notice long gaps (PC was asleep, clock jumped). Instead of acting at once
     * on wake-up, give the user a fresh warning period.
     */
    function tick() {
      if (!s) return { recovered: false };
      const t = now();
      let recovered = false;
      if (s.kind === 'timed') {
        if (t - s.endAt > OVERDUE_MS) {
          s.endAt = t + s.warn;
          recovered = true;
        }
      } else if (t - s.lastTick > OVERDUE_MS) {
        s.quietEndAt = s.exited ? t + s.warn : null;
        s.holdUntil = null;
        recovered = true;
      }
      s.lastTick = t;
      return { recovered };
    }

    /** The PC just woke up: never act without a full warning first. */
    function resume() {
      if (!s) return false;
      const t = now();
      if (s.kind === 'timed') {
        if (s.endAt - t >= s.warn) return false;
        s.endAt = t + s.warn;
      } else {
        s.quietEndAt = s.exited ? t + s.warn : null;
        s.holdUntil = null;
      }
      s.lastTick = t;
      return true;
    }

    /** Feed one activity sample of the watched job. */
    function sample(result) {
      if (!s || s.kind !== 'watch') return;
      const t = now();
      if (!result || !result.ok) {
        // Unknown is treated as busy: never act on a failed reading.
        if (!s.exited) s.quietEndAt = null;
        return;
      }
      if (!result.running) {
        if (!s.exited) {
          s.exited = true;
          s.quietEndAt = Math.min(s.quietEndAt === null ? Infinity : s.quietEndAt, t + s.warn);
        }
        return;
      }
      if (s.exited) {
        s.exited = false;
        s.quietEndAt = null;
      }
      if (result.idle) {
        if (s.quietEndAt === null) s.quietEndAt = t + QUIET_MS;
      } else {
        s.quietEndAt = null;
      }
    }

    function snooze(ms) {
      if (!s) return;
      const add = ms === undefined ? SNOOZE_MS : ms;
      if (s.kind === 'timed') {
        s.endAt = Math.max(s.endAt, now()) + add;
        s.totalMs += add;
      } else {
        const current = Math.max(s.holdUntil || 0, s.quietEndAt || 0, now());
        s.holdUntil = current + add;
      }
    }

    function info() {
      if (!s) return null;
      const left = remainingMs();
      return {
        kind: s.kind,
        remainingMs: left,
        ratio: ratio(),
        warning: time.isWarning(left, s.warn),
        warnMs: s.warn,
        // "Shuts down at": unknown while a job is busy.
        endsAt: left === null ? null : now() + left,
        jobName: s.kind === 'watch' ? s.jobName : null,
        elapsedMs: s.kind === 'watch' ? now() - s.startedAt : null,
        exited: s.kind === 'watch' ? s.exited : false
      };
    }

    return { startTimed, startWatch, stop, tick, resume, sample, snooze, remainingMs, ratio, info, isActive: () => s !== null };
  }

  return { createEngine };
});
