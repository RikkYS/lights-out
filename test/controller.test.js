'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEngine } = require('../src/shared/engine.js');
const { createController, GOODNIGHT_MS, CHECK_TIMEOUT_MS, SETTLE_MS, SETTLE_SLEEP_MS } = require('../src/shared/controller.js');

const flush = () => new Promise((resolve) => setImmediate(resolve));
const MIN = 60000;

function harness(overrides = {}) {
  const h = {
    t: new Date(2026, 10, 28, 22, 0, 0).getTime(),
    power: [], notes: [], active: [], shown: 0, snaps: [],
    check: async () => ({ unsaved: false, failed: false, titles: [] }),
    job: { ok: true, running: true, idle: false },
    dryRun: true,
    powerError: {}
  };
  h.c = createController({
    now: () => h.t,
    checkUnsaved: () => h.check(),
    runPower: async (action, options) => {
      h.power.push([action, options.dryRun]);
      if (h.powerError[action]) throw new Error('nope');
    },
    sampleJob: async () => h.job,
    notify: (title, body) => h.notes.push([title, body]),
    onWarning: () => h.shown++,
    onActive: (a) => h.active.push(a),
    emit: (s) => h.snaps.push(s),
    isDryRun: () => h.dryRun,
    ...overrides
  });
  // Move the fake clock in 250 ms steps like the app does.
  h.run = async (ms, step = 250) => {
    for (let done = 0; done < ms; done += step) {
      h.t += Math.min(step, ms - done);
      h.c.tick();
      await flush();
    }
  };
  h.start = (patch) => h.c.start({ mode: 'time', minutes: 15, ending: 'shutdown', ...patch });
  return h;
}

test('engine: time left comes from the end timestamp, so late ticks do not drift', () => {
  let t = 0;
  const e = createEngine({ now: () => t });
  e.startTimed(600000, 600000);
  t = 1234;
  e.tick();
  t = 61234; // one tick, a minute late
  e.tick();
  assert.equal(e.remainingMs(), 600000 - 61234);
});

test('engine: waking long after the end gives a fresh warning, not an instant action', () => {
  let t = 0;
  const e = createEngine({ now: () => t });
  e.startTimed(10 * MIN, 10 * MIN);
  t = 60 * MIN;
  assert.equal(e.tick().recovered, true);
  assert.equal(e.remainingMs(), MIN);
});

test('countdown: warning at 60 s, Goodnight at zero, then a dry-run shutdown', async () => {
  const h = harness();
  assert.deepEqual(h.start(), { ok: true });
  await h.run(14 * MIN - 1000, 1000);
  assert.equal(h.c.snapshot().warning, false);
  assert.equal(h.notes.length, 0);
  await h.run(2000);
  assert.equal(h.c.snapshot().warning, true);
  assert.equal(h.notes.length, 1);
  assert.match(h.notes[0][0], /Shutting down in 60 seconds/);
  assert.equal(h.shown, 1);
  await h.run(59000);
  assert.equal(h.c.snapshot().phase, 'goodnight');
  assert.equal(h.power.length, 0, 'Goodnight shows before anything happens');
  await h.run(GOODNIGHT_MS + 500);
  assert.deepEqual(h.power, [['shutdown', true]]);
  assert.equal(h.c.snapshot().phase, 'done');
  assert.deepEqual(h.c.snapshot().result, { ok: true, dryRun: true, action: 'shutdown' });
  assert.deepEqual(h.active, [true, false]);
  assert.equal(h.notes.length, 1, 'one warning notification only');
  await h.run(10000);
  assert.equal(h.power.length, 1, 'never runs twice');
});

test('a second start while running is refused', async () => {
  const h = harness();
  h.start();
  assert.equal(h.start({ minutes: 60 }).ok, false);
  assert.equal(h.c.snapshot().remainingMs, 15 * MIN);
  await h.run(15 * MIN + 100, 1000);
  assert.equal(h.c.snapshot().phase, 'goodnight');
  assert.equal(h.start().ok, false, 'also during Goodnight');
});

test('invalid start requests are refused', () => {
  const h = harness();
  assert.equal(h.c.start({ mode: 'time', minutes: 9999, ending: 'shutdown' }).ok, false);
  assert.equal(h.c.snapshot().phase, 'idle');
});

