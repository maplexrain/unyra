/**
 * Owns everything about the system-level fullscreen screenshot window (separate BrowserWindow):
 * desktop fullscreen capture, window prewarm, millisecond instant open, image loading,
 * pin/copy/save relay, and hide-and-reuse.
 *
 * Covers the whole target display, on top and visible, zero black-frame flash, invoked fast within
 * 80 ms.
 */
import { rpcMain } from '../rpc/main'
import { app, BrowserWindow, desktopCapturer, screen, dialog } from 'electron'
import fsp from 'node:fs/promises'
import fs from 'node:fs'
import path from 'node:path'
import { t } from '../i18n'
import { DEV_SERVER_URL } from './startup'
import { attachConsoleForwarding } from './windows'
import { openPinWindow, type PinnedItemPayload } from './pinWindow'
import { copyDataUrlToClipboard } from './clipboardHelper'
import { mainWindow } from './mainWindow'
import { snapViaHelper, setGlobalScreenshotShortcut } from './screenHelperHost'
import { detectSystemWindowRects, mapRawRectsToDisplay, getFallbackRects, type WindowRectItem } from './windowRectsHelper'

let screenshotWindow: BrowserWindow | null = null
let capturedImageDataUrl: string | null = null
let capturedSystemRects: WindowRectItem[] = []
let isCapturing = false

function hostWindow(): BrowserWindow | null {
  const win = mainWindow()
  if (!win || win.isDestroyed() || win === screenshotWindow) return null
  return win ?? null
}

/**
 * Secondary fullscreen capture fallback (Electron desktopCapturer).
 */
async function captureDesktopDisplayFallback(display: Electron.Display, scaleFactor: number): Promise<string | null> {
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.round(display.bounds.width * scaleFactor),
        height: Math.round(display.bounds.height * scaleFactor),
      },
    })

    let targetSource = sources.find((s) => s.display_id === display.id.toString())
    if (!targetSource || !targetSource.thumbnail || targetSource.thumbnail.isEmpty()) {
      targetSource = sources.find((s) => s.thumbnail && !s.thumbnail.isEmpty()) || sources[0]
    }

    if (targetSource && targetSource.thumbnail && !targetSource.thumbnail.isEmpty()) {
      return targetSource.thumbnail.toDataURL()
    }
  } catch (e) {
    console.warn('[Screenshot] desktopCapturer fallback error:', e)
  }

  // Fallback
  const host = hostWindow()
  if (host && !host.isDestroyed()) {
    try {
      const pageImg = await host.webContents.capturePage()
      if (!pageImg.isEmpty()) {
        return pageImg.toDataURL()
      }
    } catch {}
  }
  return null
}

/**
 * Silently prewarm the screenshot window (called while idle after the app is ready; loads DOM and
 * React resources ahead of time).
 */
export async function preloadScreenshotWindow(): Promise<void> {
  if (screenshotWindow && !screenshotWindow.isDestroyed()) return
  try {
    const primary = screen.getPrimaryDisplay()
    const win = new BrowserWindow({
      x: primary.bounds.x,
      y: primary.bounds.y,
      width: primary.bounds.width,
      height: primary.bounds.height,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      show: false,
      thickFrame: false,
      hasShadow: false,
      roundedCorners: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    })

    screenshotWindow = win
    attachConsoleForwarding(win)

    win.on('closed', () => {
      screenshotWindow = null
      capturedImageDataUrl = null
    })

    if (DEV_SERVER_URL) {
      await win.loadURL(DEV_SERVER_URL + '?screenshotWindow=1')
    } else {
      await win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
        query: { screenshotWindow: '1' },
      })
    }
  } catch (err) {
    console.warn('[Screenshot] preload window error:', err)
  }
}

/**
 * Raise the system-level fullscreen screenshot window (millisecond instant response):
 * - native BitBlt grabs the real hardware desktop in milliseconds, eliminating black screens;
 * - if the window is prewarmed and ready, capture and show instantly within 100 ms;
 * - otherwise create a new window and show it.
 */
