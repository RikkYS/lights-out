// Validation of everything that crosses a trust boundary: the settings file on
// disk and the messages arriving from the renderer.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./time.js'));
  else (root.LO = root.LO || {}).schema = factory(root.LO.time);
})(globalThis, function (time) {
  'use strict';

  const SCENES = ['moon', 'cat', 'aurora', 'rain'];
  const MODES = ['time', 'at', 'done'];
  const ENDINGS = ['shutdown', 'sleep', 'hibernate'];
  const PRESETS = [15, 30, 60, 'custom'];
  const WARN_SECONDS = [30, 60, 180]; // choices for the warning before the end

  const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  const oneOf = (list) => (v) => list.includes(v);
  const isBool = (v) => typeof v === 'boolean';
  // Process names: printable, no path separators or control characters.
  const isJobName = (v) => typeof v === 'string' && v.length <= 128 && !/[\u0000-\u001f\\/:*?"<>|]/.test(v);

  const RULES = {
    scene: oneOf(SCENES),
    mode: oneOf(MODES),
    sel: oneOf(PRESETS),
    customMinutes: (v) => isInt(v, time.CONSTANTS.CUSTOM_MIN, time.CONSTANTS.CUSTOM_MAX) && v % time.CONSTANTS.CUSTOM_STEP === 0,
    atH: (v) => isInt(v, 0, 23),
    atM: (v) => isInt(v, 0, 59) && v % time.CONSTANTS.AT_MINUTE_STEP === 0,
    ending: oneOf(ENDINGS),
    sound: isBool,
    volume: (v) => isInt(v, 0, 100) && v % 5 === 0,
    motion: oneOf(['auto', 'on', 'off']),
    trayHintShown: isBool,
    warnSeconds: oneOf(WARN_SECONDS),
    startWithWindows: isBool,
    phoneRemote: isBool,
    jobName: isJobName,
    dryRun: isBool
  };

  // Keys the renderer may change. `dryRun` is edited by hand in the file only,
  // so a compromised page can never switch real power actions on.
  const RENDERER_KEYS = Object.keys(RULES).filter((k) => k !== 'dryRun');

  function defaults(now) {
    const at = time.defaultAtTime(now === undefined ? Date.now() : now);
    return {
      scene: 'moon', mode: 'time', sel: 30, customMinutes: 90, atH: at.atH, atM: at.atM,
      ending: 'shutdown', sound: true, volume: 50, motion: 'auto', trayHintShown: false, warnSeconds: 60, startWithWindows: false, phoneRemote: false, jobName: '', dryRun: false
    };
  }

  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

  function pick(input, keys) {
    const out = {};
    if (!isObject(input)) return out;
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(input, key) && RULES[key](input[key])) out[key] = input[key];
    }
    return out;
  }

  /** Full settings object from untrusted file content; bad fields fall back. */
  function sanitizeSettings(input, now) {
    // The jellyfish scene was replaced by the rainy window.
    const source = isObject(input) && input.scene === 'jelly' ? Object.assign({}, input, { scene: 'rain' }) : input;
    return Object.assign(defaults(now), pick(source, Object.keys(RULES)));
  }

  /** Partial update coming from the renderer. */
  function sanitizePatch(input) {
    return pick(input, RENDERER_KEYS);
  }

  /** Validated start request, or null if anything is off. */
  function sanitizeStartRequest(input) {
    if (!isObject(input) || !ENDINGS.includes(input.ending)) return null;
    const ending = input.ending;
    // The warning length travels with the run; anything else means the default.
    const warnMs = (WARN_SECONDS.includes(input.warnSeconds) ? input.warnSeconds : 60) * 1000;
    if (input.mode === 'time') {
      if (!isInt(input.minutes, 1, time.CONSTANTS.CUSTOM_MAX)) return null;
      return { mode: 'time', minutes: input.minutes, ending, warnMs };
    }
    if (input.mode === 'at') {
      if (!RULES.atH(input.atH) || !isInt(input.atM, 0, 59)) return null;
      return { mode: 'at', atH: input.atH, atM: input.atM, ending, warnMs };
    }
    if (input.mode === 'done') {
      if (!isJobName(input.jobName) || input.jobName === '') return null;
      return { mode: 'done', jobName: input.jobName, ending, warnMs };
    }
    return null;
  }

  return { SCENES, MODES, ENDINGS, PRESETS, WARN_SECONDS, defaults, sanitizeSettings, sanitizePatch, sanitizeStartRequest, isJobName };
});
