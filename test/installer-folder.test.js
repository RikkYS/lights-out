'use strict';
// The installer's folder rules in build/installer.nsh, compiled with the real NSIS
// and run against throwaway folders: choosing a folder (loPickFolder), checking an
// earlier install before an update (loFolderIsOurs), and what uninstalling removes
// (customRemoveFiles). Nothing is installed or uninstalled. Skipped where NSIS isn't
// available (it comes with electron-builder's cache after the first `npm run dist`).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const nshPath = path.join(root, 'build', 'installer.nsh');

function findMakensis() {
  const cache = path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache');
  if (process.platform !== 'win32' || !fs.existsSync(cache)) return null;
  for (const dir of fs.readdirSync(cache).filter((d) => d.startsWith('nsis-'))) {
    for (const sub of fs.readdirSync(path.join(cache, dir))) {
      const exe = path.join(cache, dir, sub, 'Bin', 'makensis.exe');
      if (fs.existsSync(exe)) return exe;
    }
  }
  return null;
}
const makensis = findMakensis();
const skip = !makensis && 'NSIS not found';

// The app's top-level files, as listed in installer.nsh (loAppEntries).
function appEntries() {
  const nsh = fs.readFileSync(nshPath, 'utf8');
  const block = /!macro loAppEntries M([\s\S]*?)!macroend/.exec(nsh)[1];
  return [...block.matchAll(/!insertmacro \$\{M\} "([^"]+)"/g)].map((m) => m[1])
    .map((n) => n.replace('${APP_EXECUTABLE_FILENAME}', 'Lights Out.exe').replace('${UNINSTALL_FILENAME}', 'Uninstall Lights Out.exe'));
}

