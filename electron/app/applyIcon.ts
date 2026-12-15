/**
 * Applies a rendered icon (drawn by the renderer's lib/appIcon from logo.svg) to the window and tray.
 *
 * Why it was moved out of icon.ts: this one task touches both the window (taskbar / Alt-Tab) and the
 * tray, while icon.ts also has to expose appIcon() to the tray side — importing each other would
 * create a cycle. After the split the dependency direction is one-way: applyIcon → tray → icon.
 *
 * icon.ts still re-exports the original name (`export { applyAppIcon } from './applyIcon'`), so
 * callers that import from there (electron/app/ipc.ts) are unaffected.
 */
import { app, BrowserWindow } from 'electron'
import { currentTray } from './tray'

/**
 * Apply a rendered icon to both the window (taskbar / Alt-Tab) and the tray.
 * On Windows the window icon is used; on macOS the dock icon goes through app.dock (platform
 * convention usually pins the dock icon, but here it follows the user: it swaps with the theme).
 */
export function applyAppIcon(image: Electron.NativeImage): void {
  if (process.platform === 'darwin') {
    app.dock?.setIcon(image)
    return
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.setIcon(image)
  }
  // Tray icons are rendered at 16px (same sizing as createTray)
  currentTray()?.setImage(image.resize({ width: 16, height: 16 }))
}
