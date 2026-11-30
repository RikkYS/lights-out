// Which program and fixed arguments perform each ending, and whether we are in
// dry-run mode. Nothing here is ever built from user input.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.LO = root.LO || {}).power = factory();
})(globalThis, function () {
  'use strict';

  const COMMANDS = Object.freeze({
    shutdown: Object.freeze({ exe: 'shutdown.exe', args: Object.freeze(['/s', '/t', '0']) }),
    hibernate: Object.freeze({ exe: 'shutdown.exe', args: Object.freeze(['/h']) }),
    // Sleep runs the bundled sleep.ps1 (path added by the main process): it really
    // sleeps and reports failure, unlike rundll32 powrprof.dll,SetSuspendState.
    sleep: Object.freeze({ exe: 'WindowsPowerShell\\v1.0\\powershell.exe', args: Object.freeze(['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File']), script: 'sleep' })
  });

  function commandFor(action, systemRoot) {
    if (!Object.prototype.hasOwnProperty.call(COMMANDS, action)) throw new Error('Unknown power action: ' + action);
    const c = COMMANDS[action];
    const root = String(systemRoot || 'C:\\Windows').replace(/[\\/]+$/, '');
    const command = { file: root + '\\System32\\' + c.exe, args: c.args.slice() };
    if (c.script) command.script = c.script; // a bundled script, run with -File
    return command;
  }

  /**
   * Dry run: LIGHTS_OUT_DRY_RUN (1/0) wins; otherwise the settings file can
   * force it on; otherwise it is on for every unpackaged (dev) run.
   */
  function resolveDryRun({ env, settingsDryRun, isPackaged }) {
    const v = String((env && env.LIGHTS_OUT_DRY_RUN) || '').trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(v)) return true;
    if (['0', 'false', 'no', 'off'].includes(v)) return false;
    if (settingsDryRun === true) return true;
    return !isPackaged;
  }

  return { COMMANDS, commandFor, resolveDryRun };
});