test('cancel during the warning stops everything', async () => {
  const h = harness();
  h.start();
  await h.run(14 * MIN + 30000, 500);
  assert.equal(h.c.snapshot().warning, true);
  assert.equal(h.c.cancel(), true);
  await h.run(5 * MIN, 1000);
  assert.equal(h.power.length, 0);
  assert.equal(h.c.snapshot().phase, 'idle');
  assert.equal(h.active.at(-1), false);
});

test('cancel during Goodnight stops the action, even with the check still pending', async () => {
  const h = harness();
  let release;
  h.start();
  h.check = () => new Promise((resolve) => { release = resolve; });
  await h.run(15 * MIN + 500, 500);
  assert.equal(h.c.snapshot().phase, 'goodnight');
  assert.equal(h.c.cancel(), true);
  release({ unsaved: false });
  await h.run(30000, 1000);
  assert.equal(h.power.length, 0);
  assert.equal(h.c.snapshot().phase, 'idle');
});

test('+15 min during the warning clears it and warns again later', async () => {
  const h = harness();
  h.start();
  await h.run(14 * MIN + 30000, 500);
  h.c.snooze();
  const s = h.c.snapshot();
  assert.equal(s.warning, false);
  assert.equal(s.remainingMs, 15 * MIN + 30000);
  assert.ok(s.ratio > 0 && s.ratio <= 1);
  await h.run(15 * MIN, 1000);
  assert.equal(h.c.snapshot().warning, true);
  assert.equal(h.notes.length, 2);
});

test('unsaved work turns shutdown and sleep into hibernate, and says so', async () => {
  for (const ending of ['shutdown', 'sleep']) {
    const h = harness();
    h.check = async () => ({ unsaved: true, failed: false, titles: ['*a'] });
    h.start({ ending });
    await h.run(15 * MIN, 1000);
    await h.run(GOODNIGHT_MS + 500);
    assert.deepEqual(h.power, [['hibernate', true]], ending);
    assert.equal(h.c.snapshot().finalEnding, 'hibernate');
    assert.ok(h.notes.some(([title]) => title === 'Hibernating instead'));
  }
});

test('a failing, rejecting, hanging or garbled check hibernates', async () => {
  const checks = {
    rejects: async () => { throw new Error('powershell missing'); },
    throws: () => { throw new Error('boom'); },
    garbled: async () => 'what',
    failed: async () => ({ unsaved: false, failed: true }),
    hangs: () => new Promise(() => {})
  };
  for (const [name, check] of Object.entries(checks)) {
    const h = harness();
    h.start();
    await h.run(13 * MIN, 1000);
    h.check = check;
    await h.run(2 * MIN, 500);
    await h.run(CHECK_TIMEOUT_MS + 1000, 500);
    assert.deepEqual(h.power, [['hibernate', true]], name);
  }
});

test('the check is repeated at zero, not reused from the warning', async () => {
  const h = harness();
  h.start();
  await h.run(14 * MIN + 10000, 500);
  assert.equal(h.c.snapshot().check.unsaved, false);
  h.check = async () => ({ unsaved: true, failed: false });
  await h.run(50000 + GOODNIGHT_MS + 500);
  assert.deepEqual(h.power, [['hibernate', true]]);
});

test('if hibernate fails it sleeps, and never shuts down', async () => {
  const h = harness();
  h.dryRun = false;
  h.powerError = { hibernate: true };
  h.check = async () => ({ unsaved: true });
  h.start();
  await h.run(15 * MIN, 1000);
  await h.run(GOODNIGHT_MS + 500);
  assert.deepEqual(h.power.map((p) => p[0]), ['hibernate', 'sleep']);
  assert.equal(h.c.snapshot().finalEnding, 'sleep');

  const both = harness();
  both.powerError = { hibernate: true, sleep: true };
  both.start({ ending: 'hibernate' });
  await both.run(15 * MIN, 1000);
  await both.run(GOODNIGHT_MS + 500);
  assert.deepEqual(both.power.map((p) => p[0]), ['hibernate', 'sleep']);
  assert.equal(both.c.snapshot().result.ok, false);
  assert.ok(both.notes.some(([title]) => /could not/.test(title)));
});

