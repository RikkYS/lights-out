'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, openApp } = require('./harness.js');

let browser;
test.before(async () => { browser = await launch(); });
test.after(async () => { await browser.close(); });

const text = (page, selector) => page.locator(selector).textContent();
const visible = (page, selector) => page.locator(selector).isVisible();
const calls = (page) => page.evaluate(() => window.__fake.calls);
const run = (page, ms) => page.clock.runFor(ms);
const min = (n) => n * 60000;
// Skip ahead without running every tick, then let the next ticks happen.
const jump = async (page, ms) => { await page.clock.fastForward(ms - 1000); await run(page, 1000); };

async function withApp(options, body) {
  const app = await openApp(browser, options);
  try {
    await body(app.page);
    assert.deepEqual(app.errors, [], 'no page errors');
  } finally {
    await app.context.close();
  }
}

test('scene switching changes scene, theme and saves it', () => withApp({}, async (page) => {
  const backgrounds = new Set();
  for (const [name, label] of [['cat', 'Cat'], ['aurora', 'Aurora'], ['rain', 'Rain'], ['moon', 'Moon']]) {
    await page.getByRole('button', { name: label, exact: true }).click();
    assert.equal(await page.getAttribute('#app', 'data-scene'), name);
    assert.equal(await visible(page, '[data-scene-host="' + name + '"]'), true);
    assert.equal(await page.locator('[data-scene-host]:visible').count(), 1);
    assert.equal(await page.getAttribute('[data-pick-scene="' + name + '"]', 'aria-pressed'), 'true');
    await page.waitForTimeout(700); // the colour fades over 0.6 s
    backgrounds.add(await page.evaluate(() => getComputedStyle(document.getElementById('app')).getPropertyValue('--bg').trim()));
  }
  assert.equal(backgrounds.size, 4);
  assert.ok((await calls(page)).saved.some((p) => p.scene === 'rain'));
}));

test('the three timer modes show their own controls', () => withApp({}, async (page) => {
  assert.equal(await visible(page, '#modeTime'), true);
  assert.equal(await text(page, '#clockText'), '30:00');
  assert.equal(await text(page, '#idleSummary'), 'Shuts down at 22:30');

  await page.getByRole('button', { name: '60 min' }).click();
  assert.equal(await text(page, '#clockText'), '1:00:00');

  await page.getByRole('button', { name: 'At a time' }).click();
  assert.equal(await visible(page, '#modeAt'), true);
  assert.equal(await visible(page, '#modeTime'), false);

  await page.getByRole('button', { name: 'When done' }).click();
  assert.equal(await visible(page, '#modeDone'), true);
  await page.locator('#jobCards button').first().waitFor();
  assert.equal(await page.locator('#jobCards button').count(), 2);
  assert.equal(await text(page, '#ringLabel'), 'quiet after HandBrake');
  assert.equal(await text(page, '#idleSummary'), '2 quiet minutes, then shut down');
}));

test('custom stepper: 15-minute steps between 15 min and 12 h', () => withApp({}, async (page) => {
  await page.getByRole('button', { name: 'Custom' }).click();
  assert.equal(await text(page, '#customLabel'), '1h 30m');
  const minus = page.getByRole('button', { name: '15 minutes less' });
  const plus = page.getByRole('button', { name: '15 minutes more' });
  for (let i = 0; i < 5; i++) await minus.click();
  assert.equal(await text(page, '#customLabel'), '15m');
  assert.equal(await minus.isDisabled(), true);
  for (let i = 0; i < 47; i++) await plus.click();
  assert.equal(await text(page, '#customLabel'), '12h 00m');
  assert.equal(await plus.isDisabled(), true);
  assert.equal(await text(page, '#clockText'), '12:00:00');
  assert.equal(await text(page, '#idleSummary'), 'Shuts down at 10:00');
  // Picking a preset brings the "Custom" button back.
  await page.getByRole('button', { name: '15 min', exact: true }).click();
  assert.equal(await visible(page, '#customBtn'), true);
  assert.equal(await visible(page, '#customBox'), false);
}));

test('at a time: counts across midnight', () => withApp({
  time: new Date(2026, 10, 28, 23, 30, 0),
  config: { settings: { mode: 'at', atH: 23, atM: 50 } }
}, async (page) => {
  assert.equal(await text(page, '#clockText'), '20:00');
  await page.getByRole('button', { name: 'One hour later' }).click();
  assert.equal(await text(page, '#atH'), '00');
  assert.equal(await text(page, '#clockText'), '1:20:00', '00:50 is tomorrow');
  assert.equal(await text(page, '#idleSummary'), 'Shuts down at 00:50');
  await page.getByRole('button', { name: 'Five minutes later' }).click();
  await page.getByRole('button', { name: 'Five minutes later' }).click();
  assert.equal(await text(page, '#atM'), '00');
  await page.click('#startBtn');
  assert.deepEqual((await calls(page)).start[0], { mode: 'at', ending: 'shutdown', atH: 0, atM: 0 });
  assert.equal(await text(page, '#runSummary'), 'Shuts down at 00:00');
  assert.equal(await text(page, '#clockText'), '30:00');
}));

