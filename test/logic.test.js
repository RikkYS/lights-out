'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const time = require('../src/shared/time.js');
const schema = require('../src/shared/settings-schema.js');
const unsaved = require('../src/shared/unsaved-detect.js');
const power = require('../src/shared/power-commands.js');
const activity = require('../src/shared/activity.js');
const words = require('../src/shared/words.js');
const { moonPixels } = require('../src/shared/moon-icon.js');
const { trayModel, iconFor, placePanel } = require('../src/shared/tray-model.js');
const { drawIcon } = require('../src/shared/tray-icon.js');

const at = (y, mo, d, h, m, s = 0) => new Date(y, mo - 1, d, h, m, s).getTime();

test('formatClock rounds up and switches to hours', () => {
  assert.equal(time.formatClock(0), '0:00');
  assert.equal(time.formatClock(1), '0:01');
  assert.equal(time.formatClock(59999), '1:00');
  assert.equal(time.formatClock(1800000), '30:00');
  assert.equal(time.formatClock(3600000), '1:00:00');
  assert.equal(time.formatClock(43200000), '12:00:00');
  assert.equal(time.formatClock(-5000), '0:00');
});

test('nextOccurrence: later today, tomorrow, and across midnight', () => {
  const now = at(2026, 11, 28, 23, 50);
  assert.equal(time.nextOccurrence(23, 55, now), at(2026, 11, 28, 23, 55));
  assert.equal(time.nextOccurrence(0, 10, now), at(2026, 11, 29, 0, 10));
  assert.equal(time.nextOccurrence(23, 50, now), at(2026, 11, 29, 23, 50), 'now counts as passed');
  assert.equal(time.nextOccurrence(23, 45, now), at(2026, 11, 29, 23, 45));
  assert.equal(time.nextOccurrence(23, 51, now), at(2026, 11, 29, 23, 51), '60 s away is too close');
});

test('nextOccurrence across New Year', () => {
  assert.equal(time.nextOccurrence(1, 0, at(2026, 12, 31, 22, 0)), at(2027, 1, 1, 1, 0));
});

test('custom stepper stays within 15 min and 12 h', () => {
  assert.equal(time.stepCustom(15, -15), 15);
  assert.equal(time.stepCustom(720, 15), 720);
  assert.equal(time.stepCustom(90, 15), 105);
  assert.equal(time.customLabel(90), '1h 30m');
  assert.equal(time.customLabel(15), '15m');
  assert.equal(time.customLabel(720), '12h 00m');
});

test('default "at" time rolls the hour over instead of wrapping minutes', () => {
  assert.deepEqual(time.defaultAtTime(at(2026, 5, 1, 10, 58)), { atH: 12, atM: 0 });
  assert.deepEqual(time.defaultAtTime(at(2026, 5, 1, 10, 12)), { atH: 11, atM: 15 });
  assert.deepEqual(time.defaultAtTime(at(2026, 5, 1, 23, 58)), { atH: 1, atM: 0 });
});

test('hour and minute steppers wrap', () => {
  assert.equal(time.stepHour(0, -1), 23);
  assert.equal(time.stepHour(23, 1), 0);
  assert.equal(time.stepMinute(0, -5), 55);
  assert.equal(time.stepMinute(55, 5), 0);
});

test('warning threshold is the last 60 seconds', () => {
  assert.equal(time.isWarning(60001), false);
  assert.equal(time.isWarning(60000), true);
  assert.equal(time.isWarning(1), true);
  assert.equal(time.isWarning(0), false);
  assert.equal(time.isWarning(null), false);
});

test('the scene ending is timed to the moment the timer reaches zero', () => {
  const now = 1000000;
  assert.equal(time.sceneEndAt({ phase: 'idle' }, now), null);
  assert.equal(time.sceneEndAt({ phase: 'running', remainingMs: 5000 }, now), now + 5000);
  assert.equal(time.sceneEndAt({ phase: 'running', remainingMs: null }, now), null, 'still waiting for a program');
  for (const phase of ['goodnight', 'acting', 'done']) assert.equal(time.sceneEndAt({ phase }, now), now);
  assert.equal(time.sceneEndAt(null, now), null);
});

