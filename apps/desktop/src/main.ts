import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  shell,
  type MenuItemConstructorOptions,
} from 'electron';
import { createServer, type PickloupeServer } from '@pickloupe/server';

let mainWindow: BrowserWindow | null = null;
let activeServer: PickloupeServer | null = null;
let serverUrl: string | null = null;
let isClosingServer = false;

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

function resolveWebDistDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'web');
  }
  return path.resolve(__dirname, '../../web/dist');
}

function resolveWindowIcon(): string | undefined {
  const candidates = [
    path.resolve(__dirname, '../build/icon.png'),
    path.join(process.resourcesPath, 'icon.png'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

async function promptForFolder(options?: {
  title?: string;
  defaultPath?: string;
}): Promise<string | null> {
  const defaultPath =
    options?.defaultPath && fs.existsSync(options.defaultPath)
      ? options.defaultPath
      : undefined;

  const dialogOptions: Electron.OpenDialogOptions = {
    title: options?.title ?? 'Choose folder',
    defaultPath,
    properties: ['openDirectory', 'createDirectory'],
  };

  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }
  return result.filePaths[0];
}

function registerIpcHandlers(): void {
  ipcMain.handle(
    'pickloupe:select-folder',
    async (_event, options?: { title?: string; defaultPath?: string }) => {
      return promptForFolder(options);
    }
  );

  ipcMain.handle('pickloupe:reveal-folder', async (_event, folderPath: unknown) => {
    if (typeof folderPath !== 'string' || !fs.existsSync(folderPath)) {
      return { ok: false, error: 'Folder does not exist' };
    }
    const err = await shell.openPath(folderPath);
    return err === '' ? { ok: true } : { ok: false, error: err };
  });
}

function buildApplicationMenu(): void {
  const isMac = process.platform === 'darwin';

  const openFolderItem: MenuItemConstructorOptions = {
    label: 'Open Photo Folder…',
    accelerator: 'CmdOrCtrl+O',
    click: () => {
      void (async () => {
        const selected = await promptForFolder({ title: 'Choose photo folder' });
        if (selected && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('pickloupe:open-folder', selected);
        }
      })();
    },
  };

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        openFolderItem,
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      // Intentionally omit Undo/Redo so CmdOrCtrl+Z goes straight to PickLoupe triage undo.
      label: 'Edit',
      submenu: [
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { type: 'separator' },
        { role: 'selectAll' },
      ],
    },
    {
      // Intentionally omit Zoom In/Out/Reset so CmdOrCtrl+Plus/Minus/0 control photo zoom.
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        {
          label: 'Toggle Developer Tools',
          accelerator: isMac ? 'Alt+Command+I' : 'F12',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.toggleDevTools();
            }
          },
        },
        {
          label: 'Toggle Developer Tools (Alt)',
          accelerator: 'CmdOrCtrl+Shift+I',
          visible: false,
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.toggleDevTools();
            }
          },
        },
      ],
    },
    {
      label: 'Window',
      submenu: [{ role: 'minimize' }, { role: 'close' }],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

function resolveClusterWorkerPath(): string {
  if (app.isPackaged) {
    return path.join(
      __dirname.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'),
      'cluster-worker.cjs'
    );
  }
  return path.join(__dirname, 'cluster-worker.cjs');
}

async function startEmbeddedServer(): Promise<string> {
  const webDistDir = resolveWebDistDir();
  if (!fs.existsSync(path.join(webDistDir, 'index.html'))) {
    throw new Error(`Web assets not found at ${webDistDir}`);
  }

  const clusterWorkerPath = resolveClusterWorkerPath();
  const server = await createServer({ webDistDir, clusterWorkerPath });
  activeServer = server;

  let port = server.config.port;
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      await server.app.listen({ host: server.config.host, port });
      break;
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EADDRINUSE' && attempt < 9) {
        port += 1;
        continue;
      }
      throw err;
    }
  }

  const resolvedPort = server.config.pairingPort ?? port;
  return `http://localhost:${resolvedPort}`;
}

function createMainWindow(url: string): void {
  const icon = resolveWindowIcon();

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#141210',
    show: false,
    title: 'PickLoupe',
    autoHideMenuBar: process.platform !== 'darwin',
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (targetUrl.startsWith('http://') || targetUrl.startsWith('https://')) {
      void shell.openExternal(targetUrl);
    }
    return { action: 'deny' };
  });

  void mainWindow.loadURL(url);
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return;

  process.env.PICKLOUPE_APP_VERSION = app.getVersion();

  try {
    registerIpcHandlers();
    buildApplicationMenu();
    serverUrl = await startEmbeddedServer();
    createMainWindow(serverUrl);
  } catch (err) {
    const message = err instanceof Error ? err.stack || err.message : String(err);
    dialog.showErrorBox('PickLoupe failed to start', message);
    app.exit(1);
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && serverUrl) {
    createMainWindow(serverUrl);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  if (!activeServer || isClosingServer) return;
  event.preventDefault();
  isClosingServer = true;
  const serverToClose = activeServer;
  activeServer = null;
  void serverToClose.app.close().finally(() => {
    app.quit();
  });
});
