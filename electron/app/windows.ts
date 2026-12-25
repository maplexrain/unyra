/**
 * Owns the windows themselves: main-window creation and page load, recovery of renderer startup
 * traces, console forwarding, external-link interception, and the two "which window is main" queries.
 *
 * The exam window (second BrowserWindow) is not here; see examWindow.ts.
 */
import { app, BrowserWindow, desktopCapturer, screen, session, shell, type WebContents } from 'electron'
import path from 'node:path'
import { fitWindowBoundsToWorkAreas, type WorkArea } from './windowBounds'
import { canOpenExternal, linkAction } from '../link-core'
import { t } from '../i18n'
import { startupBackground } from '../storage'
import { DEV_SERVER_URL, flushStartupTrace, isDev, lap, setRendererMarks, startupTraced } from './startup'
import { attachWindowStatePersistence, loadWindowState } from './windowState'
import { appTaskbarIcon } from './icon'
import { attachCloseGuard } from './tray'
import { setMainWindow } from './mainWindow'
import { attachRendererLogForwarding, isContentVisibilityNoise } from './devLogs'

/* ---------- Windows ---------- */

/**
 * Display-media channel for the system audio visualizer (top-bar wave,
 * src/components/learn/SystemAudioWave.tsx): when the renderer's getDisplayMedia asks for
 * "screen + audio", the picture comes from the primary display and the audio from "system loopback"
 * (Windows WASAPI loopback) — the renderer stops the video track on arrival and actually consumes
 * only audio. No system picker pops up: this request serves only the wave, so the primary screen is
 * fixed.
 *
 * Strict focused screen monitoring (guard agent, see agent/guardRuntime) goes through the same
 * channel: if it wants picture only (audioRequested false), no loopback track is forced on — an
 * extra audio session is pure waste and may add another "sharing" indicator.
 */
function attachLoopbackAudio(): void {
  const supportsLoopback = process.platform === 'win32'
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    desktopCapturer
      .getSources({ types: ['screen'] })
      .then((sources) => {
        const primary = sources[0]
        if (!primary) {
          callback({})
          return
        }
        callback({
          video: primary,
          ...(request.audioRequested && supportsLoopback ? { audio: 'loopback' as const } : {}),
        })
      })
      .catch((err) => {
        console.warn('[main] desktopCapturer.getSources error:', err)
        callback({})
      })
  })
}

/** Displays ordered with the primary first (work areas are in DIP, same unit as BrowserWindow bounds). */
export function currentWorkAreas(): WorkArea[] {
  const all = screen.getAllDisplays()
  const primary = screen.getPrimaryDisplay()
  return [primary, ...all.filter((display) => display.id !== primary.id)].map((display) => ({
    x: display.workArea.x,
    y: display.workArea.y,
    width: display.workArea.width,
    height: display.workArea.height,
  }))
}

export async function createWindow(): Promise<void> {
  const state = await loadWindowState()
  const isMac = process.platform === 'darwin'
  // Restored bounds may come from a larger monitor or a disconnected display: always fit them
  // to the current work area before BrowserWindow sees them.
  const fitted = fitWindowBoundsToWorkAreas(state, currentWorkAreas(), { minWidth: 960, minHeight: 640 })

  const win = new BrowserWindow({
    x: fitted.x,
    y: fitted.y,
    width: fitted.width,
    height: fitted.height,
    minWidth: Math.min(960, fitted.width),
    minHeight: Math.min(640, fitted.height),
    // Background color applied before the first frame: themed to the saved theme, so dark themes (especially pure black) no longer flash white on startup
    backgroundColor: startupBackground(),
    title: t('Unyra'),
    // Window icon: what shows in the taskbar and Alt+Tab. A frameless window has no system title bar,
    // this is the only logo on the shell; otherwise Electron's default atom icon shows.
    // The taskbar uses the badge variant with rounded plate; the UI wordmark and notifications are unaffected.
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
      // Built-in browser web tabs (<webview>; see app/webSession and src/components/learn/web):
      // Only the host needs this toggle; the guest is a separate process, fully sandboxed by default
      webviewTag: true,
    },
  })

  setMainWindow(win)
  const keepOnScreen = (): void => {
    if (win.isDestroyed() || win.isMaximized() || win.isFullScreen()) return
    const bounds = win.getBounds()
    const next = fitWindowBoundsToWorkAreas(bounds, currentWorkAreas(), { minWidth: 960, minHeight: 640 })
    if (next.x !== bounds.x || next.y !== bounds.y || next.width !== bounds.width || next.height !== bounds.height) {
      win.setBounds(next)
    }
  }
  screen.on('display-removed', keepOnScreen)
  screen.on('display-metrics-changed', keepOnScreen)
  win.on('closed', () => {
    screen.removeListener('display-removed', keepOnScreen)
    screen.removeListener('display-metrics-changed', keepOnScreen)
    setMainWindow(null)
  })

  lap('main:window')

  if (state.isMaximized) win.maximize()

  // Hide first, show on ready-to-show: avoid a white flash
  win.once('ready-to-show', () => {
    lap('main:ready-to-show')
    win.show()
    lap('main:shown')
    captureRendererStartup(win)
  })

  attachWindowStatePersistence(win)
  attachCloseGuard(win)
  /** Push the maximized state to the renderer so the custom title-bar icons follow it */
  const pushMaximized = (): void => {
    if (!win.isDestroyed()) win.webContents.send('window:maximizeChange', win.isMaximized())
  }
  win.on('maximize', pushMaximized)
  win.on('unmaximize', pushMaximized)
  win.on('enter-full-screen', pushMaximized)
  win.on('leave-full-screen', pushMaximized)

  // External links go to the system browser: no new window, and the current window is not pushed away by the web page (see hardenLinks)
  hardenLinks(win.webContents)

  win.webContents.on('render-process-gone', (_e, details) => {
    console.error('[main] render-process-gone:', details.reason)
  })

  attachConsoleForwarding(win)
  // Save a copy of the main-window renderer console for the dev console; main window only, satellite windows do not enter this buffer
  attachRendererLogForwarding(win)

  // The loopback-audio display-media channel must be ready before page load (the renderer asks for it as soon as the wave starts)
  attachLoopbackAudio()

  if (DEV_SERVER_URL) {
    await win.loadURL(DEV_SERVER_URL)
  } else {
    await win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }
  lap('main:loadFile')

  /**
   * Open devtools automatically.
   *
   * Normally it does not pop up (an extra window on every startup is intrusive; the "Developer"
   * settings page can open it anytime). But to debug a white screen now: **always open in dev**; in
   * packaged builds open explicitly with `MOJI_DEVTOOLS=1` (PowerShell:
   * `$env:MOJI_DEVTOOLS='1'; npm start`). Delete this section after the debugging to restore.
   */
  if (isDev || process.env.MOJI_DEVTOOLS === '1') {
    win.webContents.openDevTools({ mode: 'detach' })
  }
}

