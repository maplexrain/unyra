/**
 * Owns "which window is the main window" and bringing it to the front.
 *
 * Why it was moved out of windows.ts: the tray side needs these two functions (clicking the tray
 * icon brings the window back), while windows.ts needs the tray side's attachCloseGuard — importing
 * each other would cycle. These two functions depend only on electron itself, so keeping them in the
 * middle is cleanest.
 *
 * windows.ts still re-exports the original names (`export { mainWindow, showMainWindow } from './mainWindow'`),
 * so callers importing from there are unaffected.
 */
import { BrowserWindow } from 'electron'

let mainWin: BrowserWindow | null = null

/**
 * Register the main-window reference.
 * Injected when the main window is created and cleared on destroy; makes main-window lookup precise
 * and reliable, so auxiliary windows (e.g. the silently prewarmed fullscreen screenshot window,
 * pinned sticker window, exam window) are not mistakenly picked via getAllWindows()[0].
 */
export function setMainWindow(win: BrowserWindow | null): void {
  mainWin = win
}

/** Main window. Returns the main-window instance precisely. */
export function mainWindow(): BrowserWindow | null {
  if (mainWin && !mainWin.isDestroyed()) return mainWin
  const fallback = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
  return fallback ?? null
}

export function showMainWindow(): void {
  const win = mainWindow()
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

/*
 * "Flash-on-top" for the distraction-guard warning: pin the window to the top and show it, but do
 * **not steal focus**.
 *
 * Why not show()+focus(): Windows has a foreground lock (only the foreground process may transfer
 * focus); when the guard warns, the foreground is usually another app, and a hard focus is either
 * rejected by the system or behaves unpredictably. setAlwaysOnTop + showInactive need no focus
 * permission — the window simply floats above everything; the user sees it, clicks once, and focus
 * returns naturally.
 *
 * On-top is a **warning**, not a **state**: it is released on focus regained (the user is back) or
 * timeout (15s, did not return); otherwise the window would stay on top while the user switches to
 * another window to look something up. A new warning restarts the timer.
 */
let flashTimer: NodeJS.Timeout | null = null

function endFlash(): void {
  if (flashTimer) {
    clearTimeout(flashTimer)
    flashTimer = null
  }
  const win = mainWindow()
  if (win && !win.isDestroyed()) {
    win.setAlwaysOnTop(false)
    win.removeListener('focus', endFlash)
  }
}

export function flashMainWindow(ms = 15_000): void {
  const win = mainWindow()
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.setAlwaysOnTop(true)
  win.showInactive()
  // Detach before re-attaching: two consecutive warnings must not stack listeners; endFlash is idempotent, extra passes are harmless
  win.removeListener('focus', endFlash)
  win.once('focus', endFlash)
  if (flashTimer) clearTimeout(flashTimer)
  flashTimer = setTimeout(endFlash, ms)
}
