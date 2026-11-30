'use strict';
// The small card that opens from the tray icon.
const path = require('path');
const { placePanel } = require('../shared/tray-model.js');

const SIZE = { width: 280, height: 344 };
// Clicking the icon while the card is open first blurs (hides) it; without this
// pause the same click would open it again at once.
const REOPEN_MS = 300;
// Windows' hidden-icons (^) panel stays on top of a card opened from it, so the
// card is moved to the top again a moment later. Focus is only asked for once:
// asking again while that panel closes makes Windows hand focus back to it, and
// the card hides on blur.
const RAISE_AGAIN_MS = 80;

function createPanel(electron, { webPreferences, page, prepare, onShow, isQuitting, setQuitting, zoom = 1, now = Date.now, later = setTimeout }) {
  // On small screens the whole app is zoomed out; the card follows.
  const size = { width: Math.round(SIZE.width * zoom), height: Math.round(SIZE.height * zoom) };
  let win = null;
  let wanted = false; // false cancels a card that is still loading
  let hiddenAt = -Infinity;

  function hide() {
    wanted = false;
    if (win && !win.isDestroyed() && win.isVisible()) {
      hiddenAt = now();
      win.hide();
    }
  }

  function create() {
    win = new electron.BrowserWindow({
      ...size,
      useContentSize: true,
      show: false,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: '#1A2040',
      title: 'Lights Out',
      webPreferences
    });
    // Above other always-on-top windows, like the taskbar's own panels.
    win.setAlwaysOnTop(true, 'pop-up-menu');
    prepare(win);
    win.loadFile(path.join(page));
    win.on('blur', hide);
    // Never block a Windows log-off or shutdown.
    win.on('query-session-end', setQuitting);
    win.on('session-end', setQuitting);
    win.on('close', (event) => {
      if (isQuitting()) return;
      event.preventDefault();
      hide();
    });
  }

  function show(iconBounds) {
    wanted = true;
    const first = !win;
    if (first) create();
    const point = iconBounds && iconBounds.width > 0
      ? { x: Math.round(iconBounds.x + iconBounds.width / 2), y: Math.round(iconBounds.y + iconBounds.height / 2) }
      : electron.screen.getCursorScreenPoint();
    const area = electron.screen.getDisplayNearestPoint(point).workArea;
    const at = placePanel(iconBounds, area, size);
    win.setBounds({ ...at, ...size });
    const raise = () => {
      if (wanted && win && !win.isDestroyed() && win.isVisible()) win.moveTop();
    };
    const reveal = () => {
      if (!wanted || !win || win.isDestroyed()) return;
      onShow(win);
      win.show();
      win.moveTop();
      win.focus();
      later(raise, RAISE_AGAIN_MS);
    };
    if (first) win.once('ready-to-show', reveal);
    else reveal();
  }

  function toggle(iconBounds) {
    if (win && !win.isDestroyed() && win.isVisible()) return hide();
    if (now() - hiddenAt < REOPEN_MS) return undefined;
    return show(iconBounds);
  }

  return {
    toggle,
    hide,
    window: () => (win && !win.isDestroyed() ? win : null),
    destroy() {
      if (win && !win.isDestroyed()) win.destroy();
      win = null;
    }
  };
}

module.exports = { createPanel, SIZE, REOPEN_MS };
