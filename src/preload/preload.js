const { contextBridge, ipcRenderer, webUtils } = require('electron');

// A narrow, explicit API surface exposed to the renderer. The renderer
// runs with contextIsolation and no Node integration, so this is the
// only way it can reach the filesystem, and only through the
// main-process handlers defined in main.js.
contextBridge.exposeInMainWorld('mapPhotoAPI', {
  selectPhotos: () => ipcRenderer.invoke('dialog:select-photos'),
  selectFolder: () => ipcRenderer.invoke('dialog:select-folder'),
  loadMetadata: (filePaths) => ipcRenderer.invoke('photos:load-metadata', filePaths),
  showInFolder: (filePath) => ipcRenderer.invoke('shell:show-in-folder', filePath),
  openFile: (filePath) => ipcRenderer.invoke('shell:open-file', filePath),
  // Resolves the real on-disk path for a File dropped onto the window.
  getPathForFile: (file) => webUtils.getPathForFile(file)
});
