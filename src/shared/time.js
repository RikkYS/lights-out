// Pure timer maths and formatting. No Electron, no DOM.
// Loaded with require() in Node and with <script> in the renderer.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.LO = root.LO || {}).time = factory();
})(globalThis, function () {
  'use strict';

  const MINUTE = 60 * 1000;
  const CONSTANTS = Object.freeze({
    CUSTOM_MIN: 15,
    CUSTOM_MAX: 720,
    CUSTOM_STEP: 15,
    AT_MINUTE_STEP: 5,
    SNOOZE_MS: 15 * MINUTE,
    WARNING_MS: MINUTE,
    QUIET_MS: 2 * MINUTE,
    OVERDUE_MS: 10 * 1000 // later than this means the PC was asleep or stalled
  });

  const pad = (n) => String(n).padStart(2, '0');
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /** Countdown text: M:SS under an hour, H:MM:SS from an hour up. */
  function formatClock(ms) {
    const s = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    return h > 0 ? h + ':' + pad(m) + ':' + pad(r) : m + ':' + pad(r);
  }

  /** Wall-clock HH:MM for a timestamp. */
  function formatHHMM(timestamp) {
    const d = new Date(timestamp);
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  /**
   * Absolute timestamp of the next h:m. Anything 60 s away or less counts as
   * passed and means tomorrow. Uses the calendar (not +24 h) so DST days work.
   */
  function nextOccurrence(h, m, now) {
    const t = new Date(now);
    t.setHours(h, m, 0, 0);
    if (t.getTime() - now <= 60 * 1000) {
      t.setDate(t.getDate() + 1);
      t.setHours(h, m, 0, 0);
    }
    return t.getTime();
  }

  function stepCustom(minutes, delta) {
    return clamp(minutes + delta, CONSTANTS.CUSTOM_MIN, CONSTANTS.CUSTOM_MAX);
  }

  function customLabel(minutes) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return (h > 0 ? h + 'h ' : '') + pad(m) + 'm';
  }

  /** Default "At a time" value: one hour from now, rounded up to 5 minutes. */
  function defaultAtTime(now) {
    const d = new Date(now + 60 * MINUTE);
    const rounded = Math.ceil(d.getMinutes() / 5) * 5;
    d.setMinutes(rounded, 0, 0); // 60 rolls over into the next hour
    return { atH: d.getHours(), atM: d.getMinutes() };
  }

  const stepHour = (h, delta) => (((h + delta) % 24) + 24) % 24;
  const stepMinute = (m, delta) => (((m + delta) % 60) + 60) % 60;

  /** Whether the warning should be showing (it lasts warnMs, a minute by default). */
  function isWarning(remainingMs, warnMs = CONSTANTS.WARNING_MS) {
    return remainingMs !== null && remainingMs > 0 && remainingMs <= warnMs;
  }

  /**
   * When the scene's goodnight ending should be finished: the moment the timer
   * reaches zero while counting down; already over once Goodnight shows; null
   * when idle or while waiting for a program (no end in sight yet).
   */
  function sceneEndAt(snap, now) {
    if (!snap || snap.phase === 'idle') return null;
    if (snap.phase !== 'running') return now;
    return typeof snap.remainingMs === 'number' ? now + snap.remainingMs : null;
  }

  /** Fit the 420x810 window into small work areas by scaling the whole page. */
  function fitWindow(workArea) {
    const W = 420;
    const H = 810;
    const zoom = Math.min(1, (workArea.height - 8) / H, (workArea.width - 8) / W);
    const z = Math.max(0.5, Math.floor(zoom * 1000) / 1000);
    return { width: Math.round(W * z), height: Math.round(H * z), zoom: z };
  }

  return {
    CONSTANTS, pad, clamp, formatClock, formatHHMM, nextOccurrence, stepCustom,
    customLabel, defaultAtTime, stepHour, stepMinute, isWarning, sceneEndAt,
    fitWindow
  };
});
