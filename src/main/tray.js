'use strict';
const { drawIcon } = require('../shared/tray-icon.js');
const { trayModel } = require('../shared/tray-model.js');

/** `electron` is passed in so this can be tested with a fake. */
function createTray(electron, { onPanel, onSnooze, onCancel, onOpen, onQuit }) {
  const { Tray, Menu, nativeImage } = electron;

  function image(spec) {
    const bitmap = (scale) => Buffer.from(drawIcon(spec, { scale, bgra: true }));
    // 16 px for normal screens, 32 px for scaled ones, both drawn natively.
    const icon = nativeImage.createFromBitmap(bitmap(1), { width: 16, height: 16, scaleFactor: 1 });
    icon.addRepresentation({ scaleFactor: 2, width: 32, height: 32, buffer: bitmap(2) });
    return icon;
  }

  let model = trayModel({ phase: 'idle', ratio: 1 });
  let shownIcon = JSON.stringify(model.icon);
  let shownTip = '';
  const tray = new Tray(image(model.icon));
  // Click: the small panel. Double click: the whole app.
  tray.on('click', () => onPanel(tray.getBounds()));
  tray.on('double-click', onOpen);
  // Built when opened, so it is always current and never rebuilt under the mouse.
  tray.on('right-click', () => tray.popUpContextMenu(Menu.buildFromTemplate([
    { label: model.status, enabled: false },
    { type: 'separator' },
    { label: '+15 min', enabled: model.canSnooze, click: () => onSnooze() },
    { label: 'Cancel timer', enabled: model.canCancel, click: () => onCancel() },
    { type: 'separator' },
    { label: 'Open Lights Out', click: () => onOpen() },
    { label: 'Quit', click: () => onQuit() }
  ])));

  function update(snap) {
    model = trayModel(snap);
    const wanted = JSON.stringify(model.icon);
    if (wanted !== shownIcon) {
      shownIcon = wanted;
      tray.setImage(image(model.icon));
    }
    if (model.tooltip !== shownTip) {
      shownTip = model.tooltip;
      tray.setToolTip(shownTip);
    }
  }

  return { update, destroy: () => tray.destroy() };
}

module.exports = { createTray };
