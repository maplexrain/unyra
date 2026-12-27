/**
 * Electron main process.
 *
 * Responsibilities:
 * 1. Create windows (size/position memory) and lifecycle;
 * 2. Serve the `llm-proxy://` protocol: all renderer AI requests are forwarded through here, bypassing
 *    the browser's CORS and "immutable request headers" restrictions (see proxy.ts);
 * 3. Provide native capabilities the renderer cannot reach: native open/save file dialogs;
 * 4. Persist data: read/write global settings and the user data directory (see storage.ts);
 * 5. Auto-update: fetch new versions from the public release repo and download in the background (see
 *    update.ts);
 * 6. Shell behavior: window icon, tray, and what closing the button does per "close behavior".
 *
 * The renderer runs with contextIsolation + sandbox and reaches these capabilities only through the
 * preload-exposed window.mojiNative (see preload.ts).
 *
 * Implementation is split by responsibility under electron/app/; this file keeps only main() and
 * assembly (the order below is startup order):
 *   startup.ts     dev server URL, startup traces, single-instance gate
 *   windowState.ts window size/position memory
 *   windows.ts     main window and page load, renderer trace recovery, console forwarding, external-link interception
 *   examWindow.ts  exam window (second BrowserWindow)
 *   devConsoleWindow.ts dev console (separate BrowserWindow; logs see devLogs.ts)
 *   tray.ts        tray, minimize to tray, quit, close interception
 *   icon.ts        app icon and app menu
 *   ipc.ts         generic IPC registration
 *   exportPdf.ts   PDF export parts and production CSP injection
 */

import { installRpcIpc } from './rpc/main'
import { app, protocol } from 'electron'
import { existsSync, renameSync } from 'node:fs'
import path from 'node:path'
import { registerProxyProtocol } from './proxy'
import { registerVideoIpc } from './video-net'
import { registerMediaRelayProtocol } from './media-relay'
import { registerPluginAssetProtocol } from './plugin-assets'
import { registerPdfProtocol } from './pdf-protocol'
import { registerMediaProtocol } from './media-protocol'
import { startUpdateChecks } from './update'
import { registerWebIpc } from './web'
import { bootSingleInstance, initStartupTrace, lap } from './app/startup'
import { listenDevQuit } from './app/devQuit'
import { createWindow, mainWindow, showMainWindow } from './app/windows'
import { setupWebBrowser } from './app/webSession'
import { closeExamWindow } from './app/examWindow'
import { installMainLogCapture } from './app/devLogs'
import { registerDevConsoleIpc } from './app/devConsoleWindow'
import { openScreenshotWindow, preloadScreenshotWindow, destroyScreenshotWindow, registerScreenshotIpc } from './app/screenshotWindow'
import { registerPinIpc } from './app/pinWindow'
import { startGlobalScreenshotShortcut, stopGlobalScreenshotShortcut } from './app/screenHelperHost'
import { createTray, markQuitting } from './app/tray'
import { appUserModelId } from './app/identity'
import { installAppMenu } from './app/icon'
import { registerIpc } from './app/ipc'
import { installLocalFileCsp } from './app/exportPdf'
import { cleanupAllProcesses, registerBaseIpc } from './base/ipc'
import { registerLanIpc } from './lan/ipc'
import { lanServer } from './lan/server'
import { registerLinkIpc } from './lan/linkIpc'
import { linkServer } from './lan/linkServer'
import { registerDesignPreviewIpc, startDesignPreview, stopDesignPreview } from './designPreview/server'

/* ---------- Startup tracing ---------- */

/**
 * Time above this line (Electron bootstrap + parsing/evaluating this file, including all imports) belongs
 * to no code segment and can only be viewed as a whole: reflected indirectly by the main:eval trace.
 * Does nothing when MOJI_STARTUP_TRACE is off.
 */
installMainLogCapture()
initStartupTrace()

/* ---------- Single instance ---------- */

// The gate and "why it must block" are explained in app/startup.ts
bootSingleInstance(main)

