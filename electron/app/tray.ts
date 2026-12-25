/**
 * Owns the tray and close behavior: tray creation, minimize-to-tray, quit, and the interception that
 * decides "what closing the button does".
 *
 * The three module-level states (quitting / tray / trayHintShown) and the functions reading/writing
 * them live here; cross-module access (main.ts marking quit, icon.ts swapping the tray icon) goes
 * through the small read/write accessors below.
 */
import { app, BrowserWindow, Menu, Tray, dialog } from 'electron'
import { t } from '../i18n'
import { closeBehavior } from '../storage'
import { appIcon, appTaskbarIcon } from './icon'
import { mainWindow, showMainWindow } from './mainWindow'

/* ---------- Icon / tray / close behavior ---------- */

/** Actually quitting. The close interception lets through on this (see attachCloseGuard) */
let quitting = false

/** Marks "quitting". The assembly layer (before-quit in main.ts) uses it to release the close interception — the state stays in this module */
export function markQuitting(): void {
  quitting = true
}

let tray: Tray | null = null
/** Click handler for the latest tray balloon; cleared after click or replaced by the next balloon */
let balloonClickHandler: (() => void) | null = null

export interface TrayUnreadEntry {
  name: string
  count: number
}

export interface TrayUnreadInfo {
  count: number
  entries: TrayUnreadEntry[]
}

/** Unread summary computed by the renderer; both tray icon and menu read from here, shown only when count>0 */
let trayUnread: TrayUnreadInfo | null = null
let trayUnreadImage: Electron.NativeImage | null = null

function unreadTooltip(info: TrayUnreadInfo): string {
  const names = info.entries
    .slice(0, 3)
    .map((entry) => entry.name)
    .filter(Boolean)
    .join('、')
  return names
    ? t('Unyra · {0} unread · {1}', info.count, names)
    : t('Unyra · {0} unread', info.count)
}

/** Tray-only update: unread icon / normal icon and matching tooltip; restore the brand tooltip when count=0 */
export function setTrayUnread(image: Electron.NativeImage, info: TrayUnreadInfo | null): void {
  trayUnread = info && info.count > 0 ? info : null
  trayUnreadImage = trayUnread ? image : null
  if (!tray) return
  tray.setImage(trayUnread ? image.resize({ width: 16, height: 16 }) : image.resize({ width: 16, height: 16 }))
  tray.setToolTip(trayUnread ? unreadTooltip(trayUnread) : t('Unyra'))
  rebuildTrayMenu()
}

function initialTrayImage(): Electron.NativeImage {
  const source = trayUnreadImage ?? appTaskbarIcon()
  const small = source.resize({ width: 16, height: 16 })
  if (process.platform === 'darwin') small.setTemplateImage(true)
  return small.isEmpty() ? appTaskbarIcon() : small
}

/**
 * Tray icon: created as soon as the program starts, kept until exit.
 *
 * After "minimize to tray" the window is gone and the tray is the only entry point, so it cannot wait
 * for the first close to be created; the resident cost is one extra icon in the notification area, in
 * exchange for "knowing the program is still running even when the window disappeared".
 */
export function createTray(): void {
  if (tray) return
  // The notification area renders at 16px; downscale once ourselves for a sharper result than letting the system scale; the tray uses the badge variant with rounded plate
  const small = initialTrayImage()
  tray = new Tray(small)
  tray.setToolTip(trayUnread ? unreadTooltip(trayUnread) : t('Unyra'))
  rebuildTrayMenu()
  // Both single-click and double-click restore the window: both habits exist on Windows
  tray.on('click', () => showMainWindow())
  tray.on('double-click', () => showMainWindow())
  // Clicking the balloon notification also brings the window back — the point of a notification is "come back" (see showTrayBalloon)
  tray.on('balloon-click', () => {
    showMainWindow()
    const handler = balloonClickHandler
    balloonClickHandler = null
    handler?.()
  })
  // Explicitly listen for right-click to pop the context menu, keeping the tray menu responsive even when the Windows message loop is busy
  tray.on('right-click', () => {
    tray?.popUpContextMenu()
  })
}

/**
 * Build / rebuild the tray menu. Text goes through t(); when the renderer switches UI language, the
 * main process does not get React's re-render, so the `ui-locale` handler calls this again
 * (setContextMenu is idempotent); the tooltip is a pure brand word and does not change.
 */
export function rebuildTrayMenu(): void {
  if (!tray) return
  const unreadItems: Electron.MenuItemConstructorOptions[] = []
  if (trayUnread) {
    unreadItems.push({ label: t('{0} agents unread', trayUnread.count), enabled: false })
    for (const entry of trayUnread.entries.slice(0, 5)) {
      unreadItems.push({
        label: `${entry.name || t('Agents')} · ${t('{0}', entry.count)}`,
        enabled: false,
      })
    }
    unreadItems.push({ type: 'separator' })
  }
  tray.setContextMenu(
    Menu.buildFromTemplate([
      ...unreadItems,
      { label: t('Show main window'), click: () => showMainWindow() },
      { label: t('Hide to tray'), click: () => hideToTray() },
      { type: 'separator' },
      { label: t('Quit'), click: () => quitApp() },
    ]),
  )
}

/**
 * Tray instance. For icon.ts: after the renderer draws the new icon, the tray icon is swapped too (see
 * applyAppIcon). The state stays in this module, so only this one read accessor is opened.
 */
export function currentTray(): Tray | null {
  return tray
}

