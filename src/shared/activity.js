// Process activity: group the raw per-process readings by program name, rank the
// busiest ones, and decide whether a watched program is quiet.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.LO = root.LO || {}).activity = factory();
})(globalThis, function () {
  'use strict';

  // Quiet = under 5 % of one core AND under 100 KB/s of disk + network I/O.
  const IDLE_CPU = 5;
  const IDLE_BYTES = 100 * 1024;

  const HIDDEN = new Set([
    '_total', 'idle', 'system', 'registry', 'memory compression', 'secure system', 'smss', 'csrss',
    'wininit', 'winlogon', 'services', 'lsass', 'lsaiso', 'svchost', 'dwm', 'fontdrvhost', 'conhost',
    'wmiprvse', 'sihost', 'taskhostw', 'runtimebroker', 'searchhost', 'searchindexer', 'ctfmon',
    'spoolsv', 'audiodg', 'powershell', 'lights out', 'lightsout', 'electron', 'msmpeng', 'dllhost',
    'ntoskrnl', 'shellexperiencehost', 'startmenuexperiencehost', 'textinputhost', 'nissrv',
    'securityhealthservice', 'applicationframehost'
  ]);

  const baseName = (name) => String(name).replace(/#\d+$/, '').trim();

  /** [{name, cpu, io}] per process -> one entry per program name. */
  function group(rows) {
    const map = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row || typeof row.name !== 'string') continue;
      const name = baseName(row.name);
      if (!name) continue;
      const key = name.toLowerCase();
      const entry = map.get(key) || { name, cpu: 0, io: 0, readable: false, hidden: false };
      if (row.unreadable) entry.hidden = true; // at least one copy can't be measured
      else entry.readable = true;
      entry.cpu += Number(row.cpu) || 0;
      entry.io += Number(row.io) || 0;
      map.set(key, entry);
    }
    return map;
  }

  function describe(entry) {
    const parts = [];
    if (entry.io >= 1024 * 1024) parts.push((entry.io / 1048576).toFixed(1) + ' MB/s');
    else if (entry.io >= 1024) parts.push(Math.round(entry.io / 1024) + ' KB/s');
    parts.push('CPU ' + Math.round(entry.cpu) + '%');
    return parts.reverse().join(' · ');
  }

  /** The busiest programs, CPU and I/O weighted together. */
  function topProcesses(rows, { cores = 1, limit = 8 } = {}) {
    const score = (e) => e.cpu / Math.max(1, cores) + e.io / (1024 * 1024) * 5;
    return Array.from(group(rows).values())
      .filter((e) => e.readable && !HIDDEN.has(e.name.toLowerCase()))
      .sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name))
      .slice(0, limit)
      .map((e) => {
        // Show CPU as share of the whole machine, like Task Manager.
        const shown = { name: e.name, cpu: e.cpu / Math.max(1, cores), io: e.io };
        return { name: e.name, detail: describe(shown) };
      });
  }

  /** One sample of a watched program. */
  function sampleOf(rows, name) {
    const map = group(rows);
    // A real reading always contains many processes; nothing means it failed.
    if (map.size === 0) return { ok: false };
    const entry = map.get(String(name).toLowerCase());
    if (!entry) return { ok: true, running: false, idle: true };
    // Running but not (fully) measurable, e.g. a copy runs as administrator: the
    // part we can't see may be the busy one, so never call it quiet.
    if (entry.hidden) return { ok: true, running: true, idle: false };
    return { ok: true, running: true, idle: entry.cpu < IDLE_CPU && entry.io < IDLE_BYTES };
  }

  return { IDLE_CPU, IDLE_BYTES, group, topProcesses, sampleOf };
});
