// Heuristics for "does this window title look like unsaved work?"
// False positives are cheap (the PC hibernates instead of shutting down).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.LO = root.LO || {}).unsaved = factory();
})(globalThis, function () {
  'use strict';

  // Never-saved Office documents keep their default name in the title, in English
  // and common other languages (Dokument1, Documento1, Libro1, Classeur1, Mappe1...).
  const OFFICE_DEFAULT = /^(document\d*|dokument\d*|documento\d*|book\d+|libro\d+|classeur\d+|mappe\d+|pasta\d+|map\d+|zeszyt\d+|presentation\d+|pr[ée]sentation\d+|presentaci[óo]n\d+|presentazione\d+|apresenta[çc][ãa]o\d+|pr[äa]sentation\d+|drawing\d+)(\.\w+)?(\s+\[[^\]]*\]|\s+\([^)]*\))*\s+[-–—]\s+(microsoft\s+)?(word|excel|powerpoint|visio)\b/i;
  const OFFICE_APP = /[-–—]\s+(microsoft\s+)?(word|excel|powerpoint|visio)\b/i;
  // Never-saved files in many apps: "Untitled - Paint", "Untitled-1 - Krita".
  const UNTITLED = /^untitled(?:[-\s]?\d+)?(\.\w+)?\s+[-–—]\s+\S/i;
  const OFFICE_MARKER = /\b(unsaved|autorecovered|auto-recovered|recovered)\b/i;

  function looksUnsaved(title) {
    if (typeof title !== 'string') return false;
    const t = title.trim();
    if (!t) return false;
    if (t.startsWith('*') || t.endsWith('*')) return true; // Notepad, Notepad++
    if (t.includes('●')) return true; // VS Code and friends
    if (/\S\*\s+[-–—]\s+\S/.test(t)) return true; // "file.txt* - Editor"
    if (OFFICE_DEFAULT.test(t)) return true;
    // Notepad marks real edits with "*", so its blank "Untitled - Notepad" is fine.
    if (UNTITLED.test(t) && !/[-–—]\s+notepad$/i.test(t)) return true;
    if (OFFICE_APP.test(t) && OFFICE_MARKER.test(t)) return true;
    return false;
  }

  /**
   * Turn the window list into a verdict. Anything unexpected is a failure,
   * and a failure counts as unsaved.
   */
  function judgeWindows(windows) {
    const failed = { unsaved: true, failed: true, titles: [] };
    // A real desktop always has at least one titled window.
    if (!Array.isArray(windows) || windows.length === 0) return failed;
    if (!windows.every((w) => w && typeof w.title === 'string')) return failed;
    const titles = windows.map((w) => w.title).filter(looksUnsaved);
    return { unsaved: titles.length > 0, failed: false, titles };
  }

  return { looksUnsaved, judgeWindows };
});