/**
 * Tray balloon notification. The guard agent's distraction warnings and privacy cutoffs go through it,
 * not `new Notification()`: WinRT toast notifications require the AppUserModelID registered in the
 * system (only present after packaged install); on a dev unpackaged instance the AUMID is an unregistered
 * empty token, and the toast is **silently dropped** by Windows — that is the "turned on strict focus
 * but no notification arrives" case. Balloons (rendered as toast on Win10+) do not depend on AUMID
 * registration, and show in both dev and packaged; the "minimize to tray" hint uses this path too.
 *
 * The balloon must carry its own icon (NIIF_USER): without it the toast's lower-left icon shows the
 * **process icon** — on a dev unpackaged instance that is Electron's default logo; the app's icon
 * appears only after install.
 *
 * Returns whether it actually sent: false if no tray or non-Windows; the caller falls back to
 * Notification.
 */
export function showTrayBalloon(
  title: string,
  body: string,
  options: { silent?: boolean; onClick?: () => void } = {},
): boolean {
  if (!tray || process.platform !== 'win32') return false
  try {
    balloonClickHandler = options.onClick ?? null
    tray.displayBalloon({
      title,
      content: body,
      icon: appIcon().resize({ width: 32, height: 32 }),
      noSound: !!options.silent,
    })
    return true
  } catch {
    balloonClickHandler = null
    // The system disabled balloon notifications (Focus Assist / notification settings): not an error; let the caller use the fallback
    return false
  }
}

let trayHintShown = false

/**
 * Minimize to tray: hide only the window; process, render state, and the answer currently running are
 * kept. On the first minimize, show a balloon — the window vanishing with no message would make users
 * think the program was closed. The closed window can be passed explicitly (close interception);
 * otherwise fall back to mainWindow().
 */
export function hideToTray(targetWin?: BrowserWindow): void {
  const win = targetWin && !targetWin.isDestroyed() ? targetWin : mainWindow()
  if (!win) return
  win.hide()
  if (trayHintShown || process.platform !== 'win32') return
  trayHintShown = true
  try {
    tray?.displayBalloon({
      title: t('Unyra is still running in the background'),
      content: t('Click the tray icon to reopen the window; right-click it to quit.'),
      icon: appIcon().resize({ width: 32, height: 32 }),
    })
  } catch {
    // The system disabled balloon notifications: not an error, no retry either
  }
}

/*
 * Both the double-click safety valve and the fallback dialog state are isolated per window: the valve
 * guards against "consecutive closes of the same window" — closing window B within 1.5 s after closing
 * A should not be misjudged as a force quit (auxiliary windows coexist normally); tests hanging multiple
 * fake windows serially also rely on this isolation to avoid cross-contamination. Fallback timers go
 * into one unified Set, cleared all at once when the renderer answers the close prompt
 * (window:closeDecision).
 */
const lastCloseAt = new WeakMap<BrowserWindow, number>()
const closeFallbackTimers = new Set<NodeJS.Timeout>()

export function clearCloseFallback(): void {
  for (const timer of closeFallbackTimers) clearTimeout(timer)
  closeFallbackTimers.clear()
}

/** Quit: release the close interception first, then hand to Electron's normal quit flow (which triggers before-quit) */
export function quitApp(): void {
  clearCloseFallback()
  quitting = true
  app.quit()
}

/**
 * Close interception: what happens after clicking the close button is decided by "close behavior"
 * (see closeBehavior in storage.ts).
 *
 * In all three cases the default behavior must be blocked first — once the window really closes,
 * "minimize to tray" becomes impossible. "Ask" hands off to the renderer's dialog: the dialog is drawn
 * by the app itself, matching the style of other popups, and can carry a "don't ask again" checkbox (see
 * src/components/CloseDialog.tsx). When the renderer is already gone there is nothing to ask; quit
 * directly, so a window that cannot be closed is not left behind.
 */
export function attachCloseGuard(win: BrowserWindow): void {
  win.on('close', (event) => {
    if (quitting) return

    const now = Date.now()
    // Safety valve 1: if the same window receives close requests twice within 1.5 s (double-click X), treat as emergency force quit
    if (now - (lastCloseAt.get(win) ?? 0) < 1500) {
      console.warn('[tray] User double-clicked the close button quickly: safety valve forced quit')
      quitApp()
      return
    }
    lastCloseAt.set(win, now)

    event.preventDefault()
    const policy = closeBehavior()
    if (policy === 'close') {
      quitApp()
      return
    }
    if (policy === 'tray') {
      hideToTray(win)
      return
    }
    if (win.isDestroyed() || win.webContents.isDestroyed() || win.webContents.isCrashed()) {
      quitApp()
      return
    }

    clearCloseFallback()
    win.webContents.send('window:closeRequested')

    // Safety valve 2: if the renderer cannot complete the close decision within 2.5 s due to main-thread freeze/load, fall back to the main-process native dialog
    const fallbackTimer = setTimeout(() => {
      closeFallbackTimers.delete(fallbackTimer)
      if (win.isDestroyed() || quitting) return

      try {
        const choice = dialog.showMessageBoxSync(win, {
          type: 'question',
          buttons: [t('Quit the app'), t('Hide to tray'), t('Cancel')],
          defaultId: 0,
          cancelId: 2,
          title: t('Close the app'),
          message: t('Close Unyra?'),
          detail: t('The interface did not respond to the close request in time. You can quit directly, or keep running in the tray.'),
        })
        if (choice === 0) {
          quitApp()
        } else if (choice === 1) {
          hideToTray(win)
        }
      } catch {
        quitApp()
      }
    }, 2500)
  })
}
