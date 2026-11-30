# Security

## Reporting a problem

Please **don't** open a public issue for a security problem. Use
**Security → Report a vulnerability** on this repository instead, so it can be fixed
before it's public. You'll get an answer as soon as possible.

## What Lights Out can do on your PC

- It runs **Windows' own commands** to shut down, sleep or hibernate:
  `shutdown /s /t 0`, `shutdown /h`, and for sleep a bundled PowerShell script
  (`sleep.ps1`) that asks Windows to suspend.
  Nothing else is run with your rights, and it never asks for admin rights.
- It reads **window titles** to look for unsaved work, and the **list of running
  programs** for "When done". This stays on your PC.
- It sends **nothing over the internet** on its own: no analytics, no account, no automatic update check.
  **Check for updates** in Settings asks GitHub for the latest version number, only when you
  press it. Nothing about your PC is sent, and the links it opens are fixed GitHub pages.

## The phone remote

The phone remote is a small web server on your PC. It is **off until you switch it on**
in Settings.

- It only answers devices on your **local network** (private addresses), and refuses
  requests that name another website (this blocks DNS-rebinding tricks).
- Pairing needs a **one-time code** from the QR code. A code works once and expires
  after **10 minutes**. After 8 wrong codes, pairing is locked for 5 minutes.
- Each phone gets its own random key. Only a **hash** of the key is saved
  (`%APPDATA%\Lights Out\phones.json`), and at most 5 phones can be paired.
  **Forget** in Settings removes them all.
- A phone can only read the timer and start, extend or cancel a **countdown**, or pick
  the scene and ending. It never sees your window titles.
- Requests are small JSON only; anything else is refused.

**Good to know:** the connection on your Wi-Fi is plain HTTP, not encrypted. Use the
phone remote on a home network you trust, and switch it off on public or shared Wi-Fi.
When Windows Firewall asks, allow Lights Out on **private networks** only.

## Supported versions

Only the latest release gets fixes.
