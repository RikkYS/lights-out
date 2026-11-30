'use strict';
// Runs one of the bundled PowerShell scripts. The command line is always fixed;
// any input goes through environment variables.
const childProcess = require('child_process');
const path = require('path');

const SCRIPTS = ['windows', 'processes', 'sleep', 'powercaps'];

function scriptPath(name) {
  if (!SCRIPTS.includes(name)) throw new Error('Unknown script: ' + name);
  // PowerShell cannot read inside app.asar; these files are unpacked.
  return path.join(__dirname, 'scripts', name + '.ps1').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
}

function runScript(name, { env = {}, timeout = 12000, execFile = childProcess.execFile } = {}) {
  const root = process.env.SystemRoot || 'C:\\Windows';
  const exe = root + '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath(name)];
  const options = {
    timeout,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
    encoding: 'utf8',
    env: Object.assign({}, process.env, env)
  };
  return new Promise((resolve, reject) => {
    execFile(exe, args, options, (error, stdout) => {
      if (error) return reject(error);
      try {
        resolve(JSON.parse(String(stdout).replace(/^\uFEFF/, '').trim()));
      } catch {
        reject(new Error('Script ' + name + ' returned unreadable output'));
      }
    });
  });
}

module.exports = { runScript, scriptPath, SCRIPTS };
