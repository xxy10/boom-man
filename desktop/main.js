'use strict';

// BLASTBOUND desktop shell. The game is served from a private app:// protocol so
// it behaves like a standalone product: no address bar, no remote content, no
// browser chrome, but the same ES-module codebase used by the web and Android builds.
const { app, BrowserWindow, Menu, protocol, net, session, powerSaveBlocker, ipcMain, dialog } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const APP_VERSION = '1.0.0';
const APP_SCHEME = 'app';
const APP_ORIGIN = 'app://blastbound';
const isDev = !app.isPackaged;
const QA = process.argv.includes('--qa');
const WEB_ROOT = isDev ? path.join(__dirname, '..') : path.join(__dirname, 'web');

// Better startup and rendering behaviour for a game: prefer the discrete GPU,
// allow GPU rasterization/copy paths, and never throttle while in the background.
app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Allow Chromium's software WebGL fallback on machines without a usable GPU.
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
// Native occlusion throttles WebGL when another window covers the game.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

protocol.registerSchemesAsPrivileged([{
  scheme: APP_SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true
  }
}]);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm'
};

let win = null;
let powerBlocker = 0;
let rendererRetries = 0;

function registerProtocol() {
  protocol.handle(APP_SCHEME, async (request) => {
    try {
      console.log('[app://] request', request.url);
      const url = new URL(request.url);
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/' || rel === '') rel = '/index.html';
      // Resolve inside WEB_ROOT only; reject any traversal outside the bundle.
      const target = path.resolve(WEB_ROOT, '.' + rel);
      const rootWithSep = path.resolve(WEB_ROOT) + path.sep;
      if (target !== path.resolve(WEB_ROOT, 'index.html') && !target.startsWith(rootWithSep)) {
        return new Response('Forbidden', { status: 403 });
      }
      const res = await net.fetch(pathToFileURL(target).toString());
      const headers = new Headers(res.headers);
      const type = MIME[path.extname(target).toLowerCase()];
      if (type) headers.set('Content-Type', type);
      headers.set('Cache-Control', 'no-store');
      return new Response(res.body, { status: res.status, headers });
    } catch (err) {
      console.error('[app://]', err);
      return new Response('Not found', { status: 404 });
    }
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: QA ? 800 : 1280,
    height: QA ? 450 : 720,
    minWidth: 880,
    minHeight: 500,
    show: false,
    backgroundColor: '#05070b',
    title: 'BLASTBOUND · 爆裂远征',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  });

  win.setMenuBarVisibility(false);
  win.loadURL(`${APP_ORIGIN}/index.html${QA ? '?render=0' : ''}`).then(
    () => console.log('[window] loadURL ok'),
    (err) => console.error('[window] loadURL failed', err)
  );

  // Show the first frame as soon as Chromium is ready; the in-page loading
  // overlay covers the remaining level-generation work.
  win.once('ready-to-show', () => {
    if (!win || win.isDestroyed()) return;
    win.show();
    win.focus();
  });
  // Safety net for machines where ready-to-show is delayed by a driver reset.
  setTimeout(() => {
    if (win && !win.isDestroyed() && !win.isVisible()) win.show();
  }, 5000);

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    console.log('[nav] will-navigate', url);
    if (!url.startsWith(APP_ORIGIN + '/')) event.preventDefault();
  });
  win.webContents.on('did-finish-load', () => {
    console.log('[nav] did-finish-load', win.webContents.getURL());
  });

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    } else if (input.key === 'F12' && isDev) {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  win.on('closed', () => { win = null; });

  win.webContents.on('render-process-gone', (event, details) => {
    console.error('[renderer gone]', details.reason);
    if (!win || win.isDestroyed() || details.reason === 'clean-exit') return;
    if (rendererRetries < 2) {
      rendererRetries++;
      setTimeout(() => {
        if (win && !win.isDestroyed()) win.reload();
      }, 400);
    }
  });

  win.webContents.on('did-fail-load', (event, code, desc, url, isMainFrame) => {
    console.error('[did-fail-load]', code, desc, url);
    if (isMainFrame && code !== -3) {
      dialog.showErrorBox('BLASTBOUND 启动失败', `无法加载游戏资源 (${code} ${desc})。\n请确认压缩包已完整解压后重试。`);
    }
  });

  if (isDev) {
    win.webContents.on('console-message', (event, level, message, line, sourceId) => {
      if (level >= 2) console.log(`[renderer] ${message} (${sourceId}:${line})`);
    });
    win.webContents.openDevTools({ mode: 'detach' });
  }
}

function setupSession() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback) => {
    // The game needs no web permissions (gamepads are not a permission).
    callback(false);
  });
  ses.setPermissionCheckHandler(() => false);
  // No service worker/cache for a local bundle; keeps portable data tiny.
  ses.setSpellCheckerEnabled(false);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    setupSession();
    registerProtocol();
    createWindow();

    // Keep the display awake while an expedition is running.
    try {
      powerBlocker = powerSaveBlocker.start('prevent-display-sleep');
    } catch (err) {
      console.warn('powerSaveBlocker unavailable', err);
    }

    app.getGPUFeatureStatus && console.log('[GPU]', JSON.stringify(app.getGPUFeatureStatus()));
  }).catch((err) => {
    console.error('startup failed', err);
    dialog.showErrorBox('BLASTBOUND 启动失败', String(err && err.stack || err));
    app.quit();
  });

  app.on('window-all-closed', () => {
    if (powerBlocker && powerSaveBlocker.isStarted(powerBlocker)) powerSaveBlocker.stop(powerBlocker);
    powerBlocker = 0;
    app.quit();
  });
}

ipcMain.on('blastbound:toggle-fullscreen', (event) => {
  if (win && !win.isDestroyed() && event.sender === win.webContents) {
    win.setFullScreen(!win.isFullScreen());
  }
});

ipcMain.on('blastbound:quit', (event) => {
  if (win && !win.isDestroyed() && event.sender === win.webContents) app.quit();
});