test('start goes immersive; countdown ticks; +15 and cancel work', () => withApp({}, async (page) => {
  await page.click('#startBtn');
  assert.equal(await page.locator('#app.immersive').count(), 1);
  assert.equal(await visible(page, '#running'), true);
  await run(page, 1000);
  await page.locator('#panel').waitFor({ state: 'hidden' }); // slides away
  assert.equal(await page.locator('#panel').isVisible(), false);
  assert.equal(await page.evaluate(() => document.getElementById('panel').inert), true);
  assert.equal(await text(page, '#clockText'), '29:59');
  assert.equal(await text(page, '#runSummary'), 'Shuts down at 22:30');
  assert.equal(await text(page, '#soundName'), 'Night crickets');
  await jump(page, min(15));
  assert.equal(await text(page, '#clockText'), '14:59');
  const offset = Number(await page.getAttribute('#ringArc', 'stroke-dashoffset'));
  assert.ok(offset > 49 && offset < 51, 'ring half empty: ' + offset);
  assert.equal(await page.getAttribute('[data-scene-host="moon"]', 'data-ratio'), '0.50', 'scene follows the time left');

  await page.click('#snoozeBtn');
  assert.equal(await text(page, '#clockText'), '29:59');
  await page.click('#cancelBtn');
  assert.equal(await page.locator('#app.immersive').count(), 0);
  assert.equal(await text(page, '#clockText'), '30:00');
  assert.equal((await calls(page)).power.length, 0);
}));

test('a second click on Start asks only once', () => withApp({}, async (page) => {
  await page.evaluate(() => { const b = document.getElementById('startBtn'); b.click(); b.click(); });
  await run(page, 2250);
  assert.equal(await text(page, '#clockText'), '29:58');
  assert.equal((await calls(page)).start.length, 1);
  assert.equal(await page.evaluate(() => window.__fake.controller.snapshot().phase), 'running');
}));

test('warning in the last 60 s, with +15 and cancel', () => withApp({ config: { settings: { sel: 15 } } }, async (page) => {
  await page.click('#startBtn');
  await jump(page, min(14) - 2000);
  assert.equal(await visible(page, '#warning'), false);
  await run(page, 3000);
  assert.equal(await visible(page, '#warning'), true);
  assert.match(await text(page, '#warnTitle'), /^Shutting down in (59|60)s$/);
  assert.equal(await text(page, '#warnDetail'), 'Nothing unsaved found. Sweet dreams.');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'warnSnooze');
  assert.equal((await calls(page)).notify.length, 1);

  await page.click('#warnSnooze');
  assert.equal(await visible(page, '#warning'), false);
  await jump(page, min(15));
  assert.equal(await visible(page, '#warning'), true);
  await page.click('#warnCancel');
  assert.equal(await visible(page, '#warning'), false);
  assert.equal(await page.locator('#app.immersive').count(), 0);
  await run(page, min(5));
  assert.equal((await calls(page)).power.length, 0);
}));

test('Escape cancels during the warning only', () => withApp({ config: { settings: { sel: 15 } } }, async (page) => {
  await page.click('#startBtn');
  await page.keyboard.press('Escape');
  assert.equal(await visible(page, '#running'), true);
  await jump(page, min(14) + 5000);
  await page.keyboard.press('Escape');
  assert.equal(await visible(page, '#running'), false);
}));

for (const ending of ['shutdown', 'sleep', 'hibernate']) {
  test('Goodnight overlay, then "' + ending + '" reaches the API', () => withApp({ config: { settings: { sel: 15 } } }, async (page) => {
    await page.locator('[data-ending="' + ending + '"]').click();
    await page.click('#startBtn');
    assert.equal((await calls(page)).start[0].ending, ending);
    await jump(page, min(15) + 500);
    assert.equal(await visible(page, '#goodnight'), true);
    // Nothing from the start screen may show through while Goodnight fades in.
    assert.equal(await page.locator('#app.immersive').count(), 1);
    await page.waitForTimeout(700); // real time: the panel hides after its 0.6 s CSS transition
    assert.equal(await visible(page, '#panel'), false);
    assert.equal(await text(page, '#gnTitle'), 'Goodnight');
    assert.equal(await text(page, '#gnButton'), 'Keep my PC on');
    assert.equal((await calls(page)).power.length, 0);
    await run(page, 5000);
    assert.deepEqual((await calls(page)).power, [{ action: ending, dryRun: true }]);
    assert.match(await text(page, '#gnDetail'), /^Dry run/);
    await page.click('#gnButton');
    assert.equal(await visible(page, '#goodnight'), false);
    assert.equal(await visible(page, '#panel'), true);
  }));
}

test('"Keep my PC on" during Goodnight stops the action', () => withApp({ config: { settings: { sel: 15 } } }, async (page) => {
  await page.click('#startBtn');
  await jump(page, min(15) + 500);
  await page.click('#gnButton');
  await run(page, 20000);
  assert.equal((await calls(page)).power.length, 0);
  assert.equal(await visible(page, '#goodnight'), false);
}));

