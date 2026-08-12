# Contributing to MapPhoto

Thanks for your interest in improving MapPhoto! 🎉

## Getting set up

```bash
git clone https://github.com/HdyT92/mapPhoto.git
cd mapPhoto
npm install
npm start
```

This launches the app with Electron directly from source — no build step
needed while developing.

## Project layout

```
src/
  main/       Electron main process: dialogs, folder scanning, EXIF/GPS
              extraction, the sandboxed mapphoto:// photo protocol.
  preload/    contextBridge API exposed to the renderer (the only bridge
              between the UI and the filesystem).
  renderer/   The UI: Leaflet map, sidebar, drag & drop.
```

## Making changes

1. Fork the repo and create a branch off `main`.
2. Make your changes. Keep the renderer sandboxed — it should never gain
   direct Node.js/filesystem access; add new capabilities through an
   `ipcMain.handle` in `src/main/main.js` and expose them via
   `src/preload/preload.js` instead.
3. Test the app locally with `npm start`, including packaging it with
   `npm run dist:win` (or `npm run pack` for an unpacked build) if your
   change touches packaging.
4. Open a pull request describing what changed and why. Screenshots/GIFs
   are appreciated for UI changes.

## Reporting bugs / requesting features

Please open a GitHub issue. For bugs, include your OS version, the app
version, and steps to reproduce. For photos that fail to geotag, note the
camera/phone/app that produced the file if you can — EXIF quirks vary a lot
between devices.

## Code style

Plain, dependency-light JavaScript (no build/transpile step) — please keep
new code consistent with that rather than introducing a bundler or
TypeScript toolchain unless discussed in an issue first.
