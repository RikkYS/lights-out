# Contributing

Thanks for helping! Bug reports, ideas and pull requests are all welcome.

## Run it

You need [Node.js](https://nodejs.org) 22 or newer, on Windows.

```powershell
npm install
npm start
```

`npm start` runs in **dry run**: a yellow DRY RUN label shows, and shut down, sleep
and hibernate are only written to the log. Your PC stays on.

## Before a pull request

```powershell
npm test           # unit tests
npm run test:ui    # browser tests (takes longer)
```

- Keep changes small and focused, and explain what they change for the person using
  the app.
- Add or update a test for what you changed.
- Never make the app shut down without the warning, or turn off dry run in development.

## Layout

```
src/main/       Electron main process, tray, phone remote, Windows helpers
src/shared/     Pure logic: timer, settings, wording, detection (no Electron)
src/renderer/   The window: HTML, CSS, scenes, sound
src/remote/     The phone page
build/          Installer pages
test/           Unit tests; test/ui/ browser tests
```

What has been tested on a real PC is in [TESTING.md](TESTING.md).