function main(): void {
  // Global fallback: uncaught exceptions are logged only; do not silently crash the whole app
  process.on('uncaughtException', (err) => console.error('[main] uncaughtException:', err))
  process.on('unhandledRejection', (reason) => console.error('[main] unhandledRejection:', reason))

  // Graceful shutdown channel for the dev script (stdin sentinel → app.quit(); see app/devQuit.ts):
  // without it, stopping Electron in dev can only force-kill, leaving the cache with dirty pages and a disk_cache error on next first launch
  listenDevQuit()

  // Privileged protocol registration must happen before app ready.
  // corsEnabled + supportFetchAPI + stream are all required:
  // without corsEnabled, the renderer's fetch still blocks this protocol under same-origin policy.
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'llm-proxy',
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
    },
    {
      // Media relay for video playback (see media-relay.ts): `<video>` cannot send custom request headers,
      // the platform CDN checks Referer, so the stream is forwarded by the main process with headers. stream + standard are required for media long connections
      scheme: 'media-relay',
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
    },
    {
      // Read-only protocol for plugin assets/ (see plugin-assets.ts): the settings page gets URLs via unyra.asset()
      scheme: 'unyra-plugin',
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
    },
    {
      // PDF source and pdf.js assets (see pdf-protocol.ts): pdf.js cannot fetch file:// in a worker,
      // so it must be given an address with stream + supportFetchAPI; Range works on this protocol too
      scheme: 'moji-pdf',
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
    },
    {
      // Local video / audio playback (see media-protocol.ts): <video> must stream with Range instead
      // of taking a whole 300MB file as a base64 data URL; stream is what makes long media work
      scheme: 'moji-media',
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
    },
  ])

  installRpcIpc()
  registerIpc()
  // Dev console (dev:open / dev:logs; see app/devConsoleWindow): like other IPC,
  // it must be attached before app ready — the settings page may click "open console" at any time
  registerDevConsoleIpc()
  registerScreenshotIpc()
  registerPinIpc()
  // Web fetch: only the web:fetch channel (see electron/web). Placed here because, like other IPC,
  // the handler must be attached before app ready — the renderer may ask very early
  registerWebIpc()
  // Video learning (experimental): source-plugin API requests (video:fetch) and media-stream registration (video:openStream),
  // see electron/video-net. Attached the same "tab may ask anytime" way
  registerVideoIpc()
  // LAN interop server and mobile file transfer (QR direct connect and intent requests)
  registerLanIpc()
  // LAN link pairing (device discovery / 4-digit code / bearer token auth)
  registerLinkIpc()
  lap('main:ipc')

  /*
   * The user data directory is **pinned** to %APPDATA%\unyra.
   *
   * Why not rely on the default: the default is app.getName(), which takes the productName (if present)
   * or name from the package.json written into the app at packaging time. Changing the display name once
   * could move this value along, so an existing user's teaching docs, conversations, and material all
   * "disappear" — files are still on disk; the program just looks in a different directory. Pinning it
   * means renaming can never touch data.
   *
   * Existing installs upgraded from moji-notes: the whole directory is moved over on first launch
   * (same-drive rename, instant; global.yaml, sessions, all user data, and voice models are inside, one
   * move activates all). When old and new directories coexist (e.g. an old version run again after the
   * move), the new directory wins; no merge is done. If the move fails (directory in use, etc.), fall
   * back to the old directory — better an older path than data that looks lost.
   *
   * The --user-data-dir seam is kept: scripts/startup-trace.mjs uses it to write data to a temp
   * directory, so one startup test does not flip through real user data (that command line takes
   * precedence over the default here).
   */
  if (!app.commandLine.hasSwitch('user-data-dir')) {
    const appData = app.getPath('appData')
    const next = path.join(appData, 'unyra')
    const legacy = path.join(appData, 'moji-notes')
    if (existsSync(next) || !existsSync(legacy)) {
      app.setPath('userData', next)
    } else {
      try {
        renameSync(legacy, next)
        app.setPath('userData', next)
      } catch {
        app.setPath('userData', legacy)
      }
    }
  }

  // Windows taskbar, notifications, and pinned items group by AppUserModelID; without this,
  // they group under "Electron" and the icon becomes Electron's too.
  // Packaged builds use the appId (matching installer-created shortcuts); source runs use another one — both reasons in app/identity
  app.setAppUserModelId(appUserModelId(app.isPackaged))

  app.whenReady().then(() => {
    lap('main:ready')
    registerProxyProtocol()
    registerMediaRelayProtocol()
    registerPluginAssetProtocol()
    registerPdfProtocol()
    registerMediaProtocol()
    installLocalFileCsp()
    installAppMenu()
    registerBaseIpc()
    // Design preview built-in service: read-only external component canvas on 127.0.0.1, starting at port 51900.
    registerDesignPreviewIpc()
    void startDesignPreview()
    // LAN link server: always listening while the desktop app runs so the mobile app can expose itself on the LAN
    void linkServer.start({ version: app.getVersion() })
    // Built-in browser session and guard (web tabs): partition, UA spoofing, permissions, popups, and shortcut forwarding
    setupWebBrowser()
    /*
     * Open the window before building the tray (neither awaited).
     *
     * The tray step reads the image, downscales it, and builds a native icon: measured 13–15 ms; blocking
     * window open on it is a wasted wait. Moving it after the window overlaps it with page load, which the
     * user cannot notice — no one touches the tray before the window minimizes to it. Runtime icon swap is
     * unaffected: that comes back after the renderer's first frame (see lib/appIcon), far later than here.
     */
    createWindow()
    createTray()
    lap('main:tray')
    /*
     * Register the global system-level screenshot shortcut: pressing the user's current screenshot
     * binding in any app raises the screenshot (handled by the screenHelper keyboard hook; default F1,
     * dispatched dynamically after rebind)
     */
    void startGlobalScreenshotShortcut(() => {
      void openScreenshotWindow()
    })

    /*
     * Silently prewarm the screenshot window (load the render bundle ahead, dropping screenshot raise
     * from 1.2s to an instant 80ms open)
     */
    setTimeout(() => {
      void preloadScreenshotWindow()
    }, 1200)

    /*
     * Update check goes last, and it waits a few more seconds itself (see update.ts): first paint and
     * data load should finish first. The whole chain is async; on failure it leaves only a state record —
     * no popup, no blocking, no impact on the current version.
     */
    startUpdateChecks()
  })

  app.on('window-all-closed', () => {
    void lanServer.stop()
    void stopDesignPreview()
    cleanupAllProcesses()
    if (process.platform !== 'darwin') app.quit()
  })
  // Really quitting (tray menu, system shutdown, or policy is "close directly"):
  // release the close interception, otherwise the window blocks itself and the program cannot exit
  app.on('before-quit', () => {
    stopGlobalScreenshotShortcut()
    destroyScreenshotWindow()
    void lanServer.stop()
    void stopDesignPreview()
    cleanupAllProcesses()
    markQuitting()
    // The exam window's "ask once before close" interception must also release for the exit flow: otherwise it blocks itself,
    // and the process stays hung by an orphan window (the user clicked exit in the main window but nothing happened)
    closeExamWindow('quit')
  })
  app.on('activate', () => {
    if (!mainWindow()) createWindow()
    else showMainWindow()
  })
  // Icon clicked again: bring the window back (it may be sitting in the tray; focus alone cannot call it out)
  app.on('second-instance', () => showMainWindow())
}