test('after a real command the screen stays black until the PC is clearly still on', async () => {
  for (const how of ['wait', 'resume', 'gap']) {
    const h = harness();
    h.dryRun = false;
    h.start({ ending: 'sleep' });
    await h.run(15 * MIN, 1000);
    await h.run(GOODNIGHT_MS + 500);
    assert.equal(h.c.snapshot().phase, 'acting', 'no "welcome back" while Windows is going down');
    assert.equal(h.c.cancel(), false);
    assert.equal(h.active.at(-1), false, 'sleep is no longer blocked');
    const issued = h.c.snapshot().now;
    if (how === 'resume') {
      h.t += 2 * 3600 * 1000; // asleep for 2 hours, then Windows reports the wake
      h.c.resume();
      await flush();
    } else if (how === 'gap') {
      h.t += 2 * 3600 * 1000; // asleep; the first tick after waking sees the gap
      h.c.tick();
      await flush();
    } else await h.run(SETTLE_SLEEP_MS + 500, 500);
    const r = h.c.snapshot().result;
    assert.equal(h.c.snapshot().phase, 'done', how);
    assert.equal(h.power.length, 1);
    if (how === 'wait') {
      // Nothing happened: never claim it slept.
      assert.equal(r.slept, false);
      assert.equal(r.sleptAt, undefined);
    } else {
      assert.equal(r.slept, true, how);
      assert.ok(Math.abs(r.sleptAt - issued) < 2000, how + ': the time it went to sleep');
      assert.ok(Math.abs(r.wokeAt - r.sleptAt - 2 * 3600 * 1000) < 2000, how + ': how long it slept');
    }
  }
});

test('shut down waits 30 s; sleep and hibernate wait longer before saying "still awake"', async () => {
  const h = harness();
  h.dryRun = false;
  h.start({ ending: 'hibernate' });
  await h.run(15 * MIN, 1000);
  await h.run(GOODNIGHT_MS + 500);
  await h.run(SETTLE_MS + 1000, 500);
  assert.equal(h.c.snapshot().phase, 'acting', 'still waiting: writing the hibernation file can take a while');
  await h.run(SETTLE_SLEEP_MS - SETTLE_MS, 500);
  assert.equal(h.c.snapshot().phase, 'done');
  assert.equal(h.c.snapshot().result.slept, false);
  const s = harness();
  s.dryRun = false;
  s.start();
  await s.run(15 * MIN, 1000);
  await s.run(GOODNIGHT_MS + 500);
  await s.run(SETTLE_MS + 500, 500);
  assert.equal(s.c.snapshot().phase, 'done');
});

test('hibernate turned off on this PC: it sleeps instead, and says so', async () => {
  // Picked Hibernate.
  const h = harness({ canHibernate: () => false });
  h.start({ ending: 'hibernate' });
  assert.equal(h.c.snapshot().hibernateOff, true);
  await h.run(15 * MIN, 1000);
  await h.run(GOODNIGHT_MS + 500);
  assert.deepEqual(h.power.map((p) => p[0]), ['sleep'], 'asks for sleep straight away, never a failing hibernate');
  assert.equal(h.c.snapshot().finalEnding, 'sleep');
  assert.equal(h.c.snapshot().noHibernate, true);
  assert.ok(h.notes.some(([title]) => title === 'Going to sleep in 60 seconds'));

  // Shut down with unsaved work.
  const u = harness({ canHibernate: () => false });
  u.check = async () => ({ unsaved: true, failed: false, titles: ['*a - Notepad'] });
  u.start();
  await u.run(15 * MIN, 1000);
  await u.run(GOODNIGHT_MS + 500);
  assert.deepEqual(u.power.map((p) => p[0]), ['sleep']);
  assert.ok(u.notes.some(([title, body]) => title === 'Sleeping instead' && /Hibernate is off on this PC/.test(body)));

  // Sleep picked with unsaved work: already keeps the work, no "instead" message.
  const s = harness({ canHibernate: () => false });
  s.check = async () => ({ unsaved: true, failed: false, titles: [] });
  s.start({ ending: 'sleep' });
  await s.run(15 * MIN, 1000);
  await s.run(GOODNIGHT_MS + 500);
  assert.deepEqual(s.power.map((p) => p[0]), ['sleep']);
  assert.ok(!s.notes.some(([title]) => /instead/.test(title)));

  // Unknown (Windows hasn't answered yet) counts as "can hibernate"; a throwing check too.
  for (const canHibernate of [() => null, () => { throw new Error('x'); }]) {
    const k = harness({ canHibernate });
    k.start({ ending: 'hibernate' });
    await k.run(15 * MIN, 1000);
    await k.run(GOODNIGHT_MS + 500);
    assert.deepEqual(k.power.map((p) => p[0]), ['hibernate']);
    assert.equal(k.c.snapshot().hibernateOff, false);
  }
});