test('window is scaled down on small work areas only', () => {
  assert.deepEqual(time.fitWindow({ width: 1920, height: 1040 }), { width: 420, height: 810, zoom: 1 });
  const small = time.fitWindow({ width: 1280, height: 672 });
  assert.ok(small.height <= 672 && small.zoom < 1);
});

test('settings: junk falls back field by field', () => {
  const clean = schema.sanitizeSettings({
    scene: 'cat', mode: 'nope', sel: 45, customMinutes: 100, atH: 24, atM: 7,
    ending: 'sleep', sound: 'yes', volFade: true, dim: true, jobName: '..\\evil', extra: 1
  });
  assert.equal(clean.scene, 'cat');
  assert.equal(clean.ending, 'sleep');
  assert.equal('volFade' in clean, false, 'removed option');
  assert.equal(clean.mode, 'time');
  assert.equal(clean.sel, 30);
  assert.equal(clean.customMinutes, 90);
  assert.equal(clean.sound, true);
  assert.equal('dim' in clean, false);
  assert.equal(clean.jobName, '');
  assert.equal('extra' in clean, false);
  for (const junk of [null, 5, 'x', [], undefined]) assert.equal(schema.sanitizeSettings(junk).scene, 'moon');
});

test('settings: the renderer cannot turn dry run off or on', () => {
  assert.deepEqual(schema.sanitizePatch({ dryRun: false, scene: 'rain' }), { scene: 'rain' });
  assert.equal(schema.sanitizeSettings({ scene: 'jelly' }).scene, 'rain', 'old jellyfish choice moves to rain');
  assert.deepEqual(schema.sanitizePatch(JSON.parse('{"__proto__":{"scene":"cat"}}')), {});
});

test('start requests are validated', () => {
  const ok = schema.sanitizeStartRequest;
  assert.deepEqual(ok({ mode: 'time', minutes: 30, ending: 'sleep', junk: 1 }), { mode: 'time', minutes: 30, ending: 'sleep', warnMs: 60000 });
  assert.deepEqual(ok({ mode: 'at', atH: 0, atM: 0, ending: 'shutdown' }), { mode: 'at', atH: 0, atM: 0, ending: 'shutdown', warnMs: 60000 });
  assert.deepEqual(ok({ mode: 'done', jobName: 'HandBrake', ending: 'hibernate' }), { mode: 'done', jobName: 'HandBrake', ending: 'hibernate', warnMs: 60000 });
  // The warning length: only the three choices, anything else is the default minute.
  assert.equal(ok({ mode: 'time', minutes: 30, ending: 'sleep', warnSeconds: 180 }).warnMs, 180000);
  assert.equal(ok({ mode: 'time', minutes: 30, ending: 'sleep', warnSeconds: 30 }).warnMs, 30000);
  for (const odd of [0, 5, 999, '180', null, -60]) assert.equal(ok({ mode: 'time', minutes: 30, ending: 'sleep', warnSeconds: odd }).warnMs, 60000, String(odd));
  for (const bad of [
    null, {}, { mode: 'time', minutes: 0, ending: 'shutdown' }, { mode: 'time', minutes: 721, ending: 'shutdown' },
    { mode: 'time', minutes: 1.5, ending: 'shutdown' }, { mode: 'time', minutes: '30', ending: 'shutdown' },
    { mode: 'time', minutes: 30, ending: 'format' }, { mode: 'at', atH: 24, atM: 0, ending: 'shutdown' },
    { mode: 'done', jobName: '', ending: 'shutdown' }, { mode: 'done', jobName: 'a/b', ending: 'shutdown' }
  ]) assert.equal(ok(bad), null, JSON.stringify(bad));
});