/** Compiles a tiny silent program around `body` and runs it. */
function runNsis(tmp, name, body) {
  const script = path.join(tmp, name + '.nsi');
  fs.writeFileSync(script, [
    '!define APP_FILENAME "Lights Out"',
    '!define APP_EXECUTABLE_FILENAME "Lights Out.exe"',
    '!define UNINSTALL_FILENAME "Uninstall Lights Out.exe"',
    'Unicode true',
    '!include LogicLib.nsh',
    '!include FileFunc.nsh',
    '!include "' + nshPath + '"',
    'OutFile "' + path.join(tmp, name + '.exe') + '"',
    'RequestExecutionLevel user',
    'SilentInstall silent',
    'Section',
    ...body,
    'SectionEnd'
  ].join('\r\n'));
  const built = spawnSync(makensis, ['/V2', script], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const ran = spawnSync(path.join(tmp, name + '.exe'), ['/S']);
  assert.equal(ran.status, 0);
}

/** Feeds each line of `inputs` through `macroLines` and returns what it left in $0. */
function eachLine(tmp, name, inputs, macroLines) {
  fs.writeFileSync(path.join(tmp, name + '-in.txt'), inputs.join('\r\n') + '\r\n');
  runNsis(tmp, name, [
    '  FileOpen $R1 "' + path.join(tmp, name + '-in.txt') + '" r',
    '  FileOpen $R2 "' + path.join(tmp, name + '-out.txt') + '" w',
    '  loop:',
    '    FileRead $R1 $0',
    '    StrCmp $0 "" done',
    '    StrCpy $0 $0 -2',
    ...macroLines,
    '    FileWrite $R2 "$0|$\\r$\\n"',
    '    Goto loop',
    '  done:',
    '  FileClose $R1',
    '  FileClose $R2'
  ]);
  return fs.readFileSync(path.join(tmp, name + '-out.txt'), 'latin1').split('\r\n').filter(Boolean).map((l) => l.replace(/\|$/, ''));
}

function withTmp(fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-folder-'));
  const mk = (p, files = []) => {
    fs.mkdirSync(path.join(tmp, p), { recursive: true });
    for (const f of files) {
      fs.mkdirSync(path.dirname(path.join(tmp, p, f)), { recursive: true });
      fs.writeFileSync(path.join(tmp, p, f), 'x');
    }
    return path.join(tmp, p);
  };
  try { return fn(tmp, mk); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

const APP = ['Lights Out.exe', 'Uninstall Lights Out.exe', 'ffmpeg.dll', 'resources.pak', 'resources/app.asar', 'locales/en-US.pak'];

test('installer: never installs straight into a folder with other files in it', { skip }, () => withTmp((tmp, mk) => {
  const cases = [
    // [picked folder, expected install folder ('' = refused)]
    [mk('Desktop\\Lights out', ['photo.jpg']), path.join(tmp, 'Desktop\\Lights out\\Lights Out')],
    [mk('Lights out backup\\photos', ['a.jpg']), path.join(tmp, 'Lights out backup\\photos\\Lights Out')],
    [mk('Games', ['save.dat']), path.join(tmp, 'Games\\Lights Out')],
    [path.join(tmp, 'New\\Lights Out'), path.join(tmp, 'New\\Lights Out')],
    [mk('Empty\\Lights Out'), path.join(tmp, 'Empty\\Lights Out')],
    [mk('Old\\Lights Out', APP), path.join(tmp, 'Old\\Lights Out')],
    // The app plus someone's own file is not "an earlier install".
    [mk('Mixed\\Lights Out', [...APP, 'notes.txt']), path.join(tmp, 'Mixed\\Lights Out\\Lights Out')],
    [mk('Busy', ['notes.txt']) && (mk('Busy\\Lights Out', ['mine.txt']), path.join(tmp, 'Busy')), ''],
    [mk('Full\\Lights Out', ['a.txt']) && (mk('Full\\Lights Out\\Lights Out', ['b.txt']), path.join(tmp, 'Full\\Lights Out')), ''],
    // A folder named "Lights Out" holding only the user's own "resources" folder.
    [mk('Mine\\Lights Out', ['resources/my-work.txt']), path.join(tmp, 'Mine\\Lights Out\\Lights Out')]
  ];
  assert.deepEqual(eachLine(tmp, 'pick', cases.map((c) => c[0]), ['    !insertmacro loPickFolder']), cases.map((c) => c[1]));
  assert.equal(fs.existsSync(path.join(tmp, 'Desktop\\Lights out\\photo.jpg')), true, 'nobody\'s files were touched');
}));

test('installer: an earlier install with other files in its folder stops the update', { skip }, () => withTmp((tmp, mk) => {
  const cases = [
    [mk('Clean\\Lights Out', APP), '1'],
    [path.join(tmp, 'Gone\\Lights Out'), '1'],
    [mk('EmptyOld\\Lights Out'), '1'],
    // Partly removed earlier install: the uninstaller is still there.
    [mk('Partial\\Lights Out', ['Uninstall Lights Out.exe', 'resources/app.asar']), '1'],
    [mk('Shared', [...APP, 'Holiday.jpg']), '0'],
    [mk('Desktop', ['Lights Out.exe', 'report.docx']), '0'],
    // Someone's own folders that only share the app's folder names.
    [mk('Work', ['resources/my-work.txt']), '0'],
    [mk('Lang', ['locales/notes.txt', 'ffmpeg.dll']), '0']
  ];
  const got = eachLine(tmp, 'old', cases.map((c) => c[0]), ['    !insertmacro loFolderIsOurs $0 $1', '    StrCpy $0 $1']);
  assert.deepEqual(got, cases.map((c) => c[1]));
  // customInit runs this on the folder Windows has on record, before the old uninstaller.
  const nsh = fs.readFileSync(nshPath, 'utf8');
  assert.match(nsh, /!macro customInit[\s\S]*?ReadRegStr \$R0 HKCU "\$\{INSTALL_REGISTRY_KEY\}" InstallLocation[\s\S]*?loFolderIsOurs \$R0 \$R1[\s\S]*?Quit[\s\S]*?!macroend/);
}));

test('uninstaller: removes only the app\'s own files, never the user\'s', { skip }, () => withTmp((tmp, mk) => {
  const shared = mk('Shared', [...APP, 'Holiday.jpg', 'Notes/todo.txt']);
  const own = mk('Own\\Lights Out', APP);
  for (const dir of [shared, own]) {
    runNsis(tmp, 'remove-' + path.basename(path.dirname(dir)), ['  StrCpy $INSTDIR "' + dir + '"', '  !insertmacro customRemoveFiles']);
  }
  assert.deepEqual(fs.readdirSync(shared).sort(), ['Holiday.jpg', 'Notes']);
  assert.equal(fs.existsSync(path.join(shared, 'Notes', 'todo.txt')), true);
  assert.equal(fs.existsSync(own), false, 'its own folder goes once it is empty');
}));

test('installer: the list of app files matches a real build', { skip: !fs.existsSync(path.join(root, 'dist', 'win-unpacked')) && 'no build yet' }, () => {
  const built = fs.readdirSync(path.join(root, 'dist', 'win-unpacked'));
  const listed = new Set(appEntries());
  const missing = built.filter((f) => !listed.has(f));
  assert.deepEqual(missing, [], 'add these to loAppEntries in build/installer.nsh');
});

test('installer: the old "path contains Lights Out" check is gone', () => {
  const nsh = fs.readFileSync(nshPath, 'utf8');
  assert.doesNotMatch(nsh, /StrContains/);
  assert.match(nsh, /Function loChange[\s\S]*?!insertmacro loPickFolder[\s\S]*?FunctionEnd/);
});
