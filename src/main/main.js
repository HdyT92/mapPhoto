const { app, BrowserWindow, ipcMain, dialog, shell, protocol } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const fss = require('fs');
const exifr = require('exifr');
const sharp = require('sharp');
const heicConvert = require('heic-convert');

// Extensions we will attempt to read location/date metadata from.
const SUPPORTED_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.tif', '.tiff', '.heic', '.heif', '.png', '.webp'
]);

// Chromium cannot decode these directly in an <img> tag (no built-in
// HEIC/HEIF codec), so they always go through heic-convert first.
const HEIC_EXTENSIONS = new Set(['.heic', '.heif']);

// Small bounded cache of rendered (converted + resized) photo bytes, keyed
// by "<path>|<variant>". Avoids re-decoding the same photo every time it's
// requested (sidebar thumbnail, map marker, popup can all ask for it).
const renderCache = new Map();
const RENDER_CACHE_LIMIT = 400;

function cacheRenderedPhoto(key, buffer) {
  if (renderCache.size >= RENDER_CACHE_LIMIT) {
    renderCache.delete(renderCache.keys().next().value);
  }
  renderCache.set(key, buffer);
}

/**
 * Produces browser-renderable JPEG bytes for any supported photo format,
 * downscaled to a sane cap. This is necessary (not just an optimization):
 * Chromium's <img> has no HEIC/HEIF or TIFF decoder, so serving those
 * formats' raw bytes silently fails to render - which is why photos taken
 * on an iPhone (HEIC by default) previously showed as broken images in the
 * sidebar and popups. JPEG/PNG/WebP are re-encoded too, both for a
 * consistent size cap on large camera originals and because many photos
 * simply have no embedded EXIF thumbnail to fall back on.
 */
async function renderPhoto(filePath, variant) {
  const cacheKey = `${filePath}|${variant}`;
  const cached = renderCache.get(cacheKey);
  if (cached) return cached;

  const maxDimension = variant === 'thumb' ? 320 : 1920;
  const quality = variant === 'thumb' ? 78 : 88;
  const ext = path.extname(filePath).toLowerCase();

  let pipeline;
  if (HEIC_EXTENSIONS.has(ext)) {
    const inputBuffer = await fs.readFile(filePath);
    const jpegBuffer = await heicConvert({ buffer: inputBuffer, format: 'JPEG', quality: 0.92 });
    pipeline = sharp(Buffer.from(jpegBuffer));
  } else {
    pipeline = sharp(filePath);
  }

  const outBuffer = await pipeline
    .rotate() // auto-orient using EXIF Orientation; a no-op when absent
    .resize(maxDimension, maxDimension, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality, mozjpeg: true })
    .toBuffer();

  cacheRenderedPhoto(cacheKey, outBuffer);
  return outBuffer;
}

// Registered before app is ready so the custom scheme behaves like a
// standard, secure scheme (supports fetch, range requests for large photos).
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'mapphoto',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      bypassCSP: false
    }
  }
]);

// Allow-list of absolute file paths the renderer is permitted to load
// through the mapphoto:// protocol. Only files the user has explicitly
// selected (via the open dialog or a folder scan) are ever added here,
// which prevents the renderer from requesting arbitrary paths on disk.
const allowedPaths = new Set();

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#1b1f27',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

function registerPhotoProtocol() {
  protocol.handle('mapphoto', async (request) => {
    try {
      const url = new URL(request.url);
      // mapphoto://photo/<encoded absolute path>
      const encodedPath = url.pathname.replace(/^\/+/, '');
      const filePath = decodeURIComponent(encodedPath);

      if (!allowedPaths.has(filePath)) {
        return new Response('Forbidden', { status: 403 });
      }

      const variant = url.searchParams.get('thumb') === '1' ? 'thumb' : 'full';
      try {
        const buffer = await renderPhoto(filePath, variant);
        return new Response(buffer, { headers: { 'content-type': 'image/jpeg' } });
      } catch (renderErr) {
        // Conversion failed for some reason (corrupt/unusual file) - fall
        // back to the raw bytes rather than showing nothing at all. This
        // may still fail to render for HEIC/TIFF, but degrades gracefully
        // for formats Chromium can already display (JPEG/PNG/WebP).
        const data = await fs.readFile(filePath);
        const ext = path.extname(filePath).toLowerCase();
        const mimeMap = {
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.png': 'image/png',
          '.webp': 'image/webp',
          '.tif': 'image/tiff',
          '.tiff': 'image/tiff',
          '.heic': 'image/heic',
          '.heif': 'image/heif'
        };
        return new Response(data, {
          headers: { 'content-type': mimeMap[ext] || 'application/octet-stream' }
        });
      }
    } catch (err) {
      return new Response('Not found', { status: 404 });
    }
  });
}