test('unsaved titles are detected', () => {
  for (const title of [
    '*Untitled - Notepad', 'notes.txt*', '*new 1 - Notepad++', '● main.js - lights-out - Visual Studio Code',
    'poster.psd @ 100% (RGB/8) *', 'drawing.svg* - Inkscape', 'Document1 - Word', 'Document - Word',
    'Book1 - Excel', 'Presentation2 - PowerPoint', 'Document3  -  Compatibility Mode - Word'.replace('  -  Compatibility Mode', ' [Compatibility Mode]'),
    'Report (Unsaved) - Excel', 'Plan [AutoRecovered] - Word', 'Document1 - Microsoft Word',
    // Never-saved files in other apps, and Office in other languages.
    'Untitled - Paint', 'Untitled-1 - Krita', 'Untitled 2 - Paint 3D', 'Dokument1 - Word', 'Documento1 - Word',
    'Mappe1 - Excel', 'Libro1 - Excel', 'Classeur1 - Excel', 'Präsentation1 - PowerPoint', 'Présentation1 - PowerPoint'
  ]) assert.equal(unsaved.looksUnsaved(title), true, title);
});

test('ordinary titles are not flagged', () => {
  for (const title of [
    'Untitled - Notepad', 'main.js - Visual Studio Code', 'Holiday plan.docx - Word', 'Budget.xlsx - Excel',
    'Document settings - Google Chrome', 'How to use * in regex - Search', 'Lights Out', 'Program Manager', '', '   ', null,
    'Untitled', 'Untitled Goose Game', 'Mappe - Excel', 'Dokumente - File Explorer', 'Documentary night - YouTube'
  ]) assert.equal(unsaved.looksUnsaved(title), false, String(title));
});

test('unsaved verdict fails safe', () => {
  for (const bad of [null, undefined, [], {}, [{ nope: 1 }], 'x']) {
    assert.deepEqual(unsaved.judgeWindows(bad), { unsaved: true, failed: true, titles: [] });
  }
  assert.deepEqual(unsaved.judgeWindows([{ title: 'Program Manager' }]), { unsaved: false, failed: false, titles: [] });
  assert.equal(unsaved.judgeWindows([{ title: '*a - Notepad' }]).unsaved, true);
});

test('power commands are fixed argument lists', () => {
  assert.deepEqual(power.commandFor('shutdown', 'C:\\Windows'), { file: 'C:\\Windows\\System32\\shutdown.exe', args: ['/s', '/t', '0'] });
  assert.deepEqual(power.commandFor('hibernate', 'C:\\Windows').args, ['/h']);
  // Sleep: the bundled sleep.ps1 (rundll32 SetSuspendState can hibernate and never reports failure).
  assert.deepEqual(power.commandFor('sleep', 'C:\\Windows'), {
    file: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File'],
    script: 'sleep'
  });
  assert.throws(() => power.commandFor('toString'));
  assert.throws(() => power.commandFor('reboot'));
  const first = power.commandFor('shutdown');
  first.args.push('/f');
  assert.deepEqual(power.commandFor('shutdown').args, ['/s', '/t', '0'], 'callers cannot alter the table');
});

test('dry run defaults on in development, off when installed, env wins', () => {
  const r = power.resolveDryRun;
  assert.equal(r({ env: {}, isPackaged: false }), true);
  assert.equal(r({ env: {}, isPackaged: true }), false);
  assert.equal(r({ env: {}, settingsDryRun: true, isPackaged: true }), true);
  assert.equal(r({ env: {}, settingsDryRun: false, isPackaged: false }), true, 'false in the file does not arm dev runs');
  assert.equal(r({ env: { LIGHTS_OUT_DRY_RUN: '0' }, isPackaged: false }), false);
  assert.equal(r({ env: { LIGHTS_OUT_DRY_RUN: '1' }, isPackaged: true }), true);
  assert.equal(r({ env: { LIGHTS_OUT_DRY_RUN: 'maybe' }, isPackaged: false }), true);
});

