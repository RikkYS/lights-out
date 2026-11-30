'use strict';
const childProcess = require('child_process');
const { commandFor } = require('../shared/power-commands.js');

/** Perform (or, in dry run, only log) shutdown / sleep / hibernate. */
function runPower(action, { dryRun, execFile = childProcess.execFile, log = console.log } = {}) {
  let command;
  try {
    command = commandFor(action, process.env.SystemRoot);
  } catch (e) {
    return Promise.reject(e);
  }
  // Only an explicit `false` runs for real.
  if (dryRun !== false) {
    log('[DRY RUN] would run: ' + command.file + ' ' + command.args.join(' '));
    return Promise.resolve({ dryRun: true });
  }
  log('Running: ' + command.file + ' ' + command.args.join(' '));
  return new Promise((resolve, reject) => {
    execFile(command.file, command.args, { windowsHide: true }, (error, stdout, stderr) => {
      if (error) return reject(new Error(String(stderr || '').trim() || error.message));
      resolve({ dryRun: false });
    });
  });
}

module.exports = { runPower };
