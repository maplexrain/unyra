/**
 * Manager for standalone system-level pinned sticker windows:
 * supports pinning multiple screenshots, each a fully independent frameless, always-on-top native
 * window. Not attached to the main window; drag, resize, copy, save, and close independently.
 */
import { rpcMain } from '../rpc/main'
import { BrowserWindow, dialog } from 'electron'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { t } from '../i18n'
import { DEV_SERVER_URL } from './startup'
import { attachConsoleForwarding } from './windows'
import { copyDataUrlToClipboard } from './clipboardHelper'

export interface PinnedItemPayload {
  id: string
  dataUrl: string
  width: number
  height: number
  x: number
  y: number
}

interface PinnedWindowRecord {
  id: string
  win: BrowserWindow
  data: PinnedItemPayload
}

const pinnedWindows = new Map<string, PinnedWindowRecord>()

export async function openPinWindow(item: PinnedItemPayload): Promise<{ ok: boolean; id: string }> {
  try {
    const win = new BrowserWindow({
      x: Math.round(item.x),
      y: Math.round(item.y),
      width: Math.max(80, Math.round(item.width)),
      height: Math.max(60, Math.round(item.height)),
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: false,
      resizable: true,
      thickFrame: false, // Disable the system window open/zoom animation
      hasShadow: true,
      show: false, // Show only after the first frame image is decoded, to avoid empty-window flicker
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    })

    attachConsoleForwarding(win)

    pinnedWindows.set(item.id, { id: item.id, win, data: item })

    // Fallback show on timeout
    let hasShown = false
    const showTimeout = setTimeout(() => {
      if (!hasShown && win && !win.isDestroyed()) {
        hasShown = true
        win.showInactive()
        win.focus()
      }
    }, 1000)

    win.once('show', () => {
      hasShown = true
      clearTimeout(showTimeout)
    })

    win.on('closed', () => {
      hasShown = true
      clearTimeout(showTimeout)
      pinnedWindows.delete(item.id)
    })

    if (DEV_SERVER_URL) {
      await win.loadURL(`${DEV_SERVER_URL}?pinWindow=${encodeURIComponent(item.id)}`)
    } else {
      await win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
        query: { pinWindow: item.id },
      })
    }

    return { ok: true, id: item.id }
  } catch (err) {
    console.error('[PinWindow] open error:', err)
    return { ok: false, id: item.id }
  }
}

export function closePinWindow(id: string): void {
  const record = pinnedWindows.get(id)
  if (record && !record.win.isDestroyed()) {
    record.win.close()
  }
  pinnedWindows.delete(id)
}

export function closeAllPinWindows(): void {
  for (const record of pinnedWindows.values()) {
    if (!record.win.isDestroyed()) {
      record.win.close()
    }
  }
  pinnedWindows.clear()
}

export function registerPinIpc(): void {
  // Get data for a given sticker window
  rpcMain.handle('pin:getData', (_e, id: string) => {
    const record = pinnedWindows.get(id)
    return record?.data ?? null
  })

  // Close the sticker window
  rpcMain.on('pin:close', (_e, id: string) => {
    closePinWindow(id)
  })

  // Copy the sticker image to the clipboard
  rpcMain.handle('pin:copy', async (_e, id: string) => {
    const record = pinnedWindows.get(id)
    if (!record) return { ok: false, error: t('The pinned sticker is gone') }
    return copyDataUrlToClipboard(record.data.dataUrl)
  })

  // Save the sticker to a file
  rpcMain.handle('pin:save', async (_e, id: string) => {
    const record = pinnedWindows.get(id)
    if (!record) return { ok: false, error: t('The pinned sticker is gone') }
    try {
      const suggestedName = `Pin_${Date.now()}.png`
      const res = await dialog.showSaveDialog(record.win, {
        title: t('Save sticker'),
        defaultPath: suggestedName,
        filters: [{ name: 'PNG Image', extensions: ['png'] }],
      })
      if (res.canceled || !res.filePath) return { ok: true, canceled: true }
      const base64Data = record.data.dataUrl.replace(/^data:image\/\w+;base64,/, '')
      await fsp.writeFile(res.filePath, Buffer.from(base64Data, 'base64'))
      return { ok: true, path: res.filePath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : t('Save failed') }
    }
  })

  // First frame image of the sticker window rendered
  rpcMain.on('pin:ready', (_e, id: string) => {
    const record = pinnedWindows.get(id)
    if (record && !record.win.isDestroyed()) {
      record.win.showInactive()
      record.win.focus()
    }
  })

  // Mouse drag pans the sticker window
  rpcMain.on('pin:move', (_e, payload: { id: string; dx: number; dy: number }) => {
    const record = pinnedWindows.get(payload.id)
    if (!record || record.win.isDestroyed()) return
    const bounds = record.win.getBounds()
    record.win.setBounds({
      x: bounds.x + payload.dx,
      y: bounds.y + payload.dy,
      width: bounds.width,
      height: bounds.height,
    })
  })

  // Mouse wheel zooms the sticker window
  rpcMain.on('pin:zoom', (_e, payload: { id: string; zoomFactor: number }) => {
    const record = pinnedWindows.get(payload.id)
    if (!record || record.win.isDestroyed()) return
    const bounds = record.win.getBounds()
    const factor = Math.max(0.2, Math.min(5.0, payload.zoomFactor))
    const origWidth = record.data.width
    const origHeight = record.data.height
    const newWidth = Math.round(origWidth * factor)
    const newHeight = Math.round(origHeight * factor)

    const centerX = bounds.x + bounds.width / 2
    const centerY = bounds.y + bounds.height / 2
    const nextX = Math.round(centerX - newWidth / 2)
    const nextY = Math.round(centerY - newHeight / 2)

    record.win.setBounds({
      x: nextX,
      y: nextY,
      width: Math.max(60, newWidth),
      height: Math.max(40, newHeight),
    })
  })
}
