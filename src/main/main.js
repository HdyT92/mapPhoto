const { app, BrowserWindow, ipcMain, dialog, shell, protocol } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const fss = require('fs');
const exifr = require('exifr');

// Extensions we will attempt to read location/date metadata from.
const SUPPORTED_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.tif', '.tiff', '.heic', '.heif', '.png', '.webp'
]);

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

      const wantsThumb = url.searchParams.get('thumb') === '1';
      if (wantsThumb) {
        try {
          const thumb = await exifr.thumbnail(filePath);
          if (thumb) {
            return new Response(Buffer.from(thumb), { headers: { 'content-type': 'image/jpeg' } });
          }
        } catch {
          // fall through to full image below
        }
      }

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
 * Extract GPS coordinates + capture date from a single photo, and
 * grab an embedded thumbnail (if any) so the UI stays fast even for
 * large camera originals.
 */
async function readPhotoMetadata(filePath) {
  const id = filePath;
  const fileName = path.basename(filePath);
  let lat = null;
  let lon = null;
  let dateTaken = null;
  let hasEmbeddedThumbnail = false;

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

  try {
    const thumb = await exifr.thumbnail(filePath);
    hasEmbeddedThumbnail = !!thumb;
  } catch {
    hasEmbeddedThumbnail = false;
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
    // The renderer decides which source to request: an embedded EXIF
    // thumbnail is small and fast; otherwise it falls back to the
    // full image served through the mapphoto:// protocol.
    thumbnailUrl: `mapphoto://photo/${encodeURIComponent(filePath)}?thumb=${hasEmbeddedThumbnail ? '1' : '0'}`,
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