test('unsaved work: says so and hibernates', () => withApp({
  config: { settings: { sel: 15 }, unsaved: { unsaved: true, failed: false, titles: ['*a - Notepad'] } }
}, async (page) => {
  await page.click('#startBtn');
  await jump(page, min(14) + 5000);
  assert.match(await text(page, '#warnTitle'), /^Hibernating in/);
  assert.match(await text(page, '#warnDetail'), /hibernate instead/);
  await run(page, 56000);
  assert.match(await text(page, '#gnDetail'), /Hibernating instead/);
  await run(page, 5000);
  assert.equal((await calls(page)).power[0].action, 'hibernate');
}));

test('when done: pick a program, watch it, finish after it closes', () => withApp({}, async (page) => {
  await page.getByRole('button', { name: 'When done' }).click();
  await page.click('#moreJobs');
  assert.equal(await page.locator('#jobList button').count(), 4);
  await page.locator('#jobList [data-job="blender"]').click();
  assert.equal(await visible(page, '#jobPicker'), false);
  assert.equal(await page.getAttribute('#jobCards [data-job="blender"]', 'aria-pressed'), 'true');
  await page.click('#startBtn');
  assert.deepEqual((await calls(page)).start[0], { mode: 'done', ending: 'shutdown', jobName: 'blender' });
  await run(page, 65000);
  assert.equal(await text(page, '#ringLabel'), 'watching blender');
  assert.equal(await text(page, '#clockText'), '1:05');
  assert.equal(await text(page, '#runSummary'), 'Shuts down when blender is done');

  await page.evaluate(() => { window.__fake.job = { ok: true, running: false }; });
  await run(page, 6000);
  assert.equal(await text(page, '#ringLabel'), 'blender has closed');
  assert.equal(await visible(page, '#warning'), true);
  await run(page, 66000);
  assert.equal((await calls(page)).power.length, 1);
}));

test('when done: a saved program that is not busy is shown; a failed list disables Start', async () => {
  await withApp({ config: { settings: { mode: 'done', jobName: 'gone' } } }, async (page) => {
    await page.locator('#jobCards button').first().waitFor();
    assert.equal(await page.locator('#startBtn').isDisabled(), false);
    assert.match(await text(page, '#jobCards [data-job="gone"]'), /Not busy right now/);
  });
  await withApp({ config: { listFails: true, settings: { mode: 'done' } } }, async (page) => {
    assert.match(await text(page, '#jobCards'), /Could not read/);
    assert.equal(await page.locator('#startBtn').isDisabled(), true);
  });
});

test('a start error is shown without pushing the panel into the ring', () => withApp({
  config: { settings: { mode: 'done', jobName: 'steam' } }
}, async (page) => {
  await page.locator('#jobCards button').first().waitFor();
  const top = () => page.evaluate(() => document.getElementById('panel').getBoundingClientRect().top);
  const before = await top();
  await page.evaluate(() => {
    window.lightsOut.start = async () => ({ ok: false, error: 'A program with a very long name ' + 'x'.repeat(80) + ' is not running.' });
  });
  await page.click('#startBtn');
  assert.equal(await visible(page, '#startError'), true);
  assert.equal(await visible(page, '#safeLine'), false);
  assert.ok(Math.abs(await top() - before) <= 1);
  await page.getByRole('button', { name: 'Countdown' }).click();
  assert.equal(await visible(page, '#startError'), false);
}));

test('program names are shown as text, never as markup', () => withApp({
  config: { settings: { mode: 'done' }, jobs: [{ name: 'x<img src=y onerror=alert(1)>', detail: '<b>hi</b>' }, { name: 'a'.repeat(100), detail: 'CPU 1%' }] }
}, async (page) => {
  await page.locator('#jobCards button').first().waitFor();
  assert.equal(await page.locator('#jobCards img').count(), 0);
  const width = await page.evaluate(() => document.getElementById('jobCards').getBoundingClientRect().right);
  assert.ok(width <= 420, 'long names do not widen the panel');
}));

test('settings survive a restart', () => withApp({}, async (page) => {
  await page.getByRole('button', { name: 'Aurora' }).click();
  await page.getByRole('button', { name: 'Custom' }).click();
  await page.getByRole('button', { name: '15 minutes more' }).click();
  await page.locator('[data-ending="hibernate"]').click();
  await page.click('#soundBtn');
  await page.reload();
  await page.waitForFunction(() => document.getElementById('clockText').textContent !== '');
  assert.equal(await page.getAttribute('#app', 'data-scene'), 'aurora');
  assert.equal(await text(page, '#customLabel'), '1h 45m');
  assert.equal(await page.getAttribute('[data-ending="hibernate"]', 'aria-pressed'), 'true');
  assert.equal(await page.getAttribute('#soundBtn', 'aria-pressed'), 'false');
}));

test('the sound switch applies while running', () => withApp({}, async (page) => {
  assert.equal(await page.locator('#volBtn, #dimBtn').count(), 0, 'removed options stay gone');
  await page.click('#soundBtn');
  await page.click('#startBtn');
  await run(page, 2000);
  assert.equal(await visible(page, '#soundStatus'), false);
  await page.click('#soundBtn');
  await run(page, 500);
  assert.equal(await visible(page, '#soundStatus'), true);
}));

