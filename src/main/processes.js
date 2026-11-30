'use strict';
const { runScript } = require('./powershell.js');
const activity = require('../shared/activity.js');

async function readProcesses(run) {
  const data = await run('processes', { timeout: 12000 });
  if (!data || !Array.isArray(data.rows) || data.rows.length === 0) throw new Error('No process data');
  return data;
}

/** Busiest programs for the "When done" picker. Rejects if it cannot read. */
async function listBusy({ run = runScript } = {}) {
  const data = await readProcesses(run);
  return activity.topProcesses(data.rows, { cores: data.cores });
}

/** One reading of the watched program; { ok: false } if it cannot be read. */
async function sampleJob(name, { run = runScript, log = console.warn } = {}) {
  try {
    const data = await readProcesses(run);
    return activity.sampleOf(data.rows, name);
  } catch (e) {
    log('Could not read processes: ' + e.message);
    return { ok: false };
  }
}

module.exports = { listBusy, sampleJob };