const row = (name, cpu, io, extra) => Object.assign({ name, cpu, io }, extra);

test('top processes: grouped, system ones hidden, busiest first', () => {
  const top = activity.topProcesses([
    row('svchost', 90, 0), row('notepad', 0, 0), row('HandBrake', 800, 1024), row('steam', 5, 4 * 1048576),
    row('steam', 2, 1048576), row('elevated', 0, 0, { unreadable: true })
  ], { cores: 8 });
  assert.deepEqual(top.map((p) => p.name), ['HandBrake', 'steam', 'notepad']);
  assert.equal(top[1].detail, 'CPU 1% · 5.0 MB/s');
  assert.equal(top[0].detail, 'CPU 100% · 1 KB/s');
});

test('sampling the watched program', () => {
  const rows = [row('steam', 1, 1000), row('steam', 1, 1000), row('x', 50, 0)];
  assert.deepEqual(activity.sampleOf(rows, 'Steam'), { ok: true, running: true, idle: true });
  assert.equal(activity.sampleOf([row('steam', 4, 0), row('steam', 4, 0)], 'steam').idle, false, 'CPU adds up');
  assert.equal(activity.sampleOf([row('steam', 0, 500000)], 'steam').idle, false);
  assert.deepEqual(activity.sampleOf(rows, 'gone'), { ok: true, running: false, idle: true });
  assert.deepEqual(activity.sampleOf([], 'steam'), { ok: false });
  assert.deepEqual(activity.sampleOf(null, 'steam'), { ok: false });
  assert.equal(activity.sampleOf([row('admin', 0, 0, { unreadable: true })], 'admin').idle, false);
  // One quiet copy we can read plus one we can't (or one that just started): the
  // hidden one may be doing the work, so it is not quiet.
  const mixed = [row('worker', 0, 0), row('worker', 0, 0, { unreadable: true })];
  assert.deepEqual(activity.sampleOf(mixed, 'worker'), { ok: true, running: true, idle: false });
  // Other programs' hidden copies don't matter.
  assert.equal(activity.sampleOf([row('steam', 0, 0), row('svchost', 0, 0, { unreadable: true })], 'steam').idle, true);
});

const idleSnap = (patch) => Object.assign({
  phase: 'running', ending: 'shutdown', finalEnding: null, remainingMs: 42000, check: null, recovered: false, endsAt: at(2026, 1, 1, 23, 15)
}, patch);

test('warning wording says what will really happen', () => {
  assert.equal(words.warningTitle(idleSnap()), 'Shutting down in 42s');
  assert.match(words.warningDetail(idleSnap({ check: { pending: true } })), /Checking/);
  assert.match(words.warningDetail(idleSnap({ check: { unsaved: false } })), /Nothing unsaved/);
  const dirty = idleSnap({ check: { unsaved: true, failed: false } });
  assert.equal(words.warningTitle(dirty), 'Hibernating in 42s');
  assert.match(words.warningDetail(dirty), /hibernate instead/);
  assert.match(words.warningDetail(idleSnap({ check: { unsaved: true, failed: true } })), /Could not check/);
  assert.equal(words.runningSummary(idleSnap()), 'Shuts down at 23:15');
  assert.equal(words.runningSummary(idleSnap({ endsAt: null, jobName: 'steam' })), 'Shuts down when steam is done');
});

