<p align="center">
  <img src="docs/hero.png" alt="Lights Out: fall asleep, your PC turns itself off">
</p>

<h3 align="center">The sleep timer for Windows that looks out for your work.</h3>

<p align="center">
  <a href="../../releases/latest"><b>⬇ Download for Windows</b></a> &nbsp;·&nbsp; free &nbsp;·&nbsp; no account &nbsp;·&nbsp; no admin rights
</p>

<p align="center">
  <sub>✨ <b>New in 1.1:</b> a Good morning screen when your PC wakes up, and clear messages on PCs where hibernate is off · <a href="../../releases/latest">What's new</a></sub>
</p>

<p align="center">
  <a href="../../actions/workflows/test.yml"><img src="https://github.com/RikkYS/lights-out/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
</p>

## Get started in 3 steps

1. Download **Lights-Out-Setup** from [Releases](../../releases/latest) and run it. No install wanted? Get **Lights-Out-Portable** instead and just open it.
2. Pick a timer: **15, 30, 60 minutes**, a **clock time**, or **when a program is done**.
3. Go to sleep. You get a warning first, then your PC shuts down, sleeps or hibernates.

<p align="center">
  <img src="docs/goodnight-desktop.png" alt="A film ends while Lights Out counts down by the taskbar, then the whole screen fades to Goodnight and the PC turns off">
  <br>
  <sub>The film ends, the warning comes, and the whole screen says Goodnight before the PC turns off.</sub>
</p>

## What you get

<p align="center">
  <img src="docs/card-timers.png" width="400" alt="Three ways to time it: a countdown, a clock time, or when a program is done">
  <img src="docs/card-safety.png" width="400" alt="Looks out for your work: if something looks unsaved it hibernates instead">
</p>
<p align="center">
  <img src="docs/card-scenes.png" width="400" alt="Four calm scenes: pixel art, each with its own sound and goodnight ending">
  <img src="docs/card-tray.png" width="400" alt="Lives in your tray: start, +15 min or cancel by the clock">
</p>

## Your phone is the remote

Already in bed? Start, extend or cancel the timer from your phone's browser. It's off until you switch it on.

<p align="center">
  <img src="docs/phone.png" alt="Pair once: on the PC, Settings shows a QR code; on the phone, the same scene and timer with +15 min and Cancel">
</p>

## What "When done" works with

<p align="center">
  <img src="docs/whendone.png" alt="When done waits for a program to close or go quiet for 2 minutes. Works great: game downloads, video exports, installers and backups, a film in a video player. Use a countdown instead for music like Spotify, videos in a browser, games left at the menu and Windows Update.">
</p>

<details>
<summary><b>More pictures</b>: the three timers, four scenes, the wake-up screen, settings and the installer</summary>
<br>
<img src="docs/timers.png" alt="Three timers">
<img src="docs/scenes.png" alt="Four scenes">
<img src="docs/wake.png" alt="Good morning: the wake-up screen says when your PC went off and how long it slept">
<img src="docs/settings.png" alt="Settings">
<img src="docs/installer.png" alt="The installer">
</details>

## Questions

- **Is it free?** Yes, and open source (MIT).
- **Does it collect any data?** No. No analytics and no account. It only goes online when you press **Check for updates** in Settings, to ask GitHub for the latest version number.
- **What do I need?** Windows 10 or 11 (64-bit). About 320 MB of disk space.
- **Is it safe?** The downloads were scanned on VirusTotal, and no antivirus flagged them: [1.1.0 portable](https://www.virustotal.com/gui/file/55fa5dcc581edb48b91c1d7036ee99fc38368d275e67ba1873f987d305777c45) · 1.0.0 [installer](https://www.virustotal.com/gui/file/88e9ce8fd92fc1892721991a2ab4cfcd72633ab365247f6e3e8371608ff48737) and [portable](https://www.virustotal.com/gui/file/9c53cac3776955d2b0956fd29633910820e3a353b611a64407bb8f8f1c5039f7). The code is open for anyone to read.
- **Installer or portable?** The installer adds Start menu shortcuts and an uninstaller. The portable is one file you can run from anywhere, even a USB stick; it takes a few seconds longer to open. Both keep their settings in `%APPDATA%\Lights Out`. To remove it: Windows Settings → Apps → Lights Out → Uninstall, or for the portable, delete the file.
- **Hibernate doesn't work?** Some PCs have it turned off. Lights Out then sleeps instead and says so. To turn hibernate on, run `powercfg /hibernate on` in PowerShell as administrator.
- **"Windows protected your PC"?** The app isn't code-signed yet. Click **More info → Run anyway**.
- **Can it lose my work?** It tries hard not to. It looks for unsaved work in window titles and hibernates instead if it finds any (or sleeps, if hibernate is off on your PC), and shut down never forces programs closed. But some apps don't show unsaved changes in their title (an already-saved Word file you've edited, for example), so save anything important first.
- **Does the phone remote work away from home?** No. Your phone has to be on the same Wi-Fi as the PC. It works on iPhone and Android, in the browser.
- **Found a bug or have an idea?** [Open an issue](../../issues/new/choose). Security problems: please see [SECURITY.md](SECURITY.md).

<details>
<summary><b>For developers</b></summary>
<br>
<pre><code>npm install
npm start          # dry run: nothing really turns off
npm test
npm run dist       # builds the installer and the portable version
</code></pre>
<p>Node.js 22 or newer. See <a href="CONTRIBUTING.md">CONTRIBUTING.md</a>, <a href="CHANGELOG.md">CHANGELOG.md</a> and the release tests in <a href="TESTING.md">TESTING.md</a>.</p>
</details>

---

<sub>MIT licence. The sounds and fonts keep their own licences, see <a href="src/audio/CREDITS.md">credits</a>.</sub>
