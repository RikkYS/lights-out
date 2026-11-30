'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { SOUNDS, CROSSFADE, makeLoop } = require('../src/shared/sounds.js');
const { SCENES } = require('../src/shared/settings-schema.js');
const { loadSound, AUDIO_DIR } = require('../src/main/audio-files.js');

const rms = (data, from = 0, to = data.length) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += data[i] * data[i];
  return Math.sqrt(sum / (to - from));
};

const clean = (data, level) => {
  let peak = 0;
  let step = 0;
  let mean = 0;
  for (let i = 0; i < data.length; i++) {
    assert.ok(Number.isFinite(data[i]));
    peak = Math.max(peak, Math.abs(data[i]));
    mean += data[i] / data.length;
    if (i) step = Math.max(step, Math.abs(data[i] - data[i - 1]));
  }
  assert.ok(peak <= 0.8, 'no clipping: ' + peak);
  assert.ok(Math.abs(mean) < 0.005, 'no offset: ' + mean);
  assert.ok(Math.abs(data[0] - data[data.length - 1]) <= step * 1.01, 'seamless restart');
  assert.ok(rms(data) > level * 0.5 && rms(data) < level * 1.5, 'loudness ' + rms(data));
};

test('every scene has a sound, and every recording is bundled and credited', () => {
  assert.deepEqual(Object.keys(SOUNDS), SCENES);
  const credits = fs.readFileSync(path.join(AUDIO_DIR, 'CREDITS.md'), 'utf8');
  for (const sound of Object.values(SOUNDS)) {
    if (!sound.file) continue;
    const bytes = fs.readFileSync(path.join(AUDIO_DIR, sound.file));
    assert.equal(bytes.toString('ascii', 0, 4), 'OggS', sound.file);
    assert.ok(credits.includes(sound.file) && credits.includes(sound.credit.split(',')[0]), 'credit for ' + sound.file);
  }
});

test('only known recordings can be loaded', async () => {
  assert.ok((await loadSound('cat')).length > 100000);
  for (const bad of ['aurora', '../main/main.js', 'toString', '__proto__', undefined, 5, {}]) {
    assert.equal(await loadSound(bad), null, String(bad));
  }
});

test('a recording becomes a clean loop of the wanted parts', () => {
  const rate = 8000;
  // A quiet tone with an offset, and a silent stretch that should be left out.
  const source = new Float32Array(rate * 20).map((_, i) => {
    const s = i / rate;
    return s > 6 && s < 12 ? 0 : 0.02 + 0.3 * Math.sin(2 * Math.PI * 220 * s);
  });
  const [loop] = makeLoop([source], rate, { parts: [[1, 5], [13, 19]], level: 0.05 });
  assert.ok(Math.abs(loop.length / rate - (4 + 6 - 2 * CROSSFADE)) < 0.01, 'length ' + loop.length / rate);
  clean(loop, 0.05);
  for (let s = 0; s + 1 < loop.length / rate; s++) assert.ok(rms(loop, s * rate, (s + 1) * rate) > 0.02, 'no gap at ' + s);
  assert.equal(makeLoop([source, source], rate, { parts: [[1, 5]], level: 0.05 }).length, 2);
  assert.throws(() => makeLoop([source], rate, { parts: [[30, 40]], level: 0.05 }), /too short/);
});

test('a sound can ask for a longer crossfade', () => {
  const rate = 8000;
  const source = new Float32Array(rate * 20).map((_, i) => 0.3 * Math.sin(2 * Math.PI * 110 * i / rate));
  const [loop] = makeLoop([source], rate, { parts: [[1, 19]], crossfade: 4, level: 0.05 });
  assert.ok(Math.abs(loop.length / rate - (18 - 4)) < 0.01, 'length ' + loop.length / rate);
  clean(loop, 0.05);
});

test('the cat purrs at 75 %, and the Aurora sound is made by the app', () => {
  assert.equal(SOUNDS.cat.speed, 0.75);
  for (const name of ['moon', 'aurora', 'rain']) assert.equal(SOUNDS[name].speed, undefined, name);
  const a = SOUNDS.aurora;
  assert.equal(a.file, undefined);
  assert.equal(a.synth, 'aurora');
  // The loop must fit inside what is made, with room for the crossfade.
  assert.ok(a.parts[0][0] >= 0 && a.parts[0][1] <= a.seconds && a.parts[0][1] - a.parts[0][0] > 2 * a.crossfade);
});