test('each scene plays its own looping sound, and cancel stops it', () => withApp({}, async (page) => {
  await page.evaluate(() => {
    window.__played = [];
    const { start, stop } = AudioBufferSourceNode.prototype;
    AudioBufferSourceNode.prototype.start = function (...a) {
      // Only what is played out loud; the Aurora sound is first made offline.
      if (!(this.context instanceof OfflineAudioContext)) window.__played.push({ seconds: this.buffer.duration, loop: this.loop, channels: this.buffer.numberOfChannels, speed: this.playbackRate.value });
      return start.apply(this, a);
    };
    AudioBufferSourceNode.prototype.stop = function (...a) {
      if (!(this.context instanceof OfflineAudioContext)) window.__played.push('stop');
      return stop.apply(this, a);
    };
  });
  const played = () => page.evaluate(() => window.__played);
  for (const [scene, name] of [['Moon', 'Night crickets'], ['Cat', 'Cat purring'], ['Aurora', 'Arctic wind'], ['Rain', 'Soft rain']]) {
    await page.getByRole('button', { name: scene, exact: true }).click();
    await page.click('#startBtn');
    const count = (await played()).length;
    await run(page, 1500);
    // Reading and decoding a recording takes real time.
    for (let i = 0; i < 100 && (await played()).length === count; i++) await page.waitForTimeout(100);
    assert.equal(await text(page, '#soundName'), name);
    const last = (await played()).at(-1);
    assert.ok(last.loop && last.seconds > 18 && last.seconds < 80, name + ': ' + JSON.stringify(last));
    assert.equal(last.speed, scene === 'Cat' ? 0.75 : 1, name + ' speed');
    await page.click('#cancelBtn');
    await run(page, 1500);
    assert.equal((await played()).at(-1), 'stop', name);
  }
  // Cancelling before the sound has begun must not start it later.
  const before = (await played()).length;
  await page.click('#startBtn');
  await run(page, 200);
  await page.click('#cancelBtn');
  await run(page, 2000);
  assert.equal((await played()).length, before);
}));

test('window buttons call the API, and the dry-run badge shows', async () => {
  await withApp({}, async (page) => {
    assert.equal(await visible(page, '#dryBadge'), true);
    await page.click('#minBtn');
    await page.click('#closeBtn');
    assert.deepEqual((await calls(page)).window, ['minimize', 'close']);
  });
  await withApp({ config: { dryRun: false } }, async (page) => {
    assert.equal(await visible(page, '#dryBadge'), false);
  });
});

test('every button has an accessible name', () => withApp({}, async (page) => {
  const unnamed = await page.evaluate(() => Array.from(document.querySelectorAll('button'))
    .filter((b) => {
      // aria-labelledby counts only if it points at an element with text.
      const by = (b.getAttribute('aria-labelledby') || '').split(' ').map((id) => document.getElementById(id)).filter(Boolean);
      const named = b.getAttribute('aria-label') || b.textContent.trim() || by.some((el) => el.textContent.trim());
      return b.id !== 'gnButton' && !named;
    })
    .map((b) => b.outerHTML.slice(0, 80)));
  assert.deepEqual(unnamed, []);
}));

test('nothing in the panel overflows or overlaps the ring, in any mode', () => withApp({}, async (page) => {
  const check = async (label) => {
    await run(page, 100);
    const result = await page.evaluate(() => {
      const box = (id) => document.getElementById(id).getBoundingClientRect();
      const panel = box('panel');
      const spill = Array.from(document.querySelectorAll('#panel button, #panel span, #panel h2'))
        .filter((el) => el.offsetParent)
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.right > panel.right + 0.5 || r.left < panel.left - 0.5 || r.bottom > panel.bottom + 0.5;
        }).map((el) => el.id || el.textContent);
      const clipped = Array.from(document.querySelectorAll('#panel button, #safeText, #idleSummary'))
        .filter((el) => el.offsetParent && !el.classList.contains('jobcard') && el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.id || el.textContent);
      return { spill, clipped, gap: panel.top - box('ring').bottom };
    });
    assert.deepEqual(result.spill, [], label);
    assert.deepEqual(result.clipped, [], label);
    assert.ok(result.gap >= 0, label + ': panel overlaps the ring by ' + -result.gap);
  };
  // Measure once the layout transitions are done.
  await page.addStyleTag({ content: '*{transition:none!important;animation:none!important}' }).catch(() => {});
  await check('countdown');
  await page.getByRole('button', { name: 'Custom' }).click();
  for (let i = 0; i < 42; i++) await page.click('#customPlus');
  assert.equal(await text(page, '#customLabel'), '12h 00m');
  await check('custom');
  await page.getByRole('button', { name: 'At a time' }).click();
  await check('at');
  await page.getByRole('button', { name: 'When done' }).click();
  await check('done');
  await page.locator('[data-ending="hibernate"]').click();
  await check('hibernate');
  await page.locator('[data-ending="sleep"]').click();
  await check('sleep');
  assert.equal(await text(page, '#safeText'), 'Sleep keeps everything open and wakes up fast');
}));

test('reduced motion: no animations and no parallax', () => withApp({ reducedMotion: 'reduce' }, async (page) => {
  for (const name of ['Moon', 'Cat', 'Aurora', 'Rain']) {
    await page.getByRole('button', { name, exact: true }).click();
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0, name);
  }
  await page.mouse.move(400, 100);
  assert.equal(await page.evaluate(() => document.getElementById('app').style.getPropertyValue('--px') || '0.0px'), '0.0px');
}));