test('a hibernate that fails is remembered as "slept instead"', async () => {
  const h = harness();
  h.powerError = { hibernate: true };
  h.start({ ending: 'hibernate' });
  await h.run(15 * MIN, 1000);
  await h.run(GOODNIGHT_MS + 500);
  assert.equal(h.c.snapshot().finalEnding, 'sleep');
  assert.equal(h.c.snapshot().noHibernate, true);
});

test('a sleep command that returns after waking finishes at once', async () => {
  let release;
  const h = harness({ runPower: () => new Promise((resolve) => { release = resolve; }) });
  h.dryRun = false;
  h.start({ ending: 'sleep' });
  await h.run(15 * MIN, 1000);
  await h.run(GOODNIGHT_MS + 500);
  assert.equal(h.c.snapshot().phase, 'acting');
  h.t += 3600 * 1000;
  h.c.resume();
  release();
  await flush();
  await flush();
  assert.equal(h.c.snapshot().phase, 'done');

  // Same without a resume event: the long wait itself shows the PC slept.
  const quiet = harness({ runPower: () => new Promise((resolve) => { release = resolve; }) });
  quiet.dryRun = false;
  quiet.start({ ending: 'sleep' });
  await quiet.run(15 * MIN, 1000);
  await quiet.run(GOODNIGHT_MS + 500);
  quiet.t += 3600 * 1000;
  release();
  await flush();
  await flush();
  assert.equal(quiet.c.snapshot().phase, 'done');
});

test('at-a-time counts down to the next occurrence, across midnight', () => {
  const h = harness();
  h.t = new Date(2026, 10, 28, 23, 30).getTime();
  h.c.start({ mode: 'at', atH: 0, atM: 15, ending: 'shutdown' });
  assert.equal(h.c.snapshot().remainingMs, 45 * MIN);
});

test('waking up after the deadline warns for 60 s instead of acting', async () => {
  const h = harness();
  h.start();
  await h.run(1000);
  h.t += 3 * 3600 * 1000;
  h.c.tick();
  await flush();
  const s = h.c.snapshot();
  assert.equal(s.phase, 'running');
  assert.equal(s.recovered, true);
  assert.equal(s.warning, true);
  assert.equal(h.power.length, 0);
});

test('waking just before the end, or during Goodnight, gives a fresh warning', async () => {
  const near = harness();
  near.start();
  await near.run(15 * MIN - 5000, 1000);
  near.t += 8000; // slept across the end by only a few seconds
  near.c.resume();
  await near.run(2000);
  assert.equal(near.c.snapshot().phase, 'running');
  assert.ok(near.c.snapshot().remainingMs > 55000);

  for (const how of ['resume', 'tick']) {
    const h = harness();
    h.start();
    await h.run(15 * MIN + 500, 500);
    assert.equal(h.c.snapshot().phase, 'goodnight');
    h.t += 3600 * 1000;
    h.c[how]();
    await h.run(1000);
    assert.equal(h.c.snapshot().phase, 'running', how);
    assert.equal(h.c.snapshot().warning, true, how);
    assert.equal(h.power.length, 0, how);
    await h.run(60000 + GOODNIGHT_MS);
    assert.equal(h.power.length, 1, how);
  }
});

test('when done: quiet for 2 minutes finishes, activity resets it', async () => {
  const h = harness();
  h.c.start({ mode: 'done', jobName: 'steam', ending: 'shutdown' });
  await h.run(10 * MIN, 1000);
  assert.equal(h.c.snapshot().remainingMs, null);
  assert.equal(h.c.snapshot().ratio, 1);

  h.job = { ok: true, running: true, idle: true };
  await h.run(90000, 1000);
  assert.equal(h.c.snapshot().warning, true);
  h.job = { ok: true, running: true, idle: false };
  await h.run(10000, 1000);
  assert.equal(h.c.snapshot().remainingMs, null, 'busy again');
  assert.equal(h.c.snapshot().warning, false);
  assert.equal(h.power.length, 0);

  h.job = { ok: true, running: true, idle: true };
  await h.run(2 * MIN + 10000, 1000);
  await h.run(GOODNIGHT_MS + 500);
  assert.deepEqual(h.power, [['shutdown', true]]);
});

test('when done: process exit still gives a 60 s warning', async () => {
  const h = harness();
  h.c.start({ mode: 'done', jobName: 'steam', ending: 'sleep' });
  await h.run(10000, 1000);
  h.job = { ok: true, running: false, idle: true };
  await h.run(6000, 1000);
  const s = h.c.snapshot();
  assert.equal(s.exited, true);
  assert.equal(s.warning, true);
  assert.ok(s.remainingMs <= 60000 && s.remainingMs > 50000);
  await h.run(60000 + GOODNIGHT_MS, 1000);
  assert.deepEqual(h.power, [['sleep', true]]);
});

