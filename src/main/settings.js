'use strict';
// Settings JSON in the app data folder. A damaged file never stops the app.
const fs = require('fs');
const path = require('path');
const schema = require('../shared/settings-schema.js');

const VERSION = 2;

function createSettingsStore(file, { log = console.warn } = {}) {
  let raw = {};
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('not an object');
  } catch (e) {
    if (e.code !== 'ENOENT') {
      log('Settings file unreadable, using defaults: ' + e.message);
      try { fs.copyFileSync(file, file + '.bad'); } catch { /* nothing to keep */ }
    }
    raw = {};
  }

  let settings = schema.sanitizeSettings(raw);

  function save() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const data = Object.assign({ version: VERSION }, settings);
      fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2));
      fs.renameSync(file + '.tmp', file);
      return true;
    } catch (e) {
      log('Could not save settings: ' + e.message);
      return false;
    }
  }

  return {
    get: () => Object.assign({}, settings),
    update(patch) {
      settings = Object.assign({}, settings, schema.sanitizePatch(patch));
      save();
      return Object.assign({}, settings);
    }
  };
}

module.exports = { createSettingsStore };
