// What the tray shows for a given timer snapshot, and where its panel goes.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./time.js'));
  else (root.LO = root.LO || {}).trayModel = factory(root.LO.time);
})(globalThis, function (time) {
  'use strict';

  /** Number, ring and colour of the tray icon. */
  function iconFor(snap) {
    if (snap.phase !== 'running') return { text: '', share: 0, tone: 'calm' };
    const share = Math.round(time.clamp(snap.ratio, 0, 1) * 40) / 40;
    const left = snap.remainingMs;
    if (left === null) return { text: '..', share: 1, tone: 'calm' };
    if (left <= time.CONSTANTS.WARNING_MS) {
      return { text: String(Math.max(1, Math.ceil(left / 1000))), share, tone: 'last' };
    }
    // Whole minutes left, rounded down like the clock in the app: 6:50 shows 6.
    const minutes = Math.floor(left / 60000);
    const text = minutes < 100 ? String(minutes) : Math.min(12, Math.floor(minutes / 60)) + 'h';
    return { text, share, tone: minutes <= 10 ? 'soon' : 'calm' };
  }

  function trayModel(snap) {
    const running = snap.phase === 'running';
    const ending = snap.phase === 'goodnight';
    let status = 'No timer running';
    if (running) {
      status = snap.remainingMs === null
        ? 'Waiting for ' + snap.jobName
        : time.formatClock(snap.remainingMs) + ' left';
    } else if (ending) status = 'Goodnight…';
    else if (snap.phase === 'acting') status = 'Finishing…';
    return {
      status,
      tooltip: 'Lights Out · ' + status + (snap.dryRun ? ' (dry run)' : ''),
      canSnooze: running,
      canCancel: running || ending,
      icon: iconFor(snap)
    };
  }

  /**
   * Top-left corner of the panel: next to the tray icon, kept inside the work
   * area. Works for a taskbar on any side; falls back to the bottom right.
   */
  function placePanel(icon, area, size, gap = 8) {
    const known = icon && icon.width > 0 && icon.height > 0;
    let x = area.x + area.width - size.width - gap;
    let y = area.y + area.height - size.height - gap;
    if (known) {
      x = icon.x + icon.width / 2 - size.width / 2;
      // Taskbar on top: open downwards.
      if (icon.y + icon.height <= area.y) y = area.y + gap;
      if (icon.x + icon.width <= area.x) x = area.x + gap; // left side
    }
    return {
      x: Math.round(time.clamp(x, area.x + gap, area.x + area.width - size.width - gap)),
      y: Math.round(time.clamp(y, area.y + gap, area.y + area.height - size.height - gap))
    };
  }

  return { trayModel, iconFor, placePanel };
});