test('the Animations switch can override Windows having animations off', () => withApp({ reducedMotion: 'reduce' }, async (page) => {
  await page.click('#settingsBtn');
  const btn = page.locator('#motionBtn');
  assert.equal(await btn.getAttribute('aria-checked'), 'false');
  await btn.click();
  assert.equal(await btn.getAttribute('aria-checked'), 'true');
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('still')), false);
  assert.ok(await page.evaluate(() => document.getAnimations().length) > 0);
  await page.mouse.move(400, 400);
  assert.ok(parseFloat(await page.evaluate(() => document.getElementById('app').style.getPropertyValue('--px'))) > 5);
  // The sheet is still open.
  await btn.click();
  assert.equal(await btn.getAttribute('aria-checked'), 'false');
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('still')), true);
}));

test('the volume slider saves its level and hides when the sound is off', () => withApp({ config: { settings: { volume: 30 } } }, async (page) => {
  assert.equal(await visible(page, '#volume'), true);
  assert.equal(await page.inputValue('#volume'), '30');
  await page.locator('#volume').fill('80');
  assert.ok((await calls(page)).saved.some((p) => p.volume === 80));
  await page.click('#soundBtn');
  assert.equal(await visible(page, '#volume'), false);
}));

test('the Goodnight screen hides the title bar controls, volume slider included', () => withApp({ config: { settings: { sel: 15 } } }, async (page) => {
  await page.click('#startBtn');
  await jump(page, min(15) + 500);
  assert.equal(await visible(page, '#goodnight'), true);
  for (const sel of ['#volume', '#soundBtn', '#settingsBtn']) {
    assert.equal(await page.evaluate((s) => getComputedStyle(document.querySelector(s)).visibility, sel), 'hidden', sel);
  }
}));

