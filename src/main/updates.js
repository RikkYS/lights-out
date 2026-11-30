'use strict';
// "Check for updates" in Settings. Runs only when the button is pressed: one request
// to GitHub for the latest release's version number. Nothing about this PC is sent.

const REPO = 'https://github.com/RikkYS/lights-out';
const LATEST_API = 'https://api.github.com/repos/RikkYS/lights-out/releases/latest';

/** The only pages the app may open in the browser, by name. */
const LINKS = Object.freeze({
  releases: REPO + '/releases/latest',
  changelog: REPO + '/blob/main/CHANGELOG.md',
  repo: REPO
});

/** "v1.2.3" -> [1, 2, 3], or null if it isn't a plain version. */
function parse(version) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(version || '').trim());
  return m ? m.slice(1).map(Number) : null;
}

/** Positive if a is newer than b, negative if older, 0 if the same. */
function compare(a, b) {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return NaN;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/**
 * Asks GitHub for the latest release. Never throws:
 * { state: 'latest' | 'update' | 'error', current, latest? }
 */
async function checkForUpdate({ current, fetch = globalThis.fetch, timeoutMs = 10000 } = {}) {
  try {
    const res = await fetch(LATEST_API, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Lights-Out' },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return { state: 'error', current };
    const data = await res.json();
    const latest = String((data && data.tag_name) || '').replace(/^v/, '');
    const diff = compare(latest, current);
    if (Number.isNaN(diff)) return { state: 'error', current };
    return { state: diff > 0 ? 'update' : 'latest', current, latest };
  } catch {
    return { state: 'error', current };
  }
}

module.exports = { LINKS, LATEST_API, parse, compare, checkForUpdate };
