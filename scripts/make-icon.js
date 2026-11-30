'use strict';
// Draws the app logo ("night timer": the glowing timer ring with a crescent
// moon inside, on a night-blue tile) and writes:
//   assets/icon.png      256 px, the window icon and the source for the installer
//   assets/icon.ico      every Windows size drawn on its own, so small icons stay sharp
//   assets/icon-192.png  phone home screen
//   assets/icon-512.png  phone home screen (large)
// It draws with the browser engine (Playwright, a dev dependency) for the glow.
// Run with `npm run icon`.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ASSETS = path.join(__dirname, '..', 'assets');
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

// Runs in the page. Designed on a 512 grid; below 48 px the ring and moon get
// a little bolder so they still read in the taskbar.
const DRAW = String.raw`
window.drawLogo = function (S) {
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const u = S / 512;
  const small = S < 48;
  const tile = new Path2D();
  tile.roundRect(0, 0, S, S, 116 * u);
  g.clip(tile);
  const bg = g.createLinearGradient(0, 0, 0, S);
  bg.addColorStop(0, '#1C2552');
  bg.addColorStop(1, '#0B1026');
  g.fillStyle = bg;
  g.fillRect(0, 0, S, S);
  const cream = '#F3EBD3';
  const glow = (x, y, r, a) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(243,235,211,' + a + ')');
    gr.addColorStop(1, 'rgba(243,235,211,0)');
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const cx = 256 * u, cy = 256 * u;
  const ringR = (small ? 160 : 168) * u, ringW = (small ? 46 : 26) * u;
  glow(cx, cy, 220 * u, 0.12);
  g.lineCap = 'round';
  g.strokeStyle = small ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.13)';
  g.lineWidth = ringW;
  g.beginPath(); g.arc(cx, cy, ringR, 0, Math.PI * 2); g.stroke();
  g.save();
  g.shadowColor = 'rgba(243,235,211,0.85)';
  g.shadowBlur = (small ? 12 : 26) * u;
  g.strokeStyle = cream;
  g.beginPath(); g.arc(cx, cy, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * 0.72); g.stroke();
  g.restore();
  glow(cx - 6 * u, cy, 120 * u, 0.25);
  // Crescent: a disc with an offset disc cut out, on its own layer.
  const m = document.createElement('canvas');
  m.width = m.height = S;
  const k = m.getContext('2d');
  const R = (small ? 104 : 92) * u, cut = (small ? 88 : 80) * u;
  k.fillStyle = cream;
  k.beginPath(); k.arc(cx - 10 * u, cy + 4 * u, R, 0, Math.PI * 2); k.fill();
  k.globalCompositeOperation = 'destination-out';
  k.beginPath(); k.arc(cx - 10 * u + 44 * u, cy + 4 * u - 30 * u, cut, 0, Math.PI * 2); k.fill();
  g.drawImage(m, 0, 0);
  return c.toDataURL('image/png').split(',')[1];
};
`;

/** A .ico file holding PNG images (supported since Windows Vista). */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, png } of images) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2); // no palette
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4); // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += png.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);
}

async function main() {
  const browser = await chromium.launch({ channel: 'msedge' }).catch(() => chromium.launch());
  try {
    const page = await browser.newPage();
    await page.setContent('<body></body>');
    await page.addScriptTag({ content: DRAW });
    const draw = async (size) => Buffer.from(await page.evaluate((s) => window.drawLogo(s), size), 'base64');
    fs.mkdirSync(ASSETS, { recursive: true });
    const write = (name, data) => {
      fs.writeFileSync(path.join(ASSETS, name), data);
      console.log('Wrote assets/' + name + ' (' + data.length + ' bytes)');
    };
    write('icon.png', await draw(256));
    write('icon-192.png', await draw(192));
    write('icon-512.png', await draw(512));
    const images = [];
    for (const size of ICO_SIZES) images.push({ size, png: await draw(size) });
    write('icon.ico', ico(images));
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