test('scene cards show a picture of their scene', () => withApp({}, async (page) => {
  const thumbs = await page.$$eval('[data-pick-scene]', (bs) => bs.map((b) => b.style.getPropertyValue('--thumb')));
  assert.equal(thumbs.length, 4);
  for (const t of thumbs) assert.match(t, /^url\("data:image\/png;base64,/);
  assert.equal(new Set(thumbs).size, 4, 'each scene has its own picture');
}));

test('the warning bar drains with the time left', () => withApp({ config: { settings: { sel: 15 } } }, async (page) => {
  await page.click('#startBtn');
  const wp = () => page.evaluate(() => Number(document.getElementById('warning').style.getPropertyValue('--wp')));
  await jump(page, min(14) + 1000);
  assert.equal(await visible(page, '#warning'), true);
  const early = await wp();
  assert.ok(early > 0.9 && early <= 1, 'nearly full at the start: ' + early);
  await run(page, 30000);
  const mid = await wp();
  assert.ok(mid > 0.4 && mid < 0.6, 'about half after 30 s: ' + mid);
}));

test('Goodnight shows the crescent', () => withApp({ config: { settings: { sel: 15 } } }, async (page) => {
  await page.click('#startBtn');
  await jump(page, min(15) + 500);
  assert.equal(await visible(page, '#goodnight'), true);
  const moon = await page.evaluate(() => {
    const s = getComputedStyle(document.getElementById('goodnight'), '::before');
    return { content: s.content, width: s.width, shadow: s.boxShadow };
  });
  assert.equal(moon.content, '""');
  assert.equal(moon.width, '46px');
  assert.match(moon.shadow, /inset/);
}));

test('the title bar has room, even with the Dry run badge', () => withApp({ config: { dryRun: true } }, async (page) => {
  assert.equal(await visible(page, '#dryBadge'), true);
  const gap = await page.evaluate(() => document.querySelector('.tools').getBoundingClientRect().left - document.getElementById('dryBadge').getBoundingClientRect().right);
  assert.ok(gap >= 8, 'gap between badge and controls: ' + gap);
}));

test('the Aurora sound is a clean, gentle, seamless stereo loop', () => withApp({}, async (page) => {
  const r = await page.evaluate(async () => {
    const { SOUNDS, SYNTH_RATE, makeLoop } = window.LO.sounds;
    const sound = SOUNDS.aurora;
    const ch = makeLoop(await window.LO.synth.aurora(SYNTH_RATE, sound.seconds), SYNTH_RATE, sound);
    const rate = SYNTH_RATE;
    const rms = (d, a, b) => { let s = 0; for (let i = a; i < b; i++) s += d[i] * d[i]; return Math.sqrt(s / (b - a)); };
    let peak = 0, step = 0, cross = 0, differs = false;
    const L = ch[0];
    for (let i = 0; i < L.length; i++) {
      peak = Math.max(peak, Math.abs(L[i]), Math.abs(ch[1][i]));
      if (i) { step = Math.max(step, Math.abs(L[i] - L[i - 1])); if ((L[i] >= 0) !== (L[i - 1] >= 0)) cross++; }
      if (L[i] !== ch[1][i]) differs = true;
    }
    const secs = Math.floor(L.length / rate);
    const levels = Array.from({ length: secs }, (_, s) => rms(L, s * rate, (s + 1) * rate));
    return {
      channels: ch.length, seconds: L.length / rate, peak, differs, level: rms(L, 0, L.length),
      seam: Math.abs(L[0] - L[L.length - 1]), step, swing: Math.max(...levels) / Math.min(...levels),
      brightness: cross / (L.length / rate), finite: L.every(Number.isFinite)
    };
  });
  assert.equal(r.channels, 2);
  assert.ok(Math.abs(r.seconds - 40) < 0.05, 'loop length ' + r.seconds);
  assert.ok(r.finite);
  assert.ok(r.peak <= 0.8, 'no clipping: ' + r.peak);
  assert.ok(r.seam <= r.step * 1.01, 'seamless restart');
  assert.ok(r.level > 0.05 && r.level < 0.12, 'loudness ' + r.level);
  assert.ok(r.differs, 'stereo');
  assert.ok(r.swing < 1.8, 'no big swells: ' + r.swing);
  assert.ok(r.brightness < 900, 'soft, not hissy: ' + r.brightness);
}));

test('Settings: open, change, close; the choices are saved', () => withApp({}, async (page) => {
  assert.equal(await visible(page, '#settingsSheet'), false);
  await page.click('#settingsBtn');
  assert.equal(await visible(page, '#settingsSheet'), true);
  assert.equal(await page.evaluate(() => document.getElementById('panel').inert), true, 'the panel behind cannot be clicked');
  assert.equal(await page.getAttribute('[data-warn="60"]', 'aria-pressed'), 'true', 'a minute by default');
  assert.equal(await page.getAttribute('#startupSwitch', 'aria-checked'), 'false');
  await page.click('[data-warn="180"]');
  await page.click('#startupSwitch');
  assert.equal(await page.getAttribute('[data-warn="180"]', 'aria-pressed'), 'true');
  assert.equal(await page.getAttribute('[data-warn="60"]', 'aria-pressed'), 'false');
  assert.equal(await page.getAttribute('#startupSwitch', 'aria-checked'), 'true');
  const saved = (await calls(page)).saved;
  assert.ok(saved.some((p) => p.warnSeconds === 180));
  assert.ok(saved.some((p) => p.startWithWindows === true));
  await page.keyboard.press('Escape');
  assert.equal(await visible(page, '#settingsSheet'), false);
  assert.equal(await page.evaluate(() => document.getElementById('panel').inert), false);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'settingsBtn', 'focus returns to the gear');
  await page.click('#settingsBtn');
  await page.click('#closeSettings');
  assert.equal(await visible(page, '#settingsSheet'), false);
}));

test('a 3-minute warning shows from 3:00 and its bar drains over 3 minutes', () => withApp({ config: { settings: { sel: 15, warnSeconds: 180 } } }, async (page) => {
  await page.click('#startBtn');
  await jump(page, min(11) + 50000);
  assert.equal(await visible(page, '#warning'), false, 'not at 3:10 left');
  await run(page, 15000);
  assert.equal(await visible(page, '#warning'), true);
  assert.match(await text(page, '#warnTitle'), /^Shutting down in 2:5[0-9]$/);
  const wp = () => page.evaluate(() => Number(document.getElementById('warning').style.getPropertyValue('--wp')));
  assert.ok((await wp()) > 0.95);
  await run(page, 90000);
  const half = await wp();
  assert.ok(half > 0.4 && half < 0.55, 'about half after 90 s: ' + half);
}));

test('Settings: Phone remote shows the pairing QR code and paired phones', () => {
  const qrcode = require('qrcode-generator');
  const url = 'http://192.168.1.20:47800/#pair=ABCDEFGH23';
  const q = qrcode(0, 'M'); q.addData(url); q.make();
  const n = q.getModuleCount();
  const qr = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => (q.isDark(r, c) ? '1' : '0')).join(''));
  return withApp({ config: { settings: { phoneRemote: true }, remote: { on: true, url, address: '192.168.1.20', port: 47800, phones: 1, qr } } }, async (page) => {
    await page.click('#settingsBtn');
    await page.waitForSelector('#remoteBox:not([hidden])');
    assert.equal(await page.getAttribute('#remoteSwitch', 'aria-checked'), 'true');
    assert.equal(await page.getAttribute('#remoteQr', 'viewBox'), '0 0 ' + n + ' ' + n);
    const dark = qr.join('').split('').filter((c) => c === '1').length;
    assert.equal(await page.evaluate(() => (document.querySelector('#remoteQr path').getAttribute('d').match(/M/g) || []).length), dark, 'every dark square drawn');
    assert.equal(await text(page, '#remoteAddr'), 'http://192.168.1.20:47800/', 'the secret code is not shown as text');
    assert.match(await text(page, '#remotePhones'), /1 phone paired/);
    await page.click('#remoteForget');
    assert.match(await text(page, '#remotePhones'), /No phone paired yet/);
    assert.equal(await visible(page, '#remoteForget'), false);
    // Switching it off hides the code at once.
    await page.click('#remoteSwitch');
    assert.equal(await visible(page, '#remoteBox'), false);
    assert.ok((await calls(page)).saved.some((p) => p.phoneRemote === false));
  });
});

