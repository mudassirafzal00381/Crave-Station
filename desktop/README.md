# Silent printing on the PC with the thermal printer

The web app prints kitchen tickets (KOT, CANCEL, DUPLICATE) and receipts. A normal
browser asks before every print. Two ways to print without a question:

## A. Microsoft Edge with a special shortcut (nothing to install)

1. In Windows, make the kitchen printer the **default printer** and switch off
   "Let Windows manage my default printer".
2. Make a shortcut on the desktop with this target (one line):

   `"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --kiosk-printing --user-data-dir="C:\CraveStationPOS" --app=https://crave-station.vercel.app`

3. Start the app **only** with this shortcut, sign in, open
   Kitchen > Paper tickets and tick "This PC prints the kitchen tickets".

Limits: everything goes to the default printer, and the app cannot see that a
printer is off or out of paper (the ticket counts as printed).

## B. The Crave Station desktop program (this folder)

A window with the web app and two extra abilities: list the printers, print on
the chosen one. It reports a missing printer, and each station can have its own
printer. It has no database, no server and no access to files.

```
cd desktop
npm install
npm start          # run it
npm run dist       # make an installer in desktop/dist
```

`npm start -- --url=http://localhost:5173` opens a test version.

**Windows may block it.** The program is not signed. PCs with Smart App Control
or an Application Control policy refuse unsigned programs (Electron 45 was
refused on the development PC on 2026-12-12; the code was run with Electron 33).
Do not switch this protection off: use way A, or buy a code-signing certificate
and sign the installer.

## Rules

- Tick "This PC prints the kitchen tickets" at one PC only, or give each station
  its own PC.
- A ticket that did not print is tried again every minute for two hours, and the
  cashier sees a red message meanwhile (way B).
