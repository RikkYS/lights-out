# Changelog

## 1.1.0

**New**

- A wake-up screen: when your PC comes back, it says "Good morning" (or "Welcome back"
  outside the morning) with a sunrise, and what happened, like "Your PC hibernated at
  23:41 and slept 7 h 32 min."
- Clear messages on PCs where hibernate is turned off: a note when you pick Hibernate,
  and the warning, the unsaved-work message and the wake-up screen all say it will sleep
  instead. Lights Out asks Windows (no admin rights) and sleeps straight away instead of
  trying a hibernate that can't work.

**Fixed**

- It only says the PC went off when it really did. If nothing happened, it says
  "Still awake: your PC didn't hibernate. It's still on."
- The tray icon counts like the clock: 6:50 left shows 6, not 7.
- The hint under Sleep no longer says it may hibernate (sleep really sleeps since 1.0.0).

## 1.0.0 — first release

**Timers**

- Countdown (15, 30, 60 minutes or your own length), At a time, and When done
  (waits for a program to close or go quiet).
- Ends with shut down, sleep or hibernate.
- A warning card and a Windows notification before the end: 30 seconds, 1 minute
  or 3 minutes. +15 minutes or cancel with one click.

**Safety**

- Checks for unsaved work first and hibernates instead if something looks unsaved.
- Shut down never forces programs closed. If hibernate fails it tries sleep, and it
  never falls back to shut down.
- A fresh 60-second warning if the PC was asleep when the timer should have ended.

**Look and sound**

- Four pixel-art scenes (Moon, Cat, Aurora, Rain), each with its own goodnight
  ending and optional sound, and a volume slider.

**Everyday use**

- Lives in the tray, showing the minutes left; a small card to start, extend or cancel.
- Settings: Start with Windows, warning length, animations, phone remote, and About
  with the version and a Check for updates button (only checks when you press it).
- Phone remote: pair with a QR code and control the timer from your phone's browser
  on your home Wi-Fi.
- A one-page installer for your account only (no admin rights), and a portable
  version: one file, no install.