test('mouse parallax moves the scene', () => withApp({}, async (page) => {
  await page.mouse.move(400, 400);
  assert.ok(parseFloat(await page.evaluate(() => document.getElementById('app').style.getPropertyValue('--px'))) > 5);
}));

test('town lights go out one by one', () => withApp({ config: { settings: { scene: 'rain' } } }, async (page) => {
  const host = page.locator('[data-scene-host="rain"]');
  const lit = async () => Number(await host.getAttribute('data-lit'));
  const all = Number(await host.getAttribute('data-lights'));
  assert.ok(all > 20);
  assert.equal(await lit(), all);
  await page.click('#startBtn');
  const seen = [];
  for (let i = 0; i < 6; i++) {
    await jump(page, min(5) - 1000);
    seen.push(await lit());
  }
  assert.deepEqual(seen, [...seen].sort((a, b) => b - a));
  assert.ok(seen[0] < all && seen.at(-1) < all * 0.2, all + ': ' + seen);
}));

test('the goodnight ending plays in the last 12 seconds only', () => withApp({ config: { settings: { sel: 15, scene: 'cat' } } }, async (page) => {
  const ending = () => page.getAttribute('[data-scene-host="cat"]', 'data-ending').then(Number);
  await page.click('#startBtn');
  await jump(page, min(15) - 20000);
  assert.equal(await ending(), 0, '20 s left: not yet');
  await run(page, 14000);
  const mid = await ending();
  assert.ok(mid > 0.4 && mid < 0.6, '6 s left: halfway, got ' + mid);
  await run(page, 7000);
  assert.equal(await visible(page, '#goodnight'), true);
  assert.equal(await ending(), 1, 'black when Goodnight shows');
  await page.click('#gnButton');
  await run(page, 1000);
  assert.equal(await ending(), 0, 'back to normal after cancelling');
}));

test('long runs do not pile up page elements or animations', () => withApp({}, async (page) => {
  // Let short transitions (real time) finish before counting.
  const count = async () => {
    await page.waitForTimeout(2500);
    return page.evaluate(() => [document.getElementsByTagName('*').length, document.getAnimations().length]);
  };
  for (const name of ['Cat', 'Aurora', 'Rain', 'Moon']) await page.getByRole('button', { name, exact: true }).click();
  await page.click('#startBtn');
  await run(page, 5000);
  const [elements, before] = await count();
  await run(page, min(2));
  const [after, animations] = await count();
  assert.equal(after, elements);
  assert.ok(animations <= before + 4, before + ' -> ' + animations);
}));

const card = (options, body) => withApp({ file: 'panel.html', ...options }, body);

test('tray card: pick a length and ending, start, add time, cancel', () => card({}, async (page) => {
  assert.equal(await text(page, '#start'), 'Start · 22:30');
  await page.getByRole('button', { name: '60 min' }).click();
  assert.equal(await text(page, '#start'), 'Start · 23:00');
  await page.click('#ending');
  assert.equal(await text(page, '#ending'), 'Then: Sleep ▾');
  await page.click('#start');
  assert.deepEqual((await calls(page)).start[0], { mode: 'time', minutes: 60, ending: 'sleep' });
  await run(page, 2250);
  assert.equal(await text(page, '#clock'), '59:58');
  assert.equal(await text(page, '#summary'), 'Sleeps at 23:00');
  assert.equal(await text(page, '#sound'), '♪ Night crickets');
  await page.getByRole('button', { name: 'Add 15 minutes' }).click();
  await page.getByRole('button', { name: 'Add 30 minutes' }).click();
  assert.deepEqual((await calls(page)).snooze, [15, 30]);
  assert.equal(await text(page, '#clock'), '1:44:58');
  await page.click('#cancel');
  assert.equal(await visible(page, '#idleView'), true);
  await page.getByRole('button', { name: 'Open app ›' }).click();
  await page.keyboard.press('Escape');
  assert.deepEqual((await calls(page)).window, ['open-app', 'hide-panel']);
}));

test('tray card: last minute, Goodnight, follows settings from the app', () => card({ config: { settings: { sel: 15, scene: 'cat' } } }, async (page) => {
  assert.equal(await page.getAttribute('#card', 'data-scene'), 'cat');
  await page.evaluate(() => window.__push({ ...window.__fake.settings(), scene: 'rain', ending: 'hibernate', sel: 30 }));
  assert.equal(await page.getAttribute('#card', 'data-scene'), 'rain');
  assert.equal(await text(page, '#ending'), 'Then: Hibernate ▾');
  await page.click('#start');
  await jump(page, min(29) + 5000);
  assert.match(await text(page, '#summary'), /^Hibernating in \d+s$/);
  await jump(page, 56000);
  assert.equal(await visible(page, '#endView'), true);
  assert.equal(await text(page, '#endButton'), 'Keep my PC on');
  await page.click('#endButton');
  await run(page, 10000);
  assert.equal((await calls(page)).power.length, 0);
}));

