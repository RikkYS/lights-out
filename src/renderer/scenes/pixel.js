// The four scenes as pixel art: each is drawn on a 128 x 72 canvas, scaled up
// with sharp pixels. mount(host) returns update(ratio, endAt): ratio is the
// share of time left (1 at the start, 0 at the end); endAt is when the timer
// reaches zero (a Date.now() time), or null when no timer is counting down.
//
// Goodnight: in the last 12 seconds each scene plays its own ending and fades
// to black, just as the Goodnight screen appears. Moon: the stars go out and
// the moon sinks behind the hills. Cat: a yawn, it curls up and tucks its tail
// in. Aurora: the lights pull up into a ribbon and fade, the cabin goes dark.
// Rain: the last light goes out, the rain thins, one last drop slides down.
//
// Speed: pixels are written into a plain memory buffer and the canvas gets one
// putImageData per frame. Frames come 25 times a second while someone is using
// the window, 12 times a second otherwise.
(function () {
  'use strict';
  const LO = (window.LO = window.LO || {});
  LO.scenes = LO.scenes || {};

  const W = 128, H = 72;
  const PAD = 4; // clear pixels around the art in the canvas
  const FRAME_MS = 40; // 25 fps while the window is in use
  const IDLE_FRAME_MS = 83; // 12 fps when nobody is using it
  const IDLE_AFTER_MS = 30000;
  const STILL_T = 3.2; // the moment shown when motion is reduced
  const ENDING_MS = 12000; // the goodnight ending plays over the last 12 s
  const rnd = (n) => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); };
  const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]].map((r) => r.map((v) => (v + 0.5) / 16));
  const smooth = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
  const bez = (P, s) => { const u = 1 - s; return [0, 1].map((k) => u * u * u * P[0][k] + 3 * u * u * s * P[1][k] + 3 * u * s * s * P[2][k] + s * s * s * P[3][k]); };

  // '#rrggbb' -> an opaque pixel as ImageData stores it (little-endian ABGR).
  const colors = new Map();
  function rgba(hex) {
    let v = colors.get(hex);
    if (v === undefined) {
      const n = parseInt(hex.slice(1), 16);
      v = (0xff000000 | ((n & 0xff) << 16) | (n & 0xff00) | ((n >> 16) & 0xff)) >>> 0;
      colors.set(hex, v);
    }
    return v;
  }

  // Drawing helpers over a W x H pixel buffer. A pixel value of 0 means "empty"
  // (used by layers, so they can be stacked).
  function tools(buf) {
    let cx0 = 0, cy0 = 0, cx1 = W, cy1 = H; // clip box
    const put = (x, y, v) => { if (x >= cx0 && x < cx1 && y >= cy0 && y < cy1) buf[y * W + x] = v; };
    const px = (x, y, c) => put(Math.round(x), Math.round(y), rgba(c));
    const rect = (x, y, w, h, c) => {
      const v = rgba(c);
      x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
      const xa = Math.max(x, cx0), xb = Math.min(x + w, cx1);
      if (xa >= xb) return;
      for (let yy = Math.max(y, cy0), yb = Math.min(y + h, cy1); yy < yb; yy++) buf.fill(v, yy * W + xa, yy * W + xb);
    };
    const dith = (x, y, a) => a > BAYER[((Math.round(y) % 4) + 4) % 4][((Math.round(x) % 4) + 4) % 4];
    // Filled ellipse; c is a colour or a function (dx, dy) -> colour or null.
    const ell = (cx, cy, rx, ry, c) => {
      cx = Math.round(cx); cy = Math.round(cy);
      for (let y = -ry; y <= ry; y++) for (let x = -rx; x <= rx; x++) {
        if ((x * x) / ((rx + 0.5) ** 2) + (y * y) / ((ry + 0.5) ** 2) > 1) continue;
        const col = typeof c === 'function' ? c(x, y) : c;
        if (col) px(cx + x, cy + y, col);
      }
    };
    // Triangle from a tip down to a flat base.
    const tri = (tx, ty, bl, br, by, c) => {
      for (let y = ty; y <= by; y++) {
        const f = (y - ty) / ((by - ty) || 1);
        const xl = Math.round(tx + (bl - tx) * f), xr = Math.round(tx + (br - tx) * f);
        rect(xl, y, xr - xl + 1, 1, c);
      }
    };
    // Vertical gradient with ordered dithering between colour bands.
    const grad = (x0, y0, w, h, cols) => {
      for (let y = 0; y < h; y++) {
        const f = (y / ((h - 1) || 1)) * (cols.length - 1);
        const i = Math.min(cols.length - 2, Math.floor(f)), fr = f - i;
        for (let x = 0; x < w; x++) px(x0 + x, y0 + y, dith(x0 + x, y0 + y, fr) ? cols[i + 1] : cols[i]);
      }
    };
    // Copies a layer's non-empty pixels on top.
    const blit = (layerBuf) => {
      for (let i = 0; i < layerBuf.length; i++) if (layerBuf[i]) buf[i] = layerBuf[i];
    };
    // Mixes row `sy`, shifted right by dx, into row `y` at strength a (0..1).
    const blendRow = (sy, dx, y, a) => {
      const s0 = sy * W, d0 = y * W, b = 1 - a;
      for (let x = Math.max(0, dx); x < Math.min(W, W + dx); x++) {
        const s = buf[s0 + x - dx], d = buf[d0 + x];
        const r = ((s & 255) * a + (d & 255) * b) | 0;
        const g = (((s >> 8) & 255) * a + ((d >> 8) & 255) * b) | 0;
        const bl = (((s >> 16) & 255) * a + ((d >> 16) & 255) * b) | 0;
        buf[d0 + x] = (0xff000000 | (bl << 16) | (g << 8) | r) >>> 0;
      }
    };
    const clip = (x, y, w, h) => { cx0 = x; cy0 = y; cx1 = x + w; cy1 = y + h; };
    const unclip = () => { cx0 = 0; cy0 = 0; cx1 = W; cy1 = H; };
    // Darkens the whole frame towards black (f = 1 keeps it, 0 is black).
    const fade = (f) => {
      if (f >= 1) return;
      for (let i = 0; i < buf.length; i++) {
        const v = buf[i];
        buf[i] = (0xff000000 | ((((v >> 16) & 255) * f) << 16) | ((((v >> 8) & 255) * f) << 8) | ((v & 255) * f)) >>> 0;
      }
    };
    return { px, rect, dith, ell, tri, grad, blit, blendRow, clip, unclip, fade };
  }

  // The parts that never move are drawn once, into a buffer of their own.
  function layer(fn) {
    const buf = new Uint32Array(W * H);
    fn(tools(buf));
    return buf;
  }

  const makeStars = (n, seed, yMax) => Array.from({ length: n }, (_, i) => ({
    x: Math.floor(rnd(seed + i) * W), y: Math.floor(rnd(seed + i + 50) * yMax),
    big: rnd(seed + i + 9) > 0.85, p: rnd(seed + i + 3) * 6.28, s: 0.8 + rnd(seed + i + 7) * 1.8
  }));
  function drawStars(T, stars, t) {
    for (const s of stars) {
      const v = 0.5 + 0.5 * Math.sin(t * s.s + s.p);
      T.px(s.x, s.y, v > 0.7 ? '#ffffff' : v > 0.35 ? '#aeb6e4' : '#5d65a6');
      if (s.big && v > 0.55) for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) T.px(s.x + dx, s.y + dy, '#6f78be');
    }
  }

  // Each scene: (T, state, host) -> draw(t). state.ratio is the time left.

  // Moon: clouds drift across the moon; its glow fades as time runs out.
  function moon(T, state) {
    const sky = layer((L) => L.grad(0, 0, W, H, ['#0a0f2e', '#121a46', '#1d2560', '#2b3378']));
    const land = layer((L) => {
      for (let x = 0; x < W; x++) {
        const a = Math.round(53 + 3 * Math.sin(x * 0.06) + 2 * Math.sin(x * 0.17));
        L.rect(x, a, 1, H - a, '#161c48');
        const b = Math.round(61 + 2 * Math.sin(x * 0.09 + 2) + Math.sin(x * 0.23));
        L.rect(x, b, 1, H - b, '#0a0f28');
      }
      L.rect(18, 58, 8, 5, '#0a0f28'); L.tri(22, 53, 17, 27, 57, '#0a0f28');
      L.rect(23, 59, 1, 3, '#3a2a20');
      for (const [x, h] of [[96, 7], [101, 10], [106, 6]]) { L.tri(x, 62 - h, x - 3, x + 3, 62, '#070b20'); L.rect(x, 62, 1, 2, '#070b20'); }
    });
    const stars = makeStars(34, 1, 46);
    const clouds = [
      { y: 14, s: 0.8, sp: 1.6, o: 10, c: ['#1f2760', '#2a3270', '#353d82'] },
      { y: 26, s: 1, sp: 2.4, o: 90, c: ['#262e6a', '#343c80', '#454e96'] },
      { y: 20, s: 1.2, sp: 3.4, o: 160, c: ['#2d3574', '#3f478c', '#5760a6'] },
      { y: 38, s: 1.5, sp: 4.6, o: 40, c: ['#353d7e', '#4a5296', '#6670b4'] }
    ];
    const puffs = [[0, 0, 9, 3], [-7, 1, 6, 2], [-4, -2, 5, 3], [3, -3, 6, 4], [9, 0, 6, 3]];
    const MX = 94, R = 8;
    let MY = 18;
    return (t) => {
      T.blit(sky);
      const e = state.end || 0;
      MY = 18 + Math.round(46 * smooth(0.15, 0.7, e));
      drawStars(T, e ? stars.filter((s, i) => e < 0.1 + (i / stars.length) * 0.5) : stars, t);
      const glow = (1 - smooth(0.1, 0.5, e)) * (0.5 + 0.12 * Math.sin(t * 1.1)) * (0.35 + 0.65 * state.ratio);
      for (let y = -R - 7; y <= R + 7; y++) for (let x = -R - 7; x <= R + 7; x++) {
        const d = Math.hypot(x, y);
        if (d > R && d < R + 7 && T.dith(MX + x, MY + y, (1 - (d - R) / 7) * glow)) T.px(MX + x, MY + y, d < R + 3 ? '#4a529e' : '#363e88');
      }
      T.ell(MX, MY, R, R, (x, y) => (x + y > 5 ? '#d9cfad' : x + y < -8 ? '#fffaee' : '#f3ebd3'));
      for (const [x, y] of [[-3, -2], [-2, -2], [-3, -1], [2, 3], [3, 3], [3, 2], [-4, 3], [1, -4]]) T.px(MX + x, MY + y, '#d2c7a2');
      for (const c of clouds) {
        const x = ((c.o + t * c.sp) % (W + 80)) - 40;
        const draw = (dy, col) => puffs.forEach(([px, py, rx, ry]) => T.ell(x + px * c.s, c.y + py * c.s + dy, Math.round(rx * c.s), Math.round(ry * c.s), col));
        draw(1, c.c[0]); draw(-1, c.c[2]); draw(0, c.c[1]);
      }
      T.blit(land);
      // The cottage light clicks off late in the ending.
      T.rect(20, 59, 2, 2, e < 0.8 ? '#ffd58a' : '#1c2140');
      T.fade(1 - 0.35 * smooth(0.45, 0.85, e) - 0.65 * smooth(0.86, 1, e));
    };
  }

  // Cat: naps on a cushion; the warm lamp glow fades as time runs out.
  function cat(T, state) {
    const back = layer((L) => {
      L.grad(0, 0, W, 58, ['#17122f', '#1f1840', '#271f4c']);
      L.grad(0, 58, W, 14, ['#1c1636', '#130f26']);
      for (let x = 4; x < W; x += 16) L.rect(x, 58, 1, 14, '#120e24');
      L.rect(8, 7, 30, 24, '#3a3466');
      L.grad(10, 9, 26, 20, ['#10143a', '#1c2258', '#283070']);
      L.ell(31, 13, 3, 3, (x, y) => ((x - 1) ** 2 + (y + 1) ** 2 > 7 ? '#f3ebd3' : null));
      for (const [x, y] of [[13, 12], [17, 24], [28, 23], [14, 20], [34, 26], [18, 11]]) L.px(x, y, '#e6ecff');
      L.rect(22, 9, 2, 20, '#3a3466'); L.rect(10, 18, 26, 2, '#3a3466');
      L.rect(6, 31, 34, 2, '#4a4280');
      L.rect(102, 12, 16, 12, '#3d2f5a'); L.rect(104, 14, 12, 8, '#22334f');
      L.tri(110, 15, 105, 115, 21, '#4f6b7a'); L.px(113, 15, '#f3ebd3');
    });
    const cushion = layer((L) => {
      L.ell(70, 62, 36, 5, '#2b2149');
      L.ell(70, 60, 33, 4, (x, y) => (y < -2 ? '#5a4884' : '#47386e'));
    });
    const Z1 = ['1111', '0010', '0100', '1111'];
    const Z2 = ['11111', '00010', '00100', '01000', '11111'];
    return (t) => {
      T.blit(back);
      const e = state.end || 0;
      const g = (1 - smooth(0.6, 0.9, e)) * (0.34 + 0.05 * Math.sin(t * 0.9)) * (0.3 + 0.7 * state.ratio);
      for (let y = 18; y < H; y++) for (let x = 18; x < 122; x++) {
        const d = Math.hypot((x - 70) / 1.5, y - 52);
        if (d >= 34) continue;
        const a = (1 - d / 34) * g * 1.8;
        if (T.dith(x, y, a)) T.px(x, y, a > 0.45 ? '#46304f' : '#33254a');
      }
      T.blit(cushion);

      const b = (1 - Math.cos((t * Math.PI * 2) / 4.4)) / 2;
      const lift = b > 0.5 ? 1 : 0;
      const curl = smooth(0.3, 0.55, e);
      const ry = 8 + lift, cx = 74 - Math.round(curl * 2), cy = 58 - ry;
      // Tail, behind the body, sways slowly.
      const sw = Math.sin((t * Math.PI * 2) / 9);
      // The tail moves in two steps, so it never jumps between behind and in
      // front of the body: first it drops down behind the cat and lies on the
      // cushion; then it sweeps forward along the bottom of the body and curls
      // round the paws.
      const lower = smooth(0.32, 0.45, e), sweep = smooth(0.45, 0.64, e);
      const mix = (A, B, k) => A.map((p, i) => [p[0] + (B[i][0] - p[0]) * k, p[1] + (B[i][1] - p[1]) * k]);
      const UP = [[90, 56], [101, 59], [106 + sw, 50], [100 + 2 * sw, 44]];
      const BACK = [[88, 57], [96, 58], [102, 58], [108, 57]];
      // While sweeping, the tail is a fixed-length chain lying on the cushion,
      // seen from slightly above (depth is squashed to 35%): it swings from
      // pointing right, round towards you, to lying along the front.
      const chain = (deg, curl) => {
        const pts = [];
        let x = 86, z = 0, a = (deg * Math.PI) / 180;
        for (let i = 0; i <= 16; i++) {
          pts.push([x, 57 + z * 0.35]);
          x += Math.cos(a) * 1.4; z += Math.sin(a) * 1.4; a += (curl * Math.PI) / 180;
        }
        return pts;
      };
      const drawTail = () => {
        if (sweep === 0) {
          const P = mix(UP, BACK, lower);
          for (let s = 0; s <= 1.0001; s += 0.02) { const [x, y] = bez(P, s); T.ell(x, y, 1, 1, s > 0.82 ? '#f6d2b0' : '#e8a46a'); }
        } else {
          const pts = chain(-5 + 145 * sweep, 1 + 1.5 * sweep);
          pts.forEach(([x, y], i) => T.ell(x, y, 1, 1, i > 13 ? '#f6d2b0' : '#e8a46a'));
        }
      };
      if (sweep === 0) drawTail();
      T.ell(cx, cy, 20 - Math.round(curl * 3), ry, (x, y) => {
        if (y >= ry - 1) return '#c07a45';
        if ([-8, -2, 4, 10].includes(x + Math.floor((y + ry) / 2)) && y < -ry + 5) return '#c4783f';
        if (y <= -ry + 1 && Math.abs(x) < 15) return '#f4bd8a';
        if (x < -12 && y > 0) return '#f2c4a0';
        return '#e8a46a';
      });
      // Head and ears; the right ear twitches now and then.
      const hx = 52, hy = 51 - lift;
      const tw = t % 8 > 6.2 && t % 8 < 6.55 ? 1 : 0;
      T.tri(46, hy - 11, 43, 50, hy - 4, '#e8a46a'); T.tri(46, hy - 8, 45, 48, hy - 5, '#f2a8a0');
      T.tri(58 + tw, hy - 11 + tw, 54, 61, hy - 4, '#e8a46a'); T.tri(58 + tw, hy - 8 + tw, 56, 59, hy - 5, '#f2a8a0');
      T.ell(hx + 1, hy, 9, 7, (x) => (x > 0 ? '#b8703e' : null));
      T.ell(hx, hy, 9, 7, (x, y) => (y <= -6 ? '#f4bd8a' : y >= 4 && Math.abs(x) < 4 ? '#f6d2b0' : '#e8a46a'));
      for (const x of [50, 52, 54]) T.px(x, hy - 6, '#c4783f');
      T.px(52, hy - 5, '#c4783f');
      for (const [x, y] of [[47, 0], [48, 1], [49, 0], [55, 0], [56, 1], [57, 0]]) T.px(x, hy + y, '#5a3a26');
      T.px(52, hy + 2, '#d9786a'); T.px(51, hy + 3, '#9a5a3a'); T.px(53, hy + 3, '#9a5a3a');
      const yawn = e > 0.06 && e < 0.3 ? Math.sin(((e - 0.06) / 0.24) * Math.PI) : 0;
      if (yawn > 0.25) T.ell(52, hy + 4, yawn > 0.65 ? 2 : 1, yawn > 0.65 ? 2 : 1, (x, y) => (y > 0 && x === 0 ? '#e06a7a' : '#4a2424'));
      T.px(46, hy + 2, '#f09a8a'); T.px(58, hy + 2, '#f09a8a');
      for (const [x, y] of [[42, 2], [41, 2], [40, 2], [42, 4], [41, 5]]) T.px(x, hy + y, '#f7e0cb');
      T.ell(60, 58, 4, 1, '#f4bd8a'); T.px(59, 58, '#d9a070'); T.px(61, 58, '#d9a070');
      if (sweep > 0) drawTail();
      // z z Z float up and fade.
      for (let i = 0; i < 3; i++) {
        const p = ((((t - i * 1.5) % 4.5) + 4.5) % 4.5) / 4.5;
        const a = p < 0.2 ? p / 0.2 : 1 - (p - 0.2) / 0.8;
        if (a < 0.12 || e > 0.45) continue;
        const glyph = p < 0.45 ? Z1 : Z2;
        const zx = Math.round(60 + p * 14 + Math.sin(p * 7) * 1.5), zy = Math.round(38 - p * 26);
        const zc = a > 0.66 ? '#d6dcf5' : a > 0.36 ? '#9196c4' : '#585489';
        glyph.forEach((row, yy) => [...row].forEach((v, xx) => { if (v === '1') T.px(zx + xx, zy + yy, zc); }));
      }
      T.fade(1 - 0.35 * smooth(0.45, 0.85, e) - 0.65 * smooth(0.86, 1, e));
    };
  }

  // Aurora: northern lights over a frozen lake; they fade as time runs out.
  function aurora(T, state) {
    const HZ = 46;
    const sky = layer((L) => L.grad(0, 0, W, HZ, ['#030818', '#06102c', '#0b1a3a', '#12264f']));
    const pts = [[0, 40], [12, 33], [20, 36], [36, 22], [48, 34], [60, 27], [72, 38], [86, 29], [98, 36], [112, 27], [128, 35]];
    const hAt = (x) => {
      for (let i = 0; i < pts.length - 1; i++) {
        const [a, b] = [pts[i], pts[i + 1]];
        if (x >= a[0] && x <= b[0]) return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
      }
      return 40;
    };
    const mts = layer((L) => {
      for (let x = 0; x < W; x++) {
        const h = Math.round(hAt(x)), down = hAt(x + 1) > hAt(x);
        for (let y = h; y < HZ; y++) {
          let c = down ? '#101d42' : '#14234c';
          if (h < 32 && y < h + (32 - h) * 0.45 + 1) c = down ? '#aebfdc' : '#dde7f8';
          else if (y > HZ - 4) c = '#0e1a3a';
          L.px(x, y, c);
        }
      }
    });
    const lake = layer((L) => L.grad(0, HZ, W, H - HZ, ['#0c1a36', '#081429', '#050b1a']));
    const front = layer((L) => {
      for (let x = 0; x < W; x++) { L.px(x, HZ, x % 3 ? '#c9d6ef' : '#9fb0d0'); if (x % 2) L.px(x, HZ + 1, '#6f82a8'); }
      const pine = (x, h) => {
        const base = HZ + 1;
        for (let k = 0; k < 3; k++) {
          const top = Math.round(base - h + (k * h) / 3.4), half = 2 + k * 1.5;
          L.tri(x, top, x - half, x + half, Math.round(top + h / 2.4), '#0a1426');
          L.px(x, top, '#e6eefb'); L.px(x - 1, top + 1, '#e6eefb');
        }
        L.rect(x, base - 1, 1, 2, '#2a1c18');
      };
      for (const [x, h] of [[5, 16], [12, 20], [19, 13], [110, 15], [117, 19], [124, 13]]) pine(x, h);
      L.rect(96, 33, 2, 4, '#3e2a26');
      L.tri(93, 34, 86, 100, 39, '#e6eefb'); L.rect(87, 39, 13, 1, '#aebfdc');
      L.rect(88, 40, 11, 6, '#5a3b33'); L.rect(88, 42, 11, 1, '#4a2f29'); L.rect(88, 44, 11, 1, '#4a2f29');
      L.rect(95, 42, 2, 4, '#2f1f1c');
    });
    const stars = makeStars(30, 7, 30);
    return (t) => {
      const e = state.end || 0, k = smooth(0.08, 0.6, e);
      const fade = (0.35 + 0.65 * state.ratio) * (1 - k);
      T.blit(sky);
      drawStars(T, stars, t);
      for (let x = 0; x < W; x++) {
        const yc = 19 - 8 * k + 4 * Math.sin(x * 0.05 + t * 0.35) + 2 * Math.sin(x * 0.13 - t * 0.6);
        const h = (11 + 4 * Math.sin(x * 0.08 + t * 0.5)) * (1 - 0.75 * k);
        const I = (0.75 + 0.25 * Math.sin(x * 0.09 - t * 0.8)) * fade;
        for (let y = Math.floor(yc - h); y <= yc + 1; y++) {
          const f = (y - (yc - h)) / h, a = Math.min(1, f * 1.8) * I;
          if (a > 0 && T.dith(x, y, a)) T.px(x, y, f > 0.85 ? '#c4ffe6' : f > 0.5 ? '#46f2a6' : '#25a596');
        }
        const y2 = 30 + 3 * Math.sin(x * 0.07 - t * 0.45), I2 = (0.6 + 0.3 * Math.sin(x * 0.12 + t * 0.7)) * fade;
        for (let y = Math.floor(y2 - 5); y <= y2; y++) {
          const f = (y - (y2 - 5)) / 5;
          if (T.dith(x, y, Math.min(1, f * 1.6) * I2)) T.px(x, y, f > 0.7 ? '#c2adff' : '#8b6cff');
        }
      }
      T.blit(mts);
      T.blit(lake);
      // Mirror the sky into the lake, softly, with a small wobble.
      for (let y = HZ + 2; y < H; y++) {
        const sy = Math.round(HZ - (y - HZ) * 1.5);
        if (sy < 0) break;
        T.blendRow(sy, Math.round(Math.sin(y * 1.1 + t * 1.8)), y, 0.38);
      }
      for (let i = 0; i < 6; i++) {
        const len = 4 + Math.round(rnd(i + 70) * 8);
        const x = ((rnd(i + 80) * W + t * (2 + i * 0.5)) % (W + 20)) - 10;
        T.rect(x, HZ + 4 + i * 4, len, 1, '#3d5f94');
      }
      const flick = 0.85 + 0.15 * Math.sin(t * 7) * Math.sin(t * 3.1);
      for (let y = -7; y <= 7; y++) for (let x = -9; x <= 9; x++) {
        const d = Math.hypot(x / 1.3, y);
        if (e < 0.7 && d < 7 && T.dith(91 + x, 42 + y, (1 - d / 7) * 0.9 * flick)) T.px(91 + x, 42 + y, d < 3.5 ? '#4a3f5e' : '#2c3458');
      }
      T.blit(front);
      T.rect(90, 41, 2, 2, e >= 0.7 ? '#2f1f1c' : flick > 0.9 ? '#ffe08a' : '#ffc05a');
      for (let i = 0; i < 4; i++) {
        const p = (t * 0.25 + i / 4) % 1;
        const x = 97 + Math.sin(p * 6 + i) * 2, y = 32 - p * 14;
        if (T.dith(x, y, 1 - p)) T.px(x, y, '#8a96b8');
      }
      T.fade(1 - 0.35 * smooth(0.45, 0.85, e) - 0.65 * smooth(0.88, 1, e));
    };
  }

  // Rain: a rainy window over a town whose lights go out one by one as time
  // runs out. The host's data-lit / data-lights say how many are on.
  function rain(T, state, host) {
    const G = { x: 24, y: 6, w: 80, h: 52 };
    const B = [[26, 32, 11, 26], [39, 22, 10, 36], [51, 34, 13, 24], [66, 17, 9, 41], [77, 28, 11, 30], [90, 36, 12, 22]];
    const back = layer((L) => {
      L.grad(0, 0, W, H, ['#0d1729', '#111e34', '#0b1424']);
      L.grad(G.x, G.y, G.w, G.h, ['#132444', '#1b3255', '#284268']);
      B.forEach(([x, y, w, h], i) => { L.rect(x, y, w, h, i % 2 ? '#0b152c' : '#0e1a34'); L.rect(x, y, w, 1, '#1a2a4a'); });
      L.rect(70, 13, 1, 4, '#0b152c');
    });
    const lights = [];
    B.forEach(([x, y, w, h]) => {
      for (let yy = y + 3; yy < y + h - 3; yy += 5) for (let xx = x + 2; xx < x + w - 2; xx += 4) {
        const k = lights.length + yy * 3 + xx;
        if (rnd(k + 200) > 0.3) lights.push({ x: xx, y: yy, at: rnd(k + 90) * 0.97, warm: rnd(k + 5) > 0.5 });
      }
    });
    host.dataset.lights = String(lights.length);
    // One window stays lit to the very end; the ending turns it off.
    const lastLight = lights[Math.floor(lights.length * 0.55)];
    const isLit = (l, ratio, e) => (l === lastLight ? e < 0.42 : l.at < ratio);
    state.onRatio = (ratio) => { host.dataset.lit = String(lights.filter((l) => isLit(l, ratio, 0)).length); };
    const drops = Array.from({ length: 70 }, (_, i) => ({ x: rnd(i + 300) * 96, y0: rnd(i + 400) * 60, near: i >= 45 }));
    const glassDrops = Array.from({ length: 12 }, (_, i) => [G.x + 3 + Math.round(rnd(i + 600) * 74), G.y + 3 + Math.round(rnd(i + 650) * 40)]);
    const sliders = [[34, 10, 0], [58, 14, 2.7], [84, 8, 5.1]];
    const front = layer((L) => {
      const f = '#4a3856';
      L.rect(G.x - 3, G.y - 3, G.w + 6, 3, f); L.rect(G.x - 3, G.y + G.h, G.w + 6, 3, f);
      L.rect(G.x - 3, G.y, 3, G.h, f); L.rect(G.x + G.w, G.y, 3, G.h, f);
      L.rect(G.x - 3, G.y - 3, G.w + 6, 1, '#5f4a6e');
      L.rect(63, G.y, 2, G.h, '#3a2c46'); L.rect(G.x, 31, G.w, 2, '#3a2c46');
      L.rect(16, 61, 96, 4, '#55415f'); L.rect(16, 61, 96, 1, '#6e5a7c'); L.rect(16, 65, 96, 1, '#3a2c46');
      L.rect(29, 55, 8, 6, '#c77b5b'); L.rect(28, 54, 10, 2, '#d98d6c'); L.rect(29, 60, 8, 1, '#a8644a');
      L.ell(30, 50, 3, 2, '#5fae8a'); L.ell(36, 49, 3, 2, '#4f9a78'); L.ell(33, 46, 2, 3, '#6cc39a'); L.px(33, 52, '#3f7f60');
      L.rect(70, 58, 14, 3, '#7a5ab0'); L.rect(72, 55, 11, 3, '#4f8fb0'); L.rect(70, 58, 14, 1, '#9277c4'); L.rect(72, 55, 11, 1, '#6aa7c6');
      L.rect(90, 56, 7, 5, '#e9e2f2'); L.rect(90, 56, 7, 1, '#ffffff'); L.rect(91, 57, 5, 1, '#8a5a3c');
      L.px(97, 57, '#e9e2f2'); L.px(98, 58, '#e9e2f2'); L.px(97, 59, '#e9e2f2');
    });
    return (t) => {
      T.blit(back);
      const e = state.end || 0;
      for (const l of lights) T.rect(l.x, l.y, 2, 2, isLit(l, state.ratio, e) ? (l.warm ? '#ffd58a' : '#ffc070') : '#1a2440');
      T.px(70, 12, t % 2 < 0.3 ? '#ff6b6b' : '#5a2a3a');
      T.clip(G.x, G.y, G.w, G.h);
      for (const [di, d] of drops.entries()) {
        if (di >= drops.length * (1 - smooth(0.25, 0.7, e))) continue;
        const len = d.near ? 4 : 2;
        const y = G.y + ((d.y0 + t * (d.near ? 95 : 65)) % (G.h + len)) - len;
        const x = G.x + ((((d.x - (y - G.y) * 0.25) % 96) + 96) % 96) - 8;
        for (let k = 0; k < len; k++) T.px(x + k * 0.25, y + k, d.near ? (k === len - 1 ? '#cfe0ff' : '#8fb0e0') : '#56739f');
      }
      for (let y = G.y + G.h - 12; y < G.y + G.h; y++) for (let x = G.x; x < G.x + G.w; x++) {
        if (T.dith(x, y, ((y - (G.y + G.h - 12)) / 12) * 0.4)) T.px(x, y, '#3a5480');
      }
      for (const [x, y] of glassDrops) { T.px(x, y, '#a9c4ee'); T.px(x, y + 1, '#7f9bcc'); }
      for (const [x, y0, off] of sliders) {
        const p = ((t + off) % 8) / 8;
        const y = y0 + (p < 0.3 ? 0 : ((p - 0.3) / 0.7) ** 2 * 34);
        for (let ty = y0; ty < y - 2; ty += 2) T.px(x, ty, '#4d6a9a');
        T.rect(x, y, 2, 2, '#b9d3ff'); T.px(x, y, '#ffffff');
      }
      if (e > 0.5 && e < 0.86) {
        const p = (e - 0.5) / 0.36, y = 12 + p * p * 42;
        for (let ty = 12; ty < y - 2; ty += 2) T.px(46, ty, '#4d6a9a');
        T.rect(46, y, 2, 2, '#b9d3ff'); T.px(46, y, '#ffffff');
      }
      T.unclip();
      T.blit(front);
      for (let i = 0; i < 2; i++) {
        const p = (t * 0.4 + i * 0.5) % 1;
        for (let k = 0; k < 5; k++) {
          const x = 92 + i * 2 + Math.round(Math.sin(k * 0.9 + t * 2 + i)), y = 54 - k - p * 6;
          if (T.dith(x, y, (1 - p) * (1 - k / 6) * 0.8 * (1 - smooth(0.55, 0.8, e)))) T.px(x, y, '#bdb6d0');
        }
      }
      T.fade(1 - 0.35 * smooth(0.45, 0.85, e) - 0.65 * smooth(0.88, 1, e));
    };
  }


  // One shared loop draws whichever mounted scenes are visible. With reduced
  // motion the loop stays off and each scene shows one still frame.
  // 'auto' follows Windows ("Animation effects"); 'on' and 'off' override it.
  const system = window.matchMedia('(prefers-reduced-motion: reduce)');
  let motionPref = 'auto';
  const reduced = { get matches() { return motionPref === 'off' || (motionPref === 'auto' && system.matches); } };
  const motionListeners = [];
  const mounted = [];
  let running = false;
  let last = -Infinity;
  let lastInput = performance.now();
  for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel']) {
    window.addEventListener(type, () => { lastInput = performance.now(); }, { passive: true, capture: true });
  }
  const frameMs = (now) => (document.hasFocus() && now - lastInput < IDLE_AFTER_MS ? FRAME_MS : IDLE_FRAME_MS);
  const visible = (m) => !m.host.hidden && m.host.isConnected;
  function frame(now) {
    if (reduced.matches || !mounted.some(visible)) { running = false; return; }
    if (now - last >= frameMs(now)) {
      last = now;
      for (const m of mounted) if (visible(m)) m.draw(now / 1000);
    }
    requestAnimationFrame(frame);
  }
  function wake() {
    if (running || reduced.matches) return;
    running = true;
    requestAnimationFrame(frame);
  }
  function applyMotion() {
    document.documentElement.classList.toggle('still', reduced.matches);
    for (const m of mounted) m.draw(reduced.matches ? STILL_T : performance.now() / 1000);
    wake();
    for (const f of motionListeners) f(reduced.matches);
  }
  system.addEventListener('change', applyMotion);
  document.documentElement.classList.toggle('still', reduced.matches);
  LO.motion = {
    still: () => reduced.matches,
    set(pref) {
      const next = pref === 'on' || pref === 'off' ? pref : 'auto';
      if (next === motionPref) return;
      motionPref = next;
      applyMotion();
    },
    onChange: (f) => motionListeners.push(f)
  };

  // A still picture of a scene for the scene cards: one frame painted off
  // screen, never part of the animation loop. Returns a data: URL of the
  // middle `width` art pixels (the cards are narrower than the scene).
  const makers = { moon, cat, aurora, rain };
  LO.sceneThumbnail = (name, width = 112) => {
    const buf = new Uint32Array(W * H);
    const state = { ratio: 1, onRatio: null, endAt: null, end: 0 };
    makers[name](tools(buf), state, document.createElement('div'))(STILL_T);
    const full = document.createElement('canvas');
    full.width = W; full.height = H;
    const fctx = full.getContext('2d');
    const image = fctx.createImageData(W, H);
    new Uint32Array(image.data.buffer).set(buf);
    fctx.putImageData(image, 0, 0);
    const out = document.createElement('canvas');
    out.width = width; out.height = H;
    out.getContext('2d').drawImage(full, Math.round((W - width) / 2), 0, width, H, 0, 0, width, H);
    return out.toDataURL();
  };

  for (const [name, make] of Object.entries(makers)) {
    LO.scenes[name] = {
      mount(host) {
        host.textContent = '';
        const canvas = document.createElement('canvas');
        // The art is drawn into buf, then copied into the middle of a canvas
        // with PAD clear pixels all round (see .scene canvas in styles.css).
        const CW = W + 2 * PAD, CH = H + 2 * PAD;
        canvas.width = CW; canvas.height = CH;
        host.appendChild(canvas);
        const ctx = canvas.getContext('2d');
        const image = ctx.createImageData(CW, CH);
        const out = new Uint32Array(image.data.buffer);
        const buf = new Uint32Array(W * H);
        const state = { ratio: 1, onRatio: null, endAt: null, end: 0 };
        // How far the goodnight ending has got, 0 to 1.
        const ending = () => (state.endAt === null ? 0 : Math.min(1, Math.max(0, 1 - (state.endAt - Date.now()) / ENDING_MS)));
        const paint = make(tools(buf), state, host);
        const m = {
          host,
          draw: (t) => {
            state.end = ending();
            paint(t);
            for (let y = 0; y < H; y++) out.set(buf.subarray(y * W, y * W + W), (y + PAD) * CW + PAD);
            ctx.putImageData(image, 0, 0);
          }
        };
        mounted.push(m);
        if (state.onRatio) state.onRatio(1);
        m.draw(reduced.matches ? STILL_T : performance.now() / 1000);
        wake();
        return (ratio, endAt = null) => {
          const changed = ratio !== state.ratio;
          state.ratio = ratio;
          state.endAt = Number.isFinite(endAt) ? endAt : null;
          host.dataset.ratio = ratio.toFixed(2);
          host.dataset.ending = ending().toFixed(2);
          if (changed && state.onRatio) state.onRatio(ratio);
          if (reduced.matches) {
            // Still pictures: redraw when the time left or the ending moved on.
            if (changed || Math.abs(ending() - state.end) >= 0.05) m.draw(STILL_T);
          } else wake();
        };
      }
    };
  }
})();
