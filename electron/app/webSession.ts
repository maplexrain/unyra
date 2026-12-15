/**
 * Session and guard for the built-in browser (web tabs; renderer side in src/components/learn/web).
 *
 * Web tabs use <webview>: the guest is a separate process, fully sandboxed by default (no node, no
 * preload script). This file manages three things around it:
 * 1. Session: the built-in browser uses `persist:web`; agent browser tabs use
 *    `persist:agent-{agentId}`, one per agent, with logins not mixed (see shared/agentWebScope).
 *    The UA always poses as a normal Chrome (the Electron/… token in Electron's default UA is
 *    outright rejected by sites like Google login).
 * 2. Permissions: geolocation, notifications, camera all denied; only clipboard write (the page's
 *    "copy" button) and page fullscreen are allowed.
 * 3. Egress: the guest's window.open / target=_blank / middle-click-open are all intercepted and
 *    opened as new in-app web tabs (handled by renderer openWebTab / openAgentWebTab); mailto goes to
 *    the system. App-level shortcuts (Ctrl+Q/W/L) cannot reach the DOM layer when focus is in the
 *    page, so they are intercepted from before-input-event and forwarded to the main window.
 *
 * No will-download handler: Electron's default system Save As dialog suffices.
 *
 * This file is the **facade**: all existing exports and assembly entry (setupWebBrowser) are kept;
 * mechanisms are split under ./webSession/ —
 * sessionPartition (persist:web partition constant) / sessionCdp (CDP debug-channel base + capture ring
 * buffer) / sessionSnapshot (page snapshot and controlled DOM ops) / sessionLogs (four log APIs +
 * waitFor/fastTranslate entry) / sessionTranslate (translation dispatcher and fast core) /
 * sessionEvents (pointer event bridge / new windows / context menu / shortcuts).
 */
import { join } from 'node:path'
import { app, session } from 'electron'
import type { Session } from 'electron'
import { WEB_PARTITION } from './webSession/sessionPartition'
import { isPluginWebPartition } from '../../shared/pluginWebview'
import { isAgentWebPartition } from '../../shared/agentWebScope'
import { startCapture } from './webSession/sessionCdp'
import { registerSnapshotIpc, snapshotRefs } from './webSession/sessionSnapshot'
import { registerLogIpc } from './webSession/sessionLogs'
import { attachGuestEventHandlers, registerGuestInputIpc } from './webSession/sessionEvents'
import { registerCaptureIpc } from './webSession/sessionCapture'

// Existing exports stay unchanged: this file also uses WEB_PARTITION during assembly; the two translate exports only forward.
export { WEB_PARTITION }
export { getTranslationDispatcher, fastTranslateCore } from './webSession/sessionTranslate'

/** Shared "normal Chrome"-like setup and permission allowlist for the built-in browser, plugin web, and agent browser partitions. */
function applyBrowserProfile(ses: Session): void {
  // Strip only the Electron/… suffix; use the real Chromium version, copy the rest of a normal Chrome desktop UA
  ses.setUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' +
      process.versions.chrome +
      ' Safari/537.36',
  )

  const allowed = new Set(['clipboard-sanitized-write', 'fullscreen'])
  ses.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(allowed.has(permission))
  })
  ses.setPermissionCheckHandler((_wc, permission) => allowed.has(permission))
}

const pluginSessions = new Set<string>()
const agentSessions = new Set<string>()

/**
 * Apply the same UA / permission allowlist when the agent-specific partition mounts for the first
 * time. A different partition does not mean different browser behavior — sites the agent opens must
 * still log in, copy, and go fullscreen; only cookies / cache are kept separately. Assembled once per
 * agent id to avoid duplicate permission listeners.
 */
function ensureAgentSession(partition: string): void {
  if (agentSessions.has(partition)) return
  agentSessions.add(partition)
  applyBrowserProfile(session.fromPartition(partition))
}

/** The plugin partition gets the same UA / permission allowlist on first mount; once per uuid. */
function ensurePluginSession(partition: string): void {
  if (pluginSessions.has(partition)) return
  applyBrowserProfile(session.fromPartition(partition))
  pluginSessions.add(partition)
}

export function setupWebBrowser(): void {
  const ses = session.fromPartition(WEB_PARTITION)
  registerSnapshotIpc()
  registerGuestInputIpc()
  registerLogIpc()
  registerCaptureIpc()

  applyBrowserProfile(ses)

  app.on('web-contents-created', (_e, contents) => {
    // Host (main window / exam window): strip all privileges before the webview attaches — defense in depth,
    // even if the renderer's properties were tampered with, the guest cannot reach node or the main window's preload script
    if (contents.getType() === 'window') {
      contents.on('will-attach-webview', (_e2, webPreferences, params) => {
        // Preload replaced with our own **minimal script** (electron/guestPreload: reports pointer events,
        // plus a context-menu callback that sends only the action name). node stays off, contextIsolation is on by default,
        // the page world cannot reach the preload world's ipcRenderer.
        webPreferences.preload = join(__dirname, 'guestPreload.cjs')
        webPreferences.nodeIntegration = false

        // Plugin web can only land in its own persist:plugin-{uuid}; agent browser tabs
        // only in their own persist:agent-{agentId} (scope isolated per agent; see shared/agentWebScope);
        // any other unknown partition falls back to the built-in browser partition, so a stray string does not open an orphan session.
        if (isPluginWebPartition(params.partition)) {
          ensurePluginSession(params.partition)
        } else if (isAgentWebPartition(params.partition)) {
          // One persistent partition per agent: login state / cookies / cache are not mixed with the user's browser or other agents
          ensureAgentSession(params.partition)
        } else {
          params.partition = WEB_PARTITION
        }
      })
      return
    }
    if (contents.getType() !== 'webview') return

    // The agent browser stays resident in the global host and keeps running in the background when the Dock collapses;
    // do not disable Chromium's background throttling, or hidden waitFor and page timers would be downscaled.
    contents.setBackgroundThrottling(false)

    // Start log capture as soon as the tab attaches (Runtime/Log/Network → ring buffer); cleared with the ledger when the tab is destroyed
    startCapture(contents)

    // Tab destroyed: detach the ref ledger on the way (keyed by wcId; keeping it would leave ghost keys)
    contents.once('destroyed', () => snapshotRefs.delete(contents.id))

    // New-window interception / context menu / shortcut forwarding: the webview event surface (sessionEvents)
    attachGuestEventHandlers(contents)
  })
}
