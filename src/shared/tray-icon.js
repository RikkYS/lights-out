// The tray icon: the time left as a number inside a ring that empties; a small
// moon when no timer runs. Drawn pixel by pixel so it stays sharp at 16 px.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.LO = root.LO || {}).trayIcon = factory();
})(globalThis, function () {
  'use strict';

  // 4 x 7 pixel digits, one number per row, 4 bits wide.
  const GLYPHS = {
    0: [6, 9, 9, 9, 9, 9, 6],
    1: [2, 6, 2, 2, 2, 2, 7],
    2: [6, 9, 1, 2, 4, 8, 15],
    3: [14, 1, 1, 6, 1, 1, 14],
    4: [2, 6, 10, 10, 15, 2, 2],
    5: [15, 8, 14, 1, 1, 9, 6],
    6: [6, 8, 14, 9, 9, 9, 6],
    7: [15, 1, 2, 2, 4, 4, 4],
    8: [6, 9, 9, 6, 9, 9, 6],
    9: [6, 9, 9, 9, 7, 1, 6],
    h: [8, 8, 14, 9, 9, 9, 9],
    '.': [0, 0, 0, 0, 0, 0, 6] // "waiting"
  };

  const TONES = { calm: [0xF3, 0xEB, 0xD3], soon: [0xF2, 0xB3, 0x6B], last: [0xFF, 0x6B, 0x6B] };
  const TRACK = [0x6A, 0x70, 0x88];
  const FACE = [0x0B, 0x10, 0x26];
  const WHITE = [0xFF, 0xFF, 0xFF];

  /**
   * RGBA pixels for { text, share, tone }. text '' draws the idle moon.
   * `scale` 1 gives 16 x 16, 2 gives 32 x 32. With `bgra`, the layout Windows
   * bitmaps want: blue first and colours premultiplied by alpha.
   */
  function drawIcon({ text = '', share = 0, tone = 'calm' }, { scale = 1, bgra = false } = {}) {
    const size = 16 * scale;
    const data = new Uint8Array(size * size * 4);
    const color = TONES[tone] || TONES.calm;
    const centre = size / 2;
    const outer = size / 2;
    const inner = outer - 1.4 * scale;
    const samples = 4;

    const put = (x, y, rgb, alpha) => {
      const i = (y * size + x) * 4;
      const k = bgra ? alpha : 1;
      data[i] = Math.round((bgra ? rgb[2] : rgb[0]) * k);
      data[i + 1] = Math.round(rgb[1] * k);
      data[i + 2] = Math.round((bgra ? rgb[0] : rgb[2]) * k);
      data[i + 3] = Math.round(alpha * 255);
    };

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const sum = [0, 0, 0];
        let inside = 0;
        for (let sy = 0; sy < samples; sy++) {
          for (let sx = 0; sx < samples; sx++) {
            const dx = x + (sx + 0.5) / samples - centre;
            const dy = y + (sy + 0.5) / samples - centre;
            const r = Math.hypot(dx, dy);
            if (r > outer) continue;
            let rgb = FACE;
            if (r >= inner) {
              // Clockwise from the top.
              const turn = (Math.atan2(dx, -dy) / (Math.PI * 2) + 1) % 1;
              rgb = turn < share ? color : TRACK;
            } else if (text === '') {
              // Crescent moon.
              const moon = Math.hypot(dx, dy) < outer * 0.58;
              const bite = Math.hypot(dx - outer * 0.3, dy + outer * 0.2) < outer * 0.5;
              if (moon && !bite) rgb = TONES.calm;
            }
            inside++;
            for (let c = 0; c < 3; c++) sum[c] += rgb[c];
          }
        }
        if (inside) put(x, y, sum.map((v) => v / inside), inside / (samples * samples));
      }
    }

    // The number, on whole pixels.
    const chars = String(text).split('').filter((ch) => GLYPHS[ch]);
    const widths = chars.map(() => 4);
    const total = widths.reduce((a, b) => a + b, 0) + Math.max(0, chars.length - 1);
    let left = Math.floor((16 - total) / 2);
    for (const ch of chars) {
      GLYPHS[ch].forEach((bits, row) => {
        for (let col = 0; col < 4; col++) {
          if (!(bits & (8 >> col))) continue;
          for (let py = 0; py < scale; py++) {
            for (let px = 0; px < scale; px++) put((left + col) * scale + px, (5 + row) * scale + py, WHITE, 1);
          }
        }
      });
      left += 5;
    }
    return data;
  }

  return { drawIcon, GLYPHS };
});
