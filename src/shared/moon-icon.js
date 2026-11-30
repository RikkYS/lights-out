// Draws the tray / app icon: a moon that darkens as time runs out.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.LO = root.LO || {}).moonIcon = factory();
})(globalThis, function () {
  'use strict';

  const LIT = [0xF3, 0xEB, 0xD3];
  const DARK = [0x4A, 0x50, 0x70];

  /**
   * With `bgra`, the layout Windows bitmaps want: blue first and colours
   * premultiplied by alpha.
   *
   * RGBA pixels of a size x size moon. `ratio` 1 = fully lit, 0 = dark.
   * The shadow disc slides in from the right, like the one in the Moon scene.
   */
  function moonPixels(size, ratio, { bgra = false } = {}) {
    const r = Math.min(1, Math.max(0, ratio));
    const data = new Uint8Array(size * size * 4);
    const c = size / 2;
    const radius = size * 0.46;
    const shadowX = c + radius * 2.1 * r;
    const samples = 3;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let inside = 0;
        let lit = 0;
        for (let sy = 0; sy < samples; sy++) {
          for (let sx = 0; sx < samples; sx++) {
            const px = x + (sx + 0.5) / samples;
            const py = y + (sy + 0.5) / samples;
            if (Math.hypot(px - c, py - c) > radius) continue;
            inside++;
            if (Math.hypot(px - shadowX, py - (c - radius * 0.1)) > radius * 1.05) lit++;
          }
        }
        if (!inside) continue;
        const share = lit / inside;
        const i = (y * size + x) * 4;
        const rgb = LIT.map((v, k) => Math.round(v * share + DARK[k] * (1 - share)));
        const alpha = inside / (samples * samples);
        const scale = bgra ? alpha : 1;
        data[i] = Math.round((bgra ? rgb[2] : rgb[0]) * scale);
        data[i + 1] = Math.round(rgb[1] * scale);
        data[i + 2] = Math.round((bgra ? rgb[0] : rgb[2]) * scale);
        data[i + 3] = Math.round(alpha * 255);
      }
    }
    return data;
  }

  return { moonPixels };
});