test('goodnight wording for each outcome', () => {
  const g = (patch) => words.goodnight(idleSnap(patch));
  assert.equal(g({ phase: 'goodnight' }).button, 'Keep my PC on');
  assert.equal(g({ phase: 'goodnight', finalEnding: 'shutdown', check: { unsaved: false } }).detail, 'Shutting down now…');
  assert.match(g({ phase: 'goodnight', finalEnding: 'hibernate', check: { unsaved: true } }).detail, /Hibernating instead/);
  assert.equal(g({ phase: 'acting', finalEnding: 'sleep' }).button, null);
  assert.match(g({ phase: 'done', finalEnding: 'shutdown', result: { ok: true, dryRun: true } }).detail, /Dry run.*shut down/);
  assert.equal(g({ phase: 'done', finalEnding: 'shutdown', result: { ok: false } }).title, 'Still awake');
  assert.match(g({ phase: 'done', finalEnding: 'shutdown', result: { ok: true, dryRun: false } }).detail, /still on/);
  // The PC never went off: no "welcome back", it says so.
  const awake = g({ phase: 'done', finalEnding: 'sleep', result: { ok: true, dryRun: false, slept: false } });
  assert.deepEqual([awake.title, awake.detail, awake.morning], ['Still awake', 'Your PC didn\'t sleep. It\'s still on.', undefined]);
  assert.equal(g({ phase: 'done', finalEnding: 'hibernate', result: { ok: true, slept: false } }).detail, 'Your PC didn\'t hibernate. It\'s still on.');
});

test('the wake-up screen: Good morning or Welcome back, and what happened', () => {
  const g = (patch, result) => words.goodnight(idleSnap(Object.assign({ phase: 'done' }, patch, { result: Object.assign({ ok: true, slept: true }, result) })));
  const night = at(2026, 1, 1, 23, 41);
  const morning = g({ ending: 'shutdown', finalEnding: 'hibernate' }, { sleptAt: night, wokeAt: night + (7 * 60 + 32) * 60000 });
  assert.deepEqual(morning, { title: 'Good morning', detail: 'Your PC hibernated at 23:41 and slept 7 h 32 min.', button: 'Back to the app', morning: true });
  // Not morning: "Welcome back".
  const nap = g({ ending: 'sleep', finalEnding: 'sleep' }, { sleptAt: at(2026, 1, 1, 14, 0), wokeAt: at(2026, 1, 1, 14, 45) });
  assert.deepEqual([nap.title, nap.detail], ['Welcome back', 'Your PC went to sleep at 14:00 and slept 45 min.']);
  // Hibernate turned off on this PC: it says it slept instead.
  const off = g({ ending: 'hibernate', finalEnding: 'sleep', noHibernate: true }, { sleptAt: night, wokeAt: night + 8 * 3600000 });
  assert.equal(off.detail, 'Hibernate is off on this PC, so it slept instead: from 23:41 for 8 h.');
  assert.equal(off.title, 'Good morning');
  // Edges of "morning": 5:00 counts, 12:00 doesn't.
  assert.equal(g({}, { sleptAt: night, wokeAt: at(2026, 1, 2, 5, 0) }).title, 'Good morning');
  assert.equal(g({}, { sleptAt: night, wokeAt: at(2026, 1, 2, 12, 0) }).title, 'Welcome back');
  assert.equal(g({}, { sleptAt: night, wokeAt: at(2026, 1, 2, 4, 59) }).title, 'Welcome back');
});

test('durations read naturally', () => {
  assert.equal(words.duration(0), 'less than a minute');
  assert.equal(words.duration(59999), 'less than a minute');
  assert.equal(words.duration(60000), '1 min');
  assert.equal(words.duration(45 * 60000), '45 min');
  assert.equal(words.duration(60 * 60000), '1 h');
  assert.equal(words.duration((7 * 60 + 32) * 60000 + 59000), '7 h 32 min');
  assert.equal(words.duration(-5), 'less than a minute');
});

