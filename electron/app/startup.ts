/**
 * Two startup-stage concerns: resolving the dev-server URL and the single-instance gate.
 * The startup timing instrumentation still lives in electron/startup.ts and is re-exported here;
 * modules under app/ only recognize this one entry point.
 */
import { app } from 'electron'
export { flushStartupTrace, initStartupTrace, lap, setRendererMarks, startupTraced } from '../startup'

/** Vite dev-server URL; injected by scripts/dev.mjs. Absence means packaged build. */
export const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL
export const isDev = Boolean(DEV_SERVER_URL)

/**
 * Single-instance gate.
 *
 * The instance that gets the lock continues startup (start is the assembly entry, i.e. main in
 * main.ts); the other instance exits right here — it must not go further, or two processes would
 * write the same data directory concurrently.
 */
export function bootSingleInstance(start: () => void): void {
  // A second instance would concurrently write the same data directory (settings, docs); this must be blocked
  if (!app.requestSingleInstanceLock()) {
    // The exit reason must be visible: in dev this line is the only clue for "Electron exited (code 0)",
    // without it it looks like "the startup script broke / first launch failed"
    console.error('[startup] The single-instance lock is held: another instance is already running; exiting this one.')
    app.quit()
  } else {
    start()
  }
}
