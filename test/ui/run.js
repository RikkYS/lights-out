'use strict';
// `npm run test:ui`: the UI tests, then fresh screenshots.
const { spawnSync } = require('child_process');
const path = require('path');

for (const args of [['--test', path.join(__dirname, 'ui.test.js')], [path.join(__dirname, 'screenshots.js')]]) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status || 1);
}