test('when done: unreadable samples never finish', async () => {
  const h = harness();
  h.c.start({ mode: 'done', jobName: 'steam', ending: 'shutdown' });
  h.job = { ok: true, running: true, idle: true };
  await h.run(MIN, 1000);
  h.job = { ok: false };
  await h.run(30 * MIN, 5000);
  assert.equal(h.c.snapshot().phase, 'running');
  assert.equal(h.c.snapshot().remainingMs, null);
});

test('when done: +15 min holds off even if the program has closed', async () => {
  const h = harness();
  h.c.start({ mode: 'done', jobName: 'steam', ending: 'shutdown' });
  h.job = { ok: true, running: false };
  await h.run(10000, 1000);
  h.c.snooze();
  assert.ok(h.c.snapshot().remainingMs > 15 * MIN);
  assert.equal(h.c.snapshot().warning, false);
  await h.run(14 * MIN, 1000);
  assert.equal(h.power.length, 0);
  await h.run(3 * MIN, 1000);
  assert.equal(h.power.length, 1);
});

test('when done: slow samples do not pile up, and stale ones are ignored', async () => {
  let calls = 0;
  let release;
  const h = harness({ sampleJob: () => { calls++; return new Promise((r) => { release = r; }); } });
  h.c.start({ mode: 'done', jobName: 'steam', ending: 'shutdown' });
  await h.run(60000, 1000);
  assert.equal(calls, 1);
  h.c.cancel();
  h.c.start({ mode: 'time', minutes: 15, ending: 'shutdown' });
  release({ ok: true, running: false });
  await flush();
  assert.equal(h.c.snapshot().remainingMs, 15 * MIN);
});

test('a throwing side effect never stops the countdown', async () => {
  const boom = () => { throw new Error('x'); };
  const h = harness({
    notify: boom, onActive: boom, onWarning: boom
  });
  h.start();
  await h.run(15 * MIN, 1000);
  await h.run(GOODNIGHT_MS + 500);
  assert.deepEqual(h.power, [['shutdown', true]]);
});

test('dismiss only leaves the finished screen', async () => {
  const h = harness();
  h.start();
  assert.equal(h.c.dismiss(), false);
  await h.run(15 * MIN, 1000);
  await h.run(GOODNIGHT_MS + 500);
  assert.equal(h.c.cancel(), false);
  assert.equal(h.c.dismiss(), true);
  assert.equal(h.c.snapshot().phase, 'idle');
});

test('a 3-minute warning: warns at 3:00, says so in minutes, and wakes with 3 minutes', async () => {
  const h = harness();
  h.start({ warnSeconds: 180 });
  await h.run(12 * MIN - 1000);
  assert.equal(h.c.snapshot().warning, false);
  await h.run(1500);
  const snap = h.c.snapshot();
  assert.equal(snap.warning, true);
  assert.equal(snap.warnMs, 180000);
  assert.match(h.notes.at(-1)[0], /Shutting down in 3 minutes/);
  // The PC sleeps through the end: on waking, a full 3-minute warning again.
  h.t += 30 * MIN;
  h.c.resume();
  assert.ok(Math.abs(h.c.snapshot().remainingMs - 180000) <= 250, String(h.c.snapshot().remainingMs));
  h.c.cancel();
});

test('a 30-second warning only starts in the last 30 seconds', async () => {
  const h = harness();
  h.start({ warnSeconds: 30 });
  await h.run(15 * MIN - 45000);
  assert.equal(h.c.snapshot().warning, false, 'not yet at 45 s left');
  await h.run(20000);
  assert.equal(h.c.snapshot().warning, true);
  assert.match(h.notes.at(-1)[0], /in (2[5-9]|30) seconds/);
  await h.run(25500); // just past zero
  assert.equal(h.c.snapshot().phase, 'goodnight');
  h.c.cancel();
});

test("a watched program that closes gets this run's warning length", async () => {
  const h = harness();
  h.start({ mode: 'done', jobName: 'HandBrake', warnSeconds: 180 });
  await h.run(5000);
  h.job = { ok: true, running: false };
  await h.run(6000);
  const left = h.c.snapshot().remainingMs;
  assert.ok(left > 170000 && left <= 180000, String(left));
  h.c.cancel();
});
