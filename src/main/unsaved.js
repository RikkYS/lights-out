'use strict';
const { runScript } = require('./powershell.js');
const { judgeWindows } = require('../shared/unsaved-detect.js');

/** Never rejects: any problem reads as "unsaved, check failed". */
async function checkUnsaved({ run = runScript, log = console.warn } = {}) {
  try {
    return judgeWindows(await run('windows', { timeout: 15000 }));
  } catch (e) {
    log('Unsaved-work check failed: ' + e.message);
    return { unsaved: true, failed: true, titles: [] };
  }
}

module.exports = { checkUnsaved };
