'use strict';
// Hands the bundled recordings to the window. Only the known files, by scene.
const fs = require('fs');
const path = require('path');
const { SOUNDS } = require('../shared/sounds.js');

const AUDIO_DIR = path.join(__dirname, '..', 'audio');

/** The bytes of a scene's recording, or null if it has none. */
async function loadSound(scene) {
  if (!Object.prototype.hasOwnProperty.call(SOUNDS, scene) || !SOUNDS[scene].file) return null;
  return fs.promises.readFile(path.join(AUDIO_DIR, SOUNDS[scene].file));
}

module.exports = { loadSound, AUDIO_DIR };