export async function openScreenshotWindow(): Promise<{ ok: boolean; error?: string }> {
  if (isCapturing) return { ok: true }
  isCapturing = true

  try {
    // 1. Get the display under the cursor, or the primary display
    const cursorPoint = screen.getCursorScreenPoint()
    const display = screen.getDisplayNearestPoint(cursorPoint) || screen.getPrimaryDisplay()
    const { x, y, width, height } = display.bounds
    const scaleFactor = display.scaleFactor || 1

    const physX = Math.round(x * scaleFactor)
    const physY = Math.round(y * scaleFactor)
    const physW = Math.round(width * scaleFactor)
    const physH = Math.round(height * scaleFactor)

    const tempPath = path.join(
      app.getPath('temp'),
      `unyra_snap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.png`,
    )

    let imgData: string | null = null
    let rects: WindowRectItem[] = []

    // 2. Prefer native BitBlt for the real screen image and Z-order window list (eliminating WebRTC errors and black screens)
    if (process.platform === 'win32') {
      try {
        const snapRes = await snapViaHelper(physX, physY, physW, physH, tempPath, 1500)
        if (snapRes && fs.existsSync(tempPath)) {
          const buf = await fsp.readFile(tempPath)
          if (buf.length > 0) {
            imgData = `data:image/png;base64,${buf.toString('base64')}`
            rects = mapRawRectsToDisplay(snapRes.windows, display, getFallbackRects(display))
          }
          await fsp.unlink(tempPath).catch(() => {})
        }
      } catch (err) {
        console.warn('[Screenshot] native snap error:', err)
      }
    }

    // 3. Secondary fallback: desktopCapturer + detectSystemWindowRects
    if (!imgData) {
      const [capturedImg, detectedRects] = await Promise.all([
        captureDesktopDisplayFallback(display, scaleFactor),
        detectSystemWindowRects(display).catch(() => getFallbackRects(display)),
      ])
      imgData = capturedImg
      rects = detectedRects
    }

    if (!imgData) {
      isCapturing = false
      return { ok: false, error: t("Couldn't capture the screen") }
    }

    capturedImageDataUrl = imgData
    capturedSystemRects = rects

    // 4. If the screenshot window is prewarmed and waiting in the background, reuse it and push the new image instantly (no window-open or load time)
    if (screenshotWindow && !screenshotWindow.isDestroyed()) {
      screenshotWindow.setBounds({ x, y, width, height })
      screenshotWindow.webContents.send('screenshot:update', {
        imageSrc: imgData,
        systemRects: rects,
      })
      screenshotWindow.showInactive()
      screenshotWindow.focus()
      isCapturing = false
      return { ok: true }
    }

    // 5. If not prewarmed yet or the window was closed, create a fullscreen frameless on-top window
    const win = new BrowserWindow({
      x,
      y,
      width,
      height,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      show: false,
      thickFrame: false,
      hasShadow: false,
      roundedCorners: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    })

    screenshotWindow = win
    attachConsoleForwarding(win)

    win.on('closed', () => {
      screenshotWindow = null
      capturedImageDataUrl = null
    })

    if (DEV_SERVER_URL) {
      await win.loadURL(DEV_SERVER_URL + '?screenshotWindow=1')
    } else {
      await win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
        query: { screenshotWindow: '1' },
      })
    }

    isCapturing = false
    return { ok: true }
  } catch (err) {
    isCapturing = false
    return { ok: false, error: err instanceof Error ? err.message : t('Failed to create the screenshot window') }
  }
}

/**
 * Close the screenshot: hide the window and keep the DOM waiting, so the next screenshot opens
 * instantly.
 */
export function closeScreenshotWindow(): void {
  if (screenshotWindow && !screenshotWindow.isDestroyed()) {
    screenshotWindow.hide()
  }
  capturedImageDataUrl = null
  capturedSystemRects = []
  isCapturing = false
}

/**
 * Destroy the screenshot window for real (called on app exit).
 */
export function destroyScreenshotWindow(): void {
  if (screenshotWindow && !screenshotWindow.isDestroyed()) {
    screenshotWindow.destroy()
  }
  screenshotWindow = null
  capturedImageDataUrl = null
  capturedSystemRects = []
  isCapturing = false
}

export function registerScreenshotIpc(): void {
  // 1. Trigger the system-level fullscreen screenshot window
  rpcMain.handle('screenshot:open', async () => openScreenshotWindow())

  // 1.1 Sync the system-level hotkey: called when the renderer rebinds or on startup load; the old combo stops working immediately
  rpcMain.handle('screenshot:set-shortcut', (_e, combo: unknown) => {
    if (typeof combo !== 'string') return { ok: false, error: 'invalid shortcut' }
    return setGlobalScreenshotShortcut(combo)
  })

  // 2. The screenshot window captures the current frozen desktop image
  rpcMain.handle('screenshot:getImage', () => {
    return capturedImageDataUrl
  })

  // 2.1 Get current screen and system window bounds (for window auto-snap/capture)
  rpcMain.handle('screenshot:getSystemRects', () => {
    return capturedSystemRects
  })

  // 3. Screenshot window first frame rendered; show and focus directly without animation (showInactive avoids the DWM open animation)
  rpcMain.on('screenshot:ready', () => {
    if (screenshotWindow && !screenshotWindow.isDestroyed()) {
      screenshotWindow.showInactive()
      screenshotWindow.focus()
    }
  })

  // 4. Exit / cancel screenshot
  rpcMain.on('screenshot:close', () => {
    closeScreenshotWindow()
  })

  // 5. Confirm: write to the native system clipboard and close the screenshot window
  rpcMain.handle('screenshot:confirm', async (_e, dataUrl: string) => {
    const res = await copyDataUrlToClipboard(dataUrl)
    closeScreenshotWindow()
    return res
  })

  // 6. Pin (on-top sticky note): create a separate system on-top native window directly in the main process; not part of the main window
  rpcMain.on('screenshot:pin', async (_e, pinnedItem: unknown) => {
    try {
      const item = pinnedItem as PinnedItemPayload
      if (item && item.dataUrl) {
        await openPinWindow(item)
      }
    } catch (err) {
      console.error('[Screenshot] pin window open error:', err)
      closeScreenshotWindow()
    }
  })

  // 6.1 Sticky window first-frame ready notice: close the fullscreen screenshot window at the same instant for a 100% seamless, unnoticed switch
  rpcMain.on('pin:ready', () => {
    closeScreenshotWindow()
  })

  // 7. Download / save the screenshot file
  rpcMain.handle('screenshot:save', async (_e, payload: { suggestedName?: string; dataUrl: string }) => {
    try {
      const win = hostWindow()
      const defPath = payload.suggestedName || `Screenshot_${Date.now()}.png`
      const res = await dialog.showSaveDialog(screenshotWindow || (win as BrowserWindow), {
        title: t('Save screenshot'),
        defaultPath: defPath,
        filters: [{ name: 'PNG Image', extensions: ['png'] }],
      })
      if (res.canceled || !res.filePath) return { ok: true, canceled: true }
      const base64Data = payload.dataUrl.replace(/^data:image\/\w+;base64,/, '')
      await fsp.writeFile(res.filePath, Buffer.from(base64Data, 'base64'))
      closeScreenshotWindow()
      return { ok: true, path: res.filePath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : t('Failed to save the screenshot') }
    }
  })
}
