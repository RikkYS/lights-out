'use strict';
const childProcess = require('child_process');
const { commandFor } = require('../shared/power-commands.js');
const { scriptPath } = require('./powershell.js');

// Sleep only returns once the PC wakes up again, which may be many hours later.
const SLEEP_TIMEOUT_MS = 24 * 60 * 60 * 1000;

/** Perform (or, in dry run, only log) shutdown / sleep / hibernate. */
function runPower(action, { dryRun, execFile = childProcess.execFile, log = console.log } = {}) {
  let command;
  try {
    command = commandFor(action, process.env.SystemRoot);
    if (command.script) command.args.push(scriptPath(command.script));
  } catch (e) {
    return Promise.reject(e);
  }
  // Only an explicit `false` runs for real.
  if (dryRun !== false) {
    log('[DRY RUN] would run: ' + command.file + ' ' + command.args.join(' '));
    return Promise.resolve({ dryRun: true });
  }
  log('Running: ' + command.file + ' ' + command.args.join(' '));
  const options = command.script ? { windowsHide: true, timeout: SLEEP_TIMEOUT_MS, encoding: 'utf8' } : { windowsHide: true };
  return new Promise((resolve, reject) => {
    execFile(command.file, command.args, options, (error, stdout, stderr) => {
      if (error) return reject(new Error(String(stderr || '').trim() || error.message));
      if (command.script) {
        // The script says whether Windows agreed; anything else counts as a failure.
        let reply = null;
        try { reply = JSON.parse(String(stdout).replace(/^\uFEFF/, '').trim()); } catch { /* below */ }
        if (!reply || reply.ok !== true) return reject(new Error((reply && reply.error) || 'Windows did not go to sleep.'));
      }
      resolve({ dryRun: false });
    });
  });
}

module.exports = { runPower };