test('a PC with hibernate turned off: every message says it will sleep instead', () => {
  const off = (patch) => idleSnap(Object.assign({ hibernateOff: true }, patch));
  // Picked Hibernate.
  assert.equal(words.warningTitle(off({ ending: 'hibernate', check: { unsaved: false } })), 'Going to sleep in 42s');
  assert.equal(words.warningDetail(off({ ending: 'hibernate', check: { unsaved: false } })), 'Hibernate is off on this PC, so it will sleep instead.');
  assert.equal(words.runningSummary(off({ ending: 'hibernate' })), 'Sleeps at 23:15');
  // Shut down with unsaved work.
  const dirty = off({ check: { unsaved: true, failed: false } });
  assert.equal(words.warningTitle(dirty), 'Going to sleep in 42s');
  assert.equal(words.warningDetail(dirty), 'Something looks unsaved. Hibernate is off on this PC, so it will sleep instead.');
  assert.equal(words.warningDetail(off({ check: { unsaved: true, failed: true } })), 'Could not check for unsaved work, so it will sleep.');
  // Nothing unsaved and Shut down: unchanged.
  assert.equal(words.warningTitle(off({ check: { unsaved: false } })), 'Shutting down in 42s');
  // Goodnight screen.
  const gn = words.goodnight(off({ phase: 'goodnight', finalEnding: 'sleep', noHibernate: true, check: { unsaved: true } }));
  assert.equal(gn.detail, 'Something looks unsaved. Hibernate is off on this PC, so it\'s going to sleep instead…');
  assert.equal(words.goodnight(off({ phase: 'goodnight', ending: 'hibernate', finalEnding: 'sleep', noHibernate: true, check: { unsaved: false } })).detail,
    'Hibernate is off on this PC, so it\'s going to sleep instead…');
  // Idle summary.
  const now = at(2026, 1, 1, 22, 0);
  const base = schema.sanitizeSettings({ ending: 'hibernate' }, now);
  assert.equal(words.idleSummary(base, now, true), 'Sleeps at 22:30');
  assert.equal(words.idleSummary(base, now, false), 'Hibernates at 22:30');
});

test('idle summary', () => {
  const now = at(2026, 1, 1, 22, 0);
  const base = schema.sanitizeSettings({}, now);
  assert.equal(words.idleSummary(base, now), 'Shuts down at 22:30');
  assert.equal(words.idleSummary({ ...base, sel: 'custom', ending: 'sleep' }, now), 'Sleeps at 23:30');
  assert.equal(words.idleSummary({ ...base, mode: 'at', atH: 6, atM: 5, ending: 'hibernate' }, now), 'Hibernates at 06:05');
  assert.equal(words.idleSummary({ ...base, mode: 'done' }, now), '2 quiet minutes, then shut down');
});

test('moon icon darkens', () => {
  const brightness = (ratio) => {
    const p = moonPixels(32, ratio);
    let sum = 0;
    for (let i = 0; i < p.length; i += 4) sum += p[i] * (p[i + 3] / 255);
    return sum;
  };
  assert.equal(moonPixels(32, 1).length, 32 * 32 * 4);
  assert.ok(brightness(1) > brightness(0.5));
  assert.ok(brightness(0.5) > brightness(0));
  assert.equal(moonPixels(32, 1)[3], 0, 'corners are transparent');
  const premultiplied = moonPixels(32, 1, { bgra: true });
  for (let i = 0; i < premultiplied.length; i += 4) {
    assert.ok(Math.max(premultiplied[i], premultiplied[i + 1], premultiplied[i + 2]) <= premultiplied[i + 3]);
  }
  const centre = (16 * 32 + 16) * 4;
  assert.equal(moonPixels(32, 0, { bgra: true })[centre], moonPixels(32, 0)[centre + 2]);
});

test('tray icon: minutes, then seconds, then a moon', () => {
  const at = (remainingMs, ratio = 0.5) => iconFor({ phase: 'running', remainingMs, ratio });
  assert.deepEqual(at(42 * 60000), { text: '42', share: 0.5, tone: 'calm' });
  // Rounded down, like the app's clock: 6:50 left shows 6, not 7.
  assert.deepEqual(at(6 * 60000 + 50000), { text: '6', share: 0.5, tone: 'soon' });
  assert.deepEqual(at(9 * 60000 - 1), { text: '8', share: 0.5, tone: 'soon' });
  assert.equal(at(90000).text, '1', '1:30 left');
  assert.equal(at(60000).text, '60', 'the last minute counts seconds');
  assert.deepEqual(at(40000, 0.1), { text: '40', share: 0.1, tone: 'last' });
  assert.equal(at(1).text, '1');
  assert.equal(at(99 * 60000 + 59000).text, '99');
  assert.equal(at(100 * 60000).text, '1h');
  assert.equal(at(119 * 60000).text, '1h');
  assert.equal(at(120 * 60000).text, '2h');
  assert.equal(at(720 * 60000).text, '12h');
  assert.equal(at(null).text, '..');
  assert.equal(iconFor({ phase: 'idle', ratio: 1 }).text, '');
});