/**
 * Fetch the renderer startup traces and persist them together with the main-process readings (only
 * active under MOJI_STARTUP_TRACE).
 *
 * Why wait before fetching: the two renderer "first frame done" marks are recorded via two rAF
 * layers, while ready-to-show only means the first frame's background has appeared; React's frame
 * may still be on its way.
 */
function captureRendererStartup(win: BrowserWindow): void {
  if (!startupTraced()) return
  setTimeout(() => {
    void (async () => {
      try {
        const raw = (await win.webContents.executeJavaScript(
          'globalThis.__mojiStartup ? JSON.stringify(globalThis.__mojiStartup()) : null',
        )) as string | null
        if (raw) setRendererMarks(JSON.parse(raw))
      } catch (err) {
        console.error('[startup] Renderer marks unavailable:', err)
      }
      lap('main:trace-end')
      flushStartupTrace()
      if (process.env.MOJI_STARTUP_TRACE_EXIT === '1') app.quit()
    })()
  }, 1500)
}

/**
 * Forward renderer console to the main-process terminal.
 *
 * White-screen failures often happen at the very earliest point of page scripts: the whole module
 * graph fails to evaluate (e.g. TDZ from a circular dependency), or the first-screen render throws.
 * By the time DevTools opens it is often too late; forwarding a copy to the terminal shows it at
 * launch. Satellite windows (study state / exam paper / settings) attach it too — those do not open
 * DevTools normally, so this is the only fallback when something goes wrong.
 *
 * Uses Electron's newer console-message event signature: a single details object with fields
 * message / level / lineNumber / sourceId. The old positional (level, message, line, sourceId) is
 * deprecated; keeping it would print a deprecation warning to the terminal.
 */
export function attachConsoleForwarding(win: BrowserWindow): void {
  win.webContents.on('console-message', (details) => {
    const text = details.message
    if (!text || isContentVisibilityNoise(text)) return
    const where = details.sourceId
      ? ' (' + String(details.sourceId).split('/').pop() + ':' + (details.lineNumber ?? 0) + ')'
      : ''
    if (details.level === 'error') console.error('[renderer] ' + text + where)
    else if (details.level === 'warning') console.warn('[renderer] ' + text + where)
    else console.log('[renderer] ' + text + where)
  })
}

/* ---------- External link interception ---------- */

/**
 * External-link interception (decision in electron/link-core; cases in tests/linkNav.test.ts).
 *
 * Three things together; missing any leaks:
 * 1. **target=_blank**: no in-app new window; hand to the system browser (markdown links have no
 *    target, so this covers only hand-written <a target="_blank"> in documents);
 * 2. **Main-frame navigation**: links without target land here when clicked — without a block the whole
 *    app UI is pushed away by that web page (the reported "external link opened inside the app" is
 *    exactly this case);
 * 3. **Subframe navigation**: super docs are iframes; clicking a link inside does not trigger #2, and
 *    without a block only that small area swaps pages — still "opened inside the app".
 *
 * Read-only external links, no user prompt: this is the default meaning of "clicked a link"; nothing
 * to negotiate.
 */
export function hardenLinks(contents: WebContents): void {
  contents.setWindowOpenHandler(({ url }) => {
    if (canOpenExternal(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  const handle = (event: { preventDefault: () => void }, frameUrl: string, target: string): void => {
    const action = linkAction(frameUrl, target)
    if (action === 'allow') return
    event.preventDefault()
    if (action === 'open' && canOpenExternal(target)) void shell.openExternal(target)
  }
  contents.on('will-navigate', (event, url) => handle(event, contents.getURL(), url))
  contents.on('will-frame-navigate', (event) => {
    if (event.isMainFrame) return
    handle(event, event.frame?.url ?? contents.getURL(), event.url)
  })
}

/* Which window is the main one and how to bring it to the front (including the guard-warning flash
   on top) live in ./mainWindow: the tray side needs them, while this file needs the tray side's
   attachCloseGuard; keeping them here would cycle with the tray. These names are still reachable from
   this file (re-exported below). */
export { mainWindow, setMainWindow, showMainWindow, flashMainWindow } from './mainWindow'
