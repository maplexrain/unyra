/**
 * Generic main-process IPC: proxy allowlist, window control, native open/save dialogs, screenshots,
 * devtools, and the two PDF export channels. Each submodule's registerXxxIpc is wired up here.
 *
 * Channel names pair with the shapes exposed in preload (see electron/preload.ts); check there before
 * changing them.
 */
import { rpcMain } from '../rpc/main'
import { registerElectronRpc } from '../rpc/bridge'
import { app, BrowserWindow, desktopCapturer, dialog, nativeImage, Notification, screen, session, shell } from 'electron'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { canOpenExternal } from '../link-core'
import { setLocale, t } from '../i18n'
import { registerPluginIpc } from '../plugins'
import { registerPluginExtrasIpc } from '../pluginExtras'
import { allowedHostList, setAllowedHosts } from '../proxy'
import { closeBehavior, markLocalOwnWrite, registerStorageIpc, setCloseBehavior, setUiLocale, uiLocale } from '../storage'
import { registerUpdateIpc } from '../update'
import { registerCapabilitiesIpc } from '../capabilities'
import { registerMiscRpc } from '../../backend/rpc/common'
import { registerExamIpc } from './examWindow'
import { applyAppIcon } from './applyIcon'
import { rebuildAppMenu, logoSvgPath, appIcon } from './icon'
import { showMainWindow, flashMainWindow, mainWindow } from './windows'
import { rebuildTrayMenu, hideToTray, quitApp, showTrayBalloon, clearCloseFallback, setTrayUnread } from './tray'
import { pdfFooter, pdfPageSize, saveFilters } from './exportPdf'
import type { ExportPdfPayload } from './exportPdf'
import { copyDataUrlToClipboard } from './clipboardHelper'
import { queryImeViaHelper, setImeViaHelper } from './screenHelperHost'

/* ---------- IPC ---------- */

function focusedWindow(): BrowserWindow | null {
  const win = BrowserWindow.getFocusedWindow()
  if (win && !win.isDestroyed()) return win
  return mainWindow()
}

function targetWindow(event?: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): BrowserWindow | null {
  if (event) {
    const senderWin = BrowserWindow.fromWebContents(event.sender)
    if (senderWin && !senderWin.isDestroyed()) return senderWin
  }
  return focusedWindow()
}