test('tray icon pixels', () => {
  const white = (data) => {
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] === 255 && data[i + 1] === 255 && data[i + 2] === 255) n++;
    return n;
  };
  const spec = { text: '88', share: 0.5, tone: 'calm' };
  assert.equal(drawIcon(spec).length, 16 * 16 * 4);
  assert.equal(drawIcon(spec, { scale: 2 }).length, 32 * 32 * 4);
  assert.equal(white(drawIcon(spec, { scale: 2 })), white(drawIcon(spec)) * 4);
  assert.ok(white(drawIcon(spec)) > white(drawIcon({ ...spec, text: '11' })));
  assert.equal(white(drawIcon({ text: '', share: 0 })), 0);
  assert.equal(drawIcon(spec)[3], 0, 'corner is transparent');
  const pre = drawIcon(spec, { bgra: true });
  for (let i = 0; i < pre.length; i += 4) assert.ok(Math.max(pre[i], pre[i + 1], pre[i + 2]) <= pre[i + 3]);
});

test('tray card is placed next to the icon and stays on screen', () => {
  const size = { width: 280, height: 344 };
  const area = { x: 0, y: 0, width: 1920, height: 1032 };
  assert.deepEqual(placePanel({ x: 1700, y: 1040, width: 24, height: 40 }, area, size), { x: 1572, y: 680 });
  assert.deepEqual(placePanel({ x: 1900, y: 1040, width: 24, height: 40 }, area, size), { x: 1632, y: 680 });
  assert.deepEqual(placePanel(null, area, size), { x: 1632, y: 680 });
  assert.deepEqual(placePanel({ x: 0, y: 0, width: 0, height: 0 }, area, size), { x: 1632, y: 680 });
  const top = placePanel({ x: 900, y: 0, width: 24, height: 40 }, { x: 0, y: 48, width: 1920, height: 1032 }, size);
  assert.equal(top.y, 56);
  const second = placePanel({ x: -40, y: 1040, width: 24, height: 40 }, { x: -1920, y: 0, width: 1920, height: 1032 }, size);
  assert.deepEqual(second, { x: -288, y: 680 });
});

test('tray model', () => {
  assert.equal(trayModel({ phase: 'idle', ratio: 1 }).canSnooze, false);
  const running = trayModel({ phase: 'running', ratio: 0.5, remainingMs: 90000, dryRun: true });
  assert.equal(running.status, '1:30 left');
  assert.match(running.tooltip, /dry run/);
  assert.deepEqual(running.icon, { text: '1', share: 0.5, tone: 'soon' }, '1:30 left shows 1, like the clock');
  assert.equal(trayModel({ phase: 'running', ratio: 1, remainingMs: null, jobName: 'steam' }).status, 'Waiting for steam');
  const ending = trayModel({ phase: 'goodnight', ratio: 0 });
  assert.equal(ending.canCancel, true);
  assert.equal(ending.canSnooze, false);
});

test('a long warning title reads as a clock, the last minute in seconds', () => {
  const snap = (ms) => ({ remainingMs: ms, ending: 'shutdown', check: null, finalEnding: null });
  assert.equal(words.warningTitle(snap(165000)), 'Shutting down in 2:45');
  assert.equal(words.warningTitle(snap(61000)), 'Shutting down in 1:01');
  assert.equal(words.warningTitle(snap(60000)), 'Shutting down in 60s');
  assert.equal(words.warningTitle(snap(1)), 'Shutting down in 1s');
});
