/**
 * Dev console window (a separate fourth BrowserWindow, the `?devConsole=1` branch).
 *
 * This window does one thing: surface console logs from the main process and the **main-window
 * renderer** in real time. It loads the same renderer bundle as the main window, but main.tsx
 * branches to DevConsoleWindow before bootApp, so it does not read user data, load plugins, or
 * rewrite anything on disk.
 *
 * Log sources: see devLogs.ts. Main-process console is captured at the earliest startup point; the
 * main-window renderer's console-message is attached by windows.ts before page load. When the
 * console opens late, the ring buffer is replayed first.
 */
import { rpcMain } from '../rpc/main'
import { BrowserWindow } from 'electron'
import path from 'node:path'
import { t } from '../i18n'
import { DEV_SERVER_URL } from './startup'
import { appTaskbarIcon } from './icon'
import { mainWindow } from './mainWindow'
import { type DevConsoleOpenResult, type DevLogEntry } from '../../shared/ipc'
import { devLogSnapshot, subscribeDevLogs } from './devLogs'

let devConsoleWindow: BrowserWindow | null = null

function sendToDevConsole(channel: string, payload: unknown): void {
  const win = devConsoleWindow
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return
  try {
    win.webContents.send(channel, payload)
  } catch {
    // send may throw while the page is being destroyed / reloaded; a failed log push must not affect opening the window
  }
}

/**
 * Open the dev console. If already open, restore and focus it, returning reused: true (do not open a
 * second one, or the same log line would appear in both windows and the developer could not tell
 * which is current).
 */
export async function openDevConsoleWindow(): Promise<DevConsoleOpenResult> {
  if (devConsoleWindow && !devConsoleWindow.isDestroyed()) {
    if (devConsoleWindow.isMinimized()) devConsoleWindow.restore()
    devConsoleWindow.show()
    devConsoleWindow.focus()
    return { ok: true, reused: true }
  }

  const isMac = process.platform === 'darwin'
  const win = new BrowserWindow({
    width: 1040,
    height: 720,
    minWidth: 720,
    minHeight: 460,
    backgroundColor: '#0b0e14',
    title: t('Unyra · Developer console'),
    icon: appTaskbarIcon(),
    show: false,
    ...(isMac
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 14, y: 16 },
        }
      : {
          frame: false,
        }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  })
  devConsoleWindow = win
  win.setMenuBarVisibility(false)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const stopLogs = subscribeDevLogs((entry: DevLogEntry) => {
    sendToDevConsole('dev:entry', entry)
  })

  win.once('ready-to-show', () => win.show())
  win.on('closed', () => {
    stopLogs()
    if (devConsoleWindow === win) devConsoleWindow = null
  })

  // Re-snapshot after the page loads: the console renderer's subscription may attach after did-finish-load
  win.webContents.once('did-finish-load', () => {
    sendToDevConsole('dev:logs', devLogSnapshot())
  })

  try {
    if (DEV_SERVER_URL) {
      const sep = DEV_SERVER_URL.includes('?') ? '&' : '?'
      await win.loadURL(`${DEV_SERVER_URL}${sep}devConsole=1`)
    } else {
      await win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
        query: { devConsole: '1' },
      })
    }
    return { ok: true }
  } catch (err) {
    stopLogs()
    if (!win.isDestroyed()) win.destroy()
    devConsoleWindow = null
    return { ok: false, error: err instanceof Error ? err.message : t('Couldn\'t open the developer console window') }
  }
}

/** Dev console IPC: only the main window may open it; only the console window may read the log snapshot. */
export function registerDevConsoleIpc(): void {
  rpcMain.handle('dev:open', (event) => {
    const host = mainWindow()
    if (!host || host.isDestroyed() || event.sender !== host.webContents) {
      return { ok: false, error: t('The developer console can only be opened from the main window') }
    }
    return openDevConsoleWindow()
  })

  rpcMain.handle('dev:logs', (event) => {
    if (!devConsoleWindow || devConsoleWindow.isDestroyed()) return []
    if (event.sender !== devConsoleWindow.webContents) return []
    return devLogSnapshot()
  })
}
