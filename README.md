# MapPhoto 🗺️📷

**MapPhoto** is a free, open-source Windows desktop app that turns your photo
collection into a travel map. Point it at your photos (or a whole folder),
and any picture with GPS location data embedded in its EXIF metadata is
dropped onto an interactive world map — right where it was taken. Zoom and
pan to relive a trip, browse your whole photo archive geographically, or
just see everywhere you've ever taken a picture.

Everything runs locally: your photos are read from disk and never leave
your machine.

## Features

- 🌍 **Interactive world map** (pan/zoom) built on [Leaflet](https://leafletjs.com/)
  and OpenStreetMap tiles.
- 📍 **Automatic geotagging** — reads GPS EXIF data from JPEG, TIFF, HEIC/HEIF,
  PNG and WebP photos.
- 📂 **Open individual photos or scan an entire folder** (recursively) for
  geotagged images.
- 🖱️ **Drag & drop** photos straight onto the map.
- 🧭 **Marker clustering** so busy areas (like a city you visited for a week)
  stay readable instead of turning into a pile of overlapping pins.
- 🖼️ **Photo popups** — click a marker to see a thumbnail, capture date, and
  coordinates, or jump straight to the file in Explorer.
- 📋 **Sidebar list** of every loaded photo, split into "on the map" and
  "no location data", so photos without GPS tags aren't just silently
  dropped.
- 🔒 **Local-first & sandboxed** — the app only ever reads files you
  explicitly opened or dropped in; nothing is uploaded anywhere.

## Screenshots

_Coming soon — contributions with screenshots/GIFs of the app in action are
very welcome!_

## Installing

Grab the latest Windows installer (`MapPhoto-x.y.z-x64-setup.exe`) or the
portable `.exe` from the [Releases](https://github.com/HdyT92/mapPhoto/releases)
page. No admin rights are required for the portable build.

## Running from source

Requires [Node.js](https://nodejs.org/) 18+.

```bash
git clone https://github.com/HdyT92/mapPhoto.git
cd mapPhoto
npm install
npm start
```

## Building the Windows installer yourself

```bash
npm install
npm run dist:win
```

The installer and portable executable are written to `release/`. A GitHub
Actions workflow (`.github/workflows/build-windows.yml`) also builds these
automatically on every push to `main` and attaches them to GitHub Releases
for tags like `v1.0.0`.

## How it works

MapPhoto is an [Electron](https://www.electronjs.org/) app:

- The **main process** (`src/main`) handles opening file/folder dialogs,
  walking directories, and extracting EXIF GPS/date metadata with
  [`exifr`](https://github.com/MikeKovarik/exifr). It serves photo bytes to
  the UI through a sandboxed custom `mapphoto://` protocol that only allows
  files the user has explicitly selected. Every photo is decoded,
  auto-rotated (from EXIF orientation), downscaled, and re-encoded as JPEG
  on the fly with [`sharp`](https://sharp.pixelplumbing.com/) before being
  served — HEIC/HEIF (via [`heic-convert`](https://github.com/catdad-experiments/heic-convert)
  first) and TIFF are converted too, since Chromium can't render either
  format directly in an `<img>` tag.
- The **renderer** (`src/renderer`) is a Leaflet map plus a sidebar, talking
  to the main process only through a minimal, explicit API exposed via a
  `contextBridge` preload script (`src/preload`) — the renderer has no
  direct Node.js or filesystem access.

## Why some photos don't show up on the map

Not every photo has location data:

- Screenshots, downloaded images, and scanned documents never have GPS EXIF.
- Some phones/cameras let you disable location tagging, or messaging apps
  (WhatsApp, etc.) strip EXIF metadata when photos are shared.
- Editing or re-saving a photo with some tools can strip metadata too.

Photos without a location still show up in the sidebar's "No location data"
list so you know they were loaded, just not placed on the map.

## Contributing

Contributions are very welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for
how to get set up, and feel free to open an issue to discuss a feature or
bug before diving into a PR.

Ideas for future improvements:

- A timeline/date filter to replay a trip chronologically.
- Photo clustering "trip" detection (group nearby photos by date range).
- Alternative map tile providers / offline map caching.
- Export a filtered set of photos or a shareable trip map.
- macOS/Linux packaging (the app is cross-platform already; only the CI
  build target is Windows-specific today).

## License

MapPhoto is licensed under the [GNU GPLv3](LICENSE).