app.whenReady().then(() => {
  registerPhotoProtocol();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

/**
 * Recursively walk a directory collecting supported image files.
 * Skips hidden directories and common non-photo folders for speed.
 */
async function walkDirectory(dir, results, depth = 0) {
  if (depth > 12) return; // guard against pathological symlink loops
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkDirectory(full, results, depth + 1);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (SUPPORTED_EXTENSIONS.has(ext)) results.push(full);
    }
  }
}

/**
 * Extract GPS coordinates + capture date from a single photo. The actual
 * image bytes (thumbnail/full preview) are produced on demand by
 * renderPhoto() when the renderer requests thumbnailUrl/fullImageUrl.
 */
async function readPhotoMetadata(filePath) {
  const id = filePath;
  const fileName = path.basename(filePath);
  let lat = null;
  let lon = null;
  let dateTaken = null;

  try {
    const gps = await exifr.gps(filePath);
    if (gps && typeof gps.latitude === 'number' && typeof gps.longitude === 'number') {
      lat = gps.latitude;
      lon = gps.longitude;
    }
  } catch {
    // File has no readable GPS EXIF block - treat as unlocated.
  }

  try {
    const dateData = await exifr.parse(filePath, { pick: ['DateTimeOriginal', 'CreateDate', 'ModifyDate'] });
    dateTaken = dateData?.DateTimeOriginal || dateData?.CreateDate || dateData?.ModifyDate || null;
  } catch {
    // ignore
  }

  if (dateTaken == null) {
    try {
      const stat = await fs.stat(filePath);
      dateTaken = stat.mtime;
    } catch {
      // ignore
    }
  }

  allowedPaths.add(filePath);

  return {
    id,
    filePath,
    fileName,
    lat,
    lon,
    dateTaken: dateTaken ? new Date(dateTaken).toISOString() : null,
    hasLocation: lat !== null && lon !== null,
    thumbnailUrl: `mapphoto://photo/${encodeURIComponent(filePath)}?thumb=1`,
    fullImageUrl: `mapphoto://photo/${encodeURIComponent(filePath)}`
  };
}

ipcMain.handle('dialog:select-photos', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select photos',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Photos', extensions: ['jpg', 'jpeg', 'tif', 'tiff', 'heic', 'heif', 'png', 'webp'] }
    ]
  });
  if (result.canceled) return [];
  return result.filePaths;
});

ipcMain.handle('dialog:select-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select a folder to scan for photos',
    properties: ['openDirectory']
  });
  if (result.canceled) return null;
  const files = [];
  await walkDirectory(result.filePaths[0], files);
  return { folder: result.filePaths[0], files };
});

ipcMain.handle('photos:load-metadata', async (_event, filePaths) => {
  const results = [];
  for (const filePath of filePaths) {
    try {
      results.push(await readPhotoMetadata(filePath));
    } catch (err) {
      results.push({
        id: filePath,
        filePath,
        fileName: path.basename(filePath),
        lat: null,
        lon: null,
        dateTaken: null,
        hasLocation: false,
        error: err.message
      });
    }
  }
  return results;
});

ipcMain.handle('shell:show-in-folder', (_event, filePath) => {
  if (fss.existsSync(filePath)) shell.showItemInFolder(filePath);
});

ipcMain.handle('shell:open-file', (_event, filePath) => {
  if (fss.existsSync(filePath)) shell.openPath(filePath);
});
