# Real-world test checklist

These tests need a real PC and a real phone. Everything else is covered by
`npm test`, `npm run test:ui` and the dry-run checks.

- [x] = checked for 1.0.0 (the built app in dry run, or with a real mouse)
- [~] = partly checked; what's left is written next to it
- [ ] = still to check before a release

Use the **built app** (installed, or `npm run dist:folder`). It is **not**
in dry run, so it really turns the PC off. Check that there is **no yellow DRY RUN
label** in the title bar.

**Quick trigger:** the shortest countdown is 15 minutes. For a fast test, pick
**When done → Notepad** (or Calculator), press Start, then close that program. You
get the 1-minute warning, then Goodnight, then the action.

## Before you start

- [ ] Save and close everything you care about.
- [ ] Laptop: plug it in.
- [ ] Have your phone nearby, on the same Wi-Fi as the PC.
- [ ] Keep this list on your phone or on paper (the PC turns off).

Note: when hibernation is on in Windows, Windows may **hibernate when you pick
Sleep**. That is Windows, not a bug. Write down which one happened.

## 1. Tray, sound and screen (nothing turns off)

- [x] **Tray click:** real mouse click on the tray icon. The card opened; 15 min was
      started from it and cancelled, and the main window followed. *Found and
      fixed:* from Windows' hidden-icons (^) panel the card opened behind that panel.
      It now opens in front, and the first click on it works (checked twice).
- [ ] **Tray double-click:** double-click the tray icon. The app opens.
- [ ] **Tray right-click:** right-click the tray icon. The menu opens, and each item works.
- [ ] **Sounds:** start a timer in each scene and listen. Do they loop without a click
      or gap? Do the volume slider and the speaker (mute) button work? Cancel each time.
- [~] **Scaling:** the app's layout was checked at 125 % and 150 % (nothing cut off,
      Settings fits). *Left:* set Windows to 150 % once and check nothing looks blurry.

## 2. Warning without turning off

- [x] **+15 min** at the warning: the timer went to 16 minutes, no power command,
      then Cancel worked.
- [x] **Keep my PC on** on Goodnight: back to the app, no power command.

## 3. Phone remote

- [x] **Switch it on:** the QR code and address show, and the Windows Firewall
      question was answered with **Private networks** only.
- [ ] **Scan the QR code with your real phone.** It shows "Connected" and the scene.
      (Pairing was checked with a phone-sized browser on the PC; this checks Wi-Fi.)
- [x] **Start, +15 min, Cancel** from the phone page: the PC followed each one.
- [x] **Change the scene and ending** from the phone: the PC saved them.
- [ ] **Add the page to the phone home screen** and open it from there.
- [x] **Switch Phone remote off** on the PC: the phone said "Can't reach your PC".

## 4. Sleep and hibernate (the PC turns off, then you wake it)

- [ ] **Sleep:** quick trigger → **Sleep**. Expect the warning, Goodnight, then sleep
      (or hibernate). Wake the PC: the app shows the timer finished, nothing else happens.
- [ ] **Hibernate:** quick trigger → **Hibernate**. Wake it with the power button.
      Your windows are back, and the app is idle.
- [ ] **From the phone:** start a 15 min countdown → **Sleep** from the phone and wait.
      The phone shows "Can't reach your PC" while it sleeps.
- [ ] **Missed end:** start a **15 min** countdown, put the PC to sleep yourself
      (Start → Power → Sleep), and wake it after more than 15 minutes. You should get
      a **new 60-second warning**, not an instant shut down.

## 5. Other timers

- [x] **At a time:** set to the next 5-minute mark → Sleep. The warning came 60 s
      before, Goodnight came at exactly the set time, and sleep was run once (dry run).
- [x] **When done (program closes):** the program closed → 1-minute warning →
      Goodnight → sleep run once (dry run, with a test program).
- [x] **When done (program goes quiet):** quiet → busy again (the wait started over)
      → quiet 2 minutes → warning → shut down run once (dry run, test program).

## 6. Unsaved work, then a real shut down (do this last)

- [~] **Unsaved check:** with a window titled like unsaved Notepad
      (`*shopping list.txt - Notepad`), Shut down became **hibernate instead** (dry
      run). *Left (important):* do it with real Notepad. Type something, don't save,
      quick trigger with another program → **Shut down**. Windows 11 Notepad may not
      put `*` in the window title, and then the app can't see it.
- [ ] **Real shut down:** close everything. Quick trigger → **Shut down**. The PC
      shuts down. If Windows shows "these apps are preventing shut down", write them down.
- [ ] **Turn the PC on.** Lights Out should not do anything by itself.

## 7. Installer and Start with Windows (another day is fine)

- [x] **Install:** fresh install, two updates over it, the confirm, installing and
      "All set" pages, the desktop shortcut, and the Start with Windows note were all
      checked with a real install for one user.
- [ ] **Task Manager → Startup apps** after installing with Start with Windows
      ticked: Lights Out is listed and enabled.
- [ ] **Restart the PC.** Lights Out starts hidden in the tray (no window).
- [ ] **Switch Start with Windows off** in Settings. It is gone from Startup apps.
- [x] **Uninstall:** the program, its Start menu and desktop shortcuts and its
      registry entry were removed; your settings were kept. (Run from its own
      uninstaller, which is what Settings → Apps runs.)

## Earlier real-app checks (dry run, Windows 11, two monitors)

Window and fonts, saved settings, the program list, scene sound playing, close to
tray, tray menu actions (triggered from a script), the warning notification, the
unsaved check, Goodnight on both screens, "Keep my PC on", opening the app twice,
and quit. The sounds and the tray card were checked again after later changes.

"When done" was tested with a test program in three runs: the program closes
(1-minute warning, then Goodnight), it goes quiet (2 minutes, and the wait starts
over when it gets busy again), and +15 min / Cancel during the warning. Scenes,
Start, the volume slider and the Animations switch were checked in the built app.

## If something goes wrong

Write down the test, what you expected, what happened, and a photo of the screen if
you can. That's enough to find the problem.