test('tray card: everything fits in all three views', () => card({ config: { settings: { scene: 'aurora' } } }, async (page) => {
  const fits = async (label) => {
    const bad = await page.evaluate(() => Array.from(document.querySelectorAll('.view:not([hidden]) *'))
      .filter((el) => el.offsetParent)
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.right > 280.5 || r.left < -0.5 || r.bottom > 344.5 || r.top < 179.5;
      }).map((el) => el.id || el.className || el.textContent));
    assert.deepEqual(bad, [], label);
  };
  await fits('no timer');
  await page.evaluate(() => {
    window.lightsOut.start = async () => ({ ok: false, error: 'A timer is already running.' });
  });
  await page.click('#start');
  await fits('with an error');
  await page.evaluate(() => window.__fake.controller.start({ mode: 'time', minutes: 15, ending: 'shutdown' }));
  await fits('running');
  await jump(page, min(15) + 500);
  await fits('goodnight');
}));

test('the full-screen Goodnight window shows state and can cancel', () => withApp({ file: 'goodnight.html' }, async (page) => {
  await page.evaluate(() => {
    window.__fake.controller.start({ mode: 'time', minutes: 15, ending: 'sleep' });
  });
  await jump(page, min(15) + 500);
  assert.equal(await text(page, '#gnDetail'), 'Going to sleep now…');
  // The window must stay see-through so the black can fade in.
  assert.deepEqual(await page.evaluate(() => [document.documentElement, document.body]
    .map((el) => getComputedStyle(el).backgroundColor)), ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
  await page.click('#gnButton');
  assert.equal(await page.evaluate(() => window.__fake.controller.snapshot().phase), 'idle');
}));

test('Settings: About shows the version and checks for updates only when asked', () => withApp({}, async (page) => {
  await page.click('#settingsBtn');
  await page.waitForFunction((v) => document.getElementById('aboutVersion').textContent === v, require('../../package.json').version);
  assert.equal(await text(page, '#updateHint'), 'Only checks when you press it.');
  assert.equal((await calls(page)).updateChecks, undefined, 'opening Settings must not check');
  await page.click('#updateBtn');
  await page.waitForSelector('#upToDate:not([hidden])');
  assert.equal(await visible(page, '#updateBtn'), false);
  assert.equal(await text(page, '#updateHint'), 'Checked just now.');
  await page.click('#whatsNew');
  await page.click('#githubLink');
  assert.deepEqual((await calls(page)).links, ['changelog', 'repo']);
}));

test('Settings: About offers a newer version and opens the download page', () => withApp({ config: { update: { state: 'update', latest: '1.1.0' } } }, async (page) => {
  await page.click('#settingsBtn');
  await page.click('#updateBtn');
  await page.waitForFunction(() => document.getElementById('updateBtn').textContent === 'Get 1.1.0');
  assert.equal(await text(page, '#updateHint'), 'A new version is out.');
  await page.click('#updateBtn');
  assert.deepEqual((await calls(page)).links, ['releases']);
  assert.equal((await calls(page)).updateChecks.length, 1);
}));

test('Settings: About says so when it could not check', () => withApp({ config: { update: { state: 'error' } } }, async (page) => {
  await page.click('#settingsBtn');
  await page.click('#updateBtn');
  await page.waitForFunction(() => /Couldn't check/.test(document.getElementById('updateHint').textContent));
  assert.equal(await text(page, '#updateBtn'), 'Check for updates');
  assert.equal(await page.isDisabled('#updateBtn'), false);
}));

test('a PC with hibernate turned off: the note under the buttons, and the times say sleep', () => withApp({
  config: { hibernate: false, settings: { ending: 'hibernate', sel: 30 } }
}, async (page) => {
  assert.equal(await text(page, '#safeText'), 'Hibernate is off on this PC · it will sleep instead');
  assert.equal(await page.locator('#safeLine.note').count(), 1, 'shown as a note');
  assert.match(await text(page, '#idleSummary'), /^Sleeps at \d\d:\d\d$/);
  await page.locator('[data-ending="shutdown"]').click();
  assert.equal(await text(page, '#safeText'), 'Safe shutdown on · sleeps instead if anything is unsaved');
  assert.equal(await page.locator('#safeLine.note').count(), 0);
}));

test('the wake-up screen: only after the PC really went off, with the sunrise', () => withApp({
  time: new Date(2026, 10, 28, 6, 0, 0),
  config: { dryRun: false, settings: { ending: 'sleep', sel: 15 } }
}, async (page) => {
  await page.click('#startBtn');
  await jump(page, min(15) + 500);
  await run(page, 6000);
  // A real command was sent; the screen stays dark until the PC is seen coming back.
  assert.equal(await page.evaluate(() => window.__fake.controller.snapshot().phase), 'acting');
  assert.equal(await page.locator('#goodnight.morning').count(), 0);
  // Asleep for 1 h 30 min, then Windows says it woke up.
  await page.clock.fastForward(min(90));
  await page.evaluate(() => window.__fake.controller.resume());
  await run(page, 500);
  assert.equal(await text(page, '#gnTitle'), 'Good morning');
  assert.match(await text(page, '#gnDetail'), /^Your PC went to sleep at 06:15 and slept 1 h 30 min\.$/);
  assert.equal(await page.locator('#goodnight.morning').count(), 1);
  assert.equal(await text(page, '#gnButton'), 'Back to the app');
  await page.click('#gnButton');
  assert.equal(await page.locator('#goodnight.morning').count(), 0, 'the sunrise goes with the screen');
}));