export function registerIpc(): void {
  registerMiscRpc(registerElectronRpc, {
    getProxyHosts: allowedHostList,
    setProxyHosts: setAllowedHosts,
  })

  /**
   * UI language change (`ui-locale`; see setUiLocale in preload). The renderer owns the language state;
   * this follows along (setLocale activates the main-process t(), then rebuilds the app menu and tray
   * menu — both idempotent, repeated calls are free), and persists it on the way: language is
   * machine-bound (global.yaml), so next launch the renderer reads it directly instead of waiting for
   * another push here.
   */
  rpcMain.on('ui-locale', (_e, l: string) => {
    setLocale(l)
    setUiLocale(l)
    rebuildAppMenu()
    rebuildTrayMenu()
  })
  // The renderer reads the stored value once at launch (see loadUiLocale in src/lib/uiLocale)
  rpcMain.handle('ui-locale:get', () => uiLocale())

  /**
   * IME auto-switch (vim normal mode wants English passthrough; see src/lib/imeSwitch): goes through the
   * resident screenHelper (recognizes the **foreground window's** keyboard layout HKL — the host window
   * itself); read-back / switch are dispatch only; returns null/false when the helper is absent
   * (non-win32, WebUI).
   */
  rpcMain.handle('ime:get', () => queryImeViaHelper())
  rpcMain.handle('ime:set', (_e, hkl: unknown) =>
    setImeViaHelper(typeof hkl === 'number' && Number.isFinite(hkl) ? hkl : 0),
  )

  // Global settings and local file read/write (window.mojiNative.storage)
  registerStorageIpc()
  // Plugin directory: list / read source / toggle (window.mojiNative.plugins; see electron/plugins.ts)
  registerPluginIpc()
  // Second batch of plugin channels: small KV store and generic HTTP (see electron/pluginExtras.ts)
  registerPluginExtrasIpc()
  // Model capabilities (TTS / STT / OCR / Files API; see electron/capabilities/): three integrations
  // after DeepSeek or a user-hosted local adapter, network calls originate in the main process (renderer CSP cannot reach the external network)
  registerCapabilitiesIpc()

  // Auto-update (window.mojiNative.update)
  registerUpdateIpc()

  // Exam window (second BrowserWindow): open window, state push, event forwarding (see the "exam window" section)
  registerExamIpc()

  rpcMain.handle('window:isMaximized', (event) => targetWindow(event)?.isMaximized() ?? false)
  rpcMain.on('window:minimize', (event) => targetWindow(event)?.minimize())
  rpcMain.on('window:toggleMaximize', (event) => {
    const win = targetWindow(event)
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  rpcMain.on('window:close', (event) => targetWindow(event)?.close())

  /*
   * Guard distraction warning "flash on top" (see flashMainWindow in mainWindow.ts): send-type is
   * enough — whether pinned needs no receipt; whatever the warning must do, the renderer already did.
   */
  rpcMain.on('window:flashTop', () => flashMainWindow())

  /**
   * The renderer explicitly asks to "open this URL in the system browser".
   *
   * Two ends of the same thing as the three hardenLinks rules: those block **accidents** (clicking a
   * link and swapping the UI), this one carries **explicit intent** (the component knows this URL should
   * go out), saving a "navigate then get blocked" round trip. The URL still goes through canOpenExternal
   * first: the renderer can be modified via devtools, so this boundary cannot rely on its good behavior
   * alone.
   */
  rpcMain.handle('shell:openExternal', (_e, url: unknown) => {
    if (typeof url !== 'string' || !canOpenExternal(url)) return false
    void shell.openExternal(url)
    return true
  })

  /**
   * One system-level notification. Used by the guard agent's distraction warnings and privacy cutoffs:
   * when the user is distracted they are usually in another app (that is how the guard captures the
   * distracted scene), and in-app popups are invisible then.
   *
   * Windows uses the tray balloon (showTrayBalloon): WinRT toast needs a registered AUMID to show, and is
   * silently dropped on a dev unpackaged instance; balloons show in both dev and packaged, and clicking
   * them also brings the main window to the front. Other platforms use Notification, clicking calls
   * showMainWindow.
   *
   * Together with the push, shell.beep() plays a system cue: toast is silent by default, and in a
   * distraction scenario the user is watching another app, so sound is the half that actually reaches
   * them. The fallback Notification may carry its own sound (macOS/Windows both have defaults); set
   * silent and let beep play it uniformly, to avoid two overlapping chimes.
   */
  rpcMain.handle('notify', (_e, payload: unknown) => {
    const p = (payload ?? {}) as { title?: unknown; body?: unknown; silent?: unknown; tag?: unknown }
    if (typeof p.title !== 'string' || !p.title.trim()) return { ok: false, error: t('Missing notification title') }
    const title = p.title
    const body = typeof p.body === 'string' ? p.body : ''
    const silent = p.silent === true
    const tag = typeof p.tag === 'string' && p.tag ? p.tag : undefined
    const onClick = () => {
      if (!tag) return
      try {
        if (!_e.sender.isDestroyed()) _e.sender.send('window:notifyClick', tag)
      } catch {
        // Window / renderer gone: focusing the main window is enough
      }
    }
    if (!showTrayBalloon(title, body, { silent, onClick })) {
      if (!Notification.isSupported()) return { ok: false, error: t('Notifications are not supported on this system') }
      const n = new Notification({ title, body, icon: appIcon(), silent })
      n.on('click', () => {
        showMainWindow()
        onClick()
      })
      n.show()
    }
    if (!silent) shell.beep()
    return { ok: true }
  })

  /**
   * Runtime icon drawing (lib/appIcon): the main process sends the raw SVG and receives the rendered
   * PNG; drawing happens on the renderer canvas (the main process has no DOM, and nativeImage cannot
   * parse SVG either).
   */
  rpcMain.handle('app:logoSource', () => {
    try {
      return fs.readFileSync(logoSvgPath(), 'utf-8')
    } catch {
      return ''
    }
  })
  rpcMain.handle('app:setAppIcon', (_e, dataUrl: unknown) => {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png')) return false
    const image = nativeImage.createFromDataURL(dataUrl)
    if (image.isEmpty()) return false
    applyAppIcon(image)
    return true
  })
  /**
   * Tray unread: the icon is drawn by the renderer (red dot, themed plate both there); the main
   * process only handles setting it, tooltip, and context menu. On count=0 it uses the normal icon and
   * clears the unread summary.
   */
  rpcMain.handle('app:setTrayUnread', (_e, payload: unknown) => {
    if (!payload || typeof payload !== 'object') return false
    const record = payload as Record<string, unknown>
    const icon = typeof record.icon === 'string' ? record.icon : ''
    if (!icon.startsWith('data:image/png')) return false
    const image = nativeImage.createFromDataURL(icon)
    if (image.isEmpty()) return false
    const count = typeof record.count === 'number' && Number.isFinite(record.count) ? Math.max(0, Math.floor(record.count)) : 0
    const entries = Array.isArray(record.entries)
      ? record.entries
          .filter((entry): entry is { name: string; count: number } => Boolean(entry) && typeof entry === 'object')
          .map((entry) => ({
            name: typeof (entry as { name?: unknown }).name === 'string' ? (entry as { name: string }).name.trim() : '',
            count:
              typeof (entry as { count?: unknown }).count === 'number'
                ? Math.max(0, Math.floor((entry as { count: number }).count))
                : 0,
          }))
          .filter((entry) => entry.count > 0)
      : []
    setTrayUnread(image, count > 0 ? { count, entries } : null)
    return true
  })

  /**
   * The renderer's answer to the close prompt.
   * When remember ("don't ask again" checked in the dialog) is true, store this choice directly as the
   * policy and do not ask next time.
   */
  rpcMain.handle('window:closeDecision', (_e, action: unknown, remember: unknown) => {
    clearCloseFallback()
    if (remember === true && (action === 'close' || action === 'tray')) setCloseBehavior(action)
    if (action === 'tray') hideToTray()
    else if (action === 'close') quitApp()
    return { ok: true as const, behavior: closeBehavior() }
  })

  /** "Minimize to tray now" in the settings panel: unrelated to close policy, available anytime */
  rpcMain.on('window:hideToTray', () => hideToTray())

  /** Cue sound (api.tiktok): Electron's built-in shell.beep, to call the user's attention back */
  rpcMain.on('window:beep', () => {
    shell.beep()
  })

  /**
   * Document-area screenshot (api.ui.screenshot): the renderer supplies a rectangle relative to the
   * window content area, and capturePage captures by it (coordinates are DIP, same scale as
   * getBoundingClientRect CSS pixels). No rectangle captures the whole window. Returns a PNG data URL;
   * saving into the resource library is the renderer's job.
   */
  rpcMain.handle('window:capture', async (event, rect: unknown) => {
    const win = targetWindow(event)
      if (!win || win.isDestroyed()) return { ok: false as const, error: t('No available window') }
    try {
      const r = (rect ?? {}) as { x?: unknown; y?: unknown; width?: unknown; height?: unknown }
      const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
      const x = num(r.x)
      const y = num(r.y)
      const width = num(r.width)
      const height = num(r.height)
      const image =
        x !== undefined && y !== undefined && width !== undefined && height !== undefined && width > 0 && height > 0
          ? await win.webContents.capturePage({ x, y, width, height })
          : await win.webContents.capturePage()
      if (image.isEmpty()) return { ok: false as const, error: t('The screenshot came out empty') }
      return { ok: true as const, dataUrl: image.toDataURL() }
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : t('Screenshot failed') }
    }
  })

  /**
   * Toolbox: fullscreen / desktop screenshot (supports main-process multi-monitor desktop capture and
   * main-window fallback).
   */
  rpcMain.handle('tools:capture-screen', async () => {
    try {
      const primaryDisplay = screen.getPrimaryDisplay()
      const { width, height } = primaryDisplay.bounds
      const scaleFactor = primaryDisplay.scaleFactor || 1
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: {
          width: Math.round(width * scaleFactor),
          height: Math.round(height * scaleFactor),
        },
      })
      if (sources && sources.length > 0 && sources[0].thumbnail && !sources[0].thumbnail.isEmpty()) {
        return { ok: true as const, dataUrl: sources[0].thumbnail.toDataURL() }
      }
      const win = focusedWindow()
      if (win && !win.isDestroyed()) {
        const image = await win.webContents.capturePage()
        if (!image.isEmpty()) {
          return { ok: true as const, dataUrl: image.toDataURL() }
        }
      }
      return { ok: false as const, error: t("Couldn't capture the screen") }
    } catch (err) {
      try {
        const win = focusedWindow()
        if (win && !win.isDestroyed()) {
          const image = await win.webContents.capturePage()
          if (!image.isEmpty()) {
            return { ok: true as const, dataUrl: image.toDataURL() }
          }
        }
      } catch {}
      return { ok: false as const, error: err instanceof Error ? err.message : t('Screenshot failed') }
    }
  })

  /**
   * Toolbox: write the screenshot image directly to the native system clipboard.
   */
  rpcMain.handle('tools:copy-image', async (_e, dataUrl: string) => {
    return copyDataUrlToClipboard(dataUrl)
  })

  /**
   * Toolbox: save the screenshot to the local filesystem.
   */
  rpcMain.handle('tools:save-image', async (event, payload: { suggestedName?: string; dataUrl: string }) => {
    try {
      const win = targetWindow(event)
      const defPath = path.join(
        app.getPath('pictures') || app.getPath('downloads'),
        payload.suggestedName || `Screenshot_${Date.now()}.png`,
      )
      const res = await dialog.showSaveDialog(win ? win : (undefined as unknown as BrowserWindow), {
        title: t('Save screenshot'),
        defaultPath: defPath,
        filters: [{ name: 'PNG Image', extensions: ['png'] }],
      })
      if (res.canceled || !res.filePath) return { ok: true as const, canceled: true }
      const base64Data = payload.dataUrl.replace(/^data:image\/\w+;base64,/, '')
      await fsp.writeFile(res.filePath, Buffer.from(base64Data, 'base64'))
      return { ok: true as const, path: res.filePath }
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : t('Failed to save the screenshot') }
    }
  })

  /**
   * Toolbox: screen-recorder placeholder.
   */
  rpcMain.handle('tools:record-screen', async () => {
    return { ok: false as const, error: t('Screen recording tool is not available yet') }
  })

  /**
   * Devtools ("Developer" tab in settings).
   *
   * If already open, close first then reopen: after a detached devtools window is covered by another
   * window, focus() alone cannot reliably bring it to the front; closing and reopening guarantees a new
   * window, definitely on top. Close is async, so wait for devtools-closed before opening — an immediate
   * open is ignored.
   */
  rpcMain.on('window:devtools', (event) => {
    const win = targetWindow(event)
    if (!win) return
    const wc = win.webContents
    const open = (): void => {
      if (win.isDestroyed()) return
      wc.openDevTools({ mode: 'detach', activate: true })
    }
    if (wc.isDevToolsOpened()) {
      wc.once('devtools-closed', open)
      wc.closeDevTools()
    } else {
      open()
    }
  })

  // Native "save file": the renderer gives the suggested filename and content; the on-disk path is left to the system dialog
  rpcMain.handle(
    'file:saveText',
    async (
      event,
      payload: { suggestedName?: string; content: string; title?: string; filters?: unknown },
    ) => {
      const win = targetWindow(event)
      const suggestedName = String(payload?.suggestedName ?? 'unyra.json')
      const title = typeof payload?.title === 'string' && payload.title.trim() ? payload.title.trim() : t('Export')
      const { canceled, filePath } = await dialog.showSaveDialog(win ?? undefined!, {
        title,
        defaultPath: suggestedName,
        // Extension filter comes from the caller (export docs want md / html); without it the result is still JSON, matching the old behavior
        filters: saveFilters(payload?.filters) ?? [
          { name: 'JSON', extensions: ['json'] },
          { name: t('All files'), extensions: ['*'] },
        ],
      })
      if (canceled || !filePath) return { ok: false as const, canceled: true as const }
      try {
        await fsp.writeFile(filePath, String(payload?.content ?? ''), 'utf-8')
        // The save-as target may happen to be in the watched list (overwriting a same-name file): record it so the watcher does not treat it as an external change
        markLocalOwnWrite(filePath)
        return { ok: true as const, path: filePath }
      } catch (err) {
        return { ok: false as const, error: err instanceof Error ? err.message : t('Write failed') }
      }
    },
  )

  // Native "save binary file" (e.g. .unr target package)
  rpcMain.handle(
    'file:saveBinary',
    async (
      event,
      payload: { suggestedName?: string; data: Uint8Array | string; title?: string; filters?: unknown },
    ) => {
      const win = targetWindow(event)
      const suggestedName = String(payload?.suggestedName ?? 'goal.unr')
      const title = typeof payload?.title === 'string' && payload.title.trim() ? payload.title.trim() : t('Export target')
      const { canceled, filePath } = await dialog.showSaveDialog(win ?? undefined!, {
        title,
        defaultPath: suggestedName,
        filters: saveFilters(payload?.filters) ?? [
          { name: 'Unyra Goal Package (*.unr)', extensions: ['unr'] },
          { name: t('All files'), extensions: ['*'] },
        ],
      })
      if (canceled || !filePath) return { ok: false as const, canceled: true as const }
      try {
        const buf = typeof payload?.data === 'string' ? Buffer.from(payload.data, 'base64') : Buffer.from(payload?.data)
        await fsp.writeFile(filePath, buf)
        markLocalOwnWrite(filePath)
        return { ok: true as const, path: filePath }
      } catch (err) {
        return { ok: false as const, error: err instanceof Error ? err.message : t('Write failed') }
      }
    },
  )

  /*
   * Export PDF: the renderer sends a self-styled HTML; the main process lays it out once in a **hidden
   * window** and prints to PDF.
   *
   * Why not the renderer's window.print(): that prints the whole app UI (sidebar, chat bar, tabs all
   * included), requires the user to pick a printer, and yields paper not a file. printToPDF is "one HTML
   * in, one PDF buffer out" — far more controllable and non-disruptive.
   *
   * Three details were all learned the hard way:
   * - drop the HTML to a temp file before loadFile: small files do not matter, but exports with embedded
   *   images easily exceed 2 MB, and Chromium stalls data: URL navigation at that size;
   * - the hidden window uses a **separate session** (moji-export, in-memory, not persisted): the production
   *   CSP injection attaches only to the default session (see installLocalFileCsp), so exports need not
   *   be bound by the app's constraints;
   * - the window runs no scripts (javascript: false): exports have no script to begin with; one less
   *   channel, one less risk. Note did-finish-load and printToPDF are unrelated to page scripts;
   *   disabling it does not affect output.
   */
  rpcMain.handle('file:exportPdf', async (event, payload: ExportPdfPayload) => {
    const html = typeof payload?.html === 'string' ? payload.html : ''
    if (!html) return { ok: false as const, error: t('Nothing to export') }
    const win = targetWindow(event)
    const suggestedName = String(payload?.suggestedName ?? 'unyra.pdf')
    const { canceled, filePath } = await dialog.showSaveDialog(win ?? undefined!, {
      title: t('Export PDF'),
      defaultPath: suggestedName,
      filters: [
        { name: t('PDF document'), extensions: ['pdf'] },
        { name: t('All files'), extensions: ['*'] },
      ],
    })
    if (canceled || !filePath) return { ok: false as const, canceled: true as const }

    const tmp = path.join(
      app.getPath('temp'),
      'moji-export-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8) + '.html',
    )
    let sheet: BrowserWindow | null = null
    try {
      await fsp.writeFile(tmp, html, 'utf-8')
      sheet = new BrowserWindow({
        show: false,
        webPreferences: {
          session: session.fromPartition('moji-export'),
          javascript: false,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      })
      await sheet.loadFile(tmp)
      // Images are data: URLs and finish parsing with the document; wait one more beat here so font metrics and pagination settle
      await new Promise((resolve) => setTimeout(resolve, 120))
      const data = await sheet.webContents.printToPDF({
        printBackground: true,
        pageSize: pdfPageSize(payload?.pageSize),
        landscape: payload?.landscape === true,
        margins: { top: 0.6, bottom: 0.62, left: 0.62, right: 0.62 },
        displayHeaderFooter: payload?.pageNumbers === true,
        headerTemplate: '<div></div>',
        footerTemplate: pdfFooter(),
      })
      await fsp.writeFile(filePath, data)
      return { ok: true as const, path: filePath, bytes: data.length }
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : t('PDF export failed') }
    } finally {
      if (sheet && !sheet.isDestroyed()) sheet.destroy()
      await fsp.unlink(tmp).catch(() => undefined)
    }
  })
}
