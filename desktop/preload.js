'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Minimal, read-only bridge. The game itself never needs Node or filesystem access.
contextBridge.exposeInMainWorld('blastboundDesktop', {
  isDesktop: true,
  platform: process.platform,
  version: process.versions.electron,
  chrome: process.versions.chrome,
  toggleFullscreen: () => ipcRenderer.send('blastbound:toggle-fullscreen'),
  quit: () => ipcRenderer.send('blastbound:quit')
});
