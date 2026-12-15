/**
 * Graceful shutdown channel for dev (scripts/dev.mjs ↔ main process), over the spawn IPC channel.
 *
 * Why it must exist: when the dev script stops Electron, Windows only offers hard termination
 * (child.kill() is TerminateProcess; taskkill /T /F even more so) — the main process' before-quit
 * cleanup and the Chromium disk-cache teardown never get to run. If the cache index closes with dirty
 * pages, the next **first launch** logs `Critical error found -8` / `No file for …` in
 * net\disk_cache\blockfile, and the startup log carries this defect for ages, looking like the
 * runtime failed to start the first time.
 *
 * Channel design: the dev script opens an extra IPC channel at spawn (stdio channel 4, 'ipc'); on
 * stop/restart it child.send('dev:quit'), and on receipt here we app.quit() so windows, cache
 * flush, MCP sessions, and child processes all take the normal exit path. If the script process dies
 * outright (terminal closed entirely, etc.) the channel disconnects, and 'disconnect' quits the
 * same way — no orphan left holding the single-instance lock.
 *
 * Why not stdin: the Electron main process' process.stdin **is EOF as soon as it opens** (fd 0 is
 * taken away early in startup; observed END+CLOSE ~30ms after boot, detached or not). It receives no
 * sentinel, and EOF cannot serve as a "script died" signal either — the first version used it as the
 * orphan guard and exited on launch. The spawn 'ipc' channel is the only transport verified working
 * here (sentinel delivery and parent-death disconnect both tested).
 */
import { app } from 'electron'
import { isDev } from './startup'

/** Shutdown sentinel: this message from the dev script (stopElectron) over the IPC channel */
const QUIT_SENTINEL = 'dev:quit'

/** dev only: attach the IPC-channel sentinel and disconnect listeners. Called early in main(), does not depend on app ready. */
export function listenDevQuit(): void {
  if (!isDev || typeof process.send !== 'function') return
  process.on('message', (m) => {
    if (m === QUIT_SENTINEL) app.quit()
  })
  // Channel dropped = dev script died: quit alongside it; do not linger as an unowned orphan holding the single-instance lock
  process.on('disconnect', () => app.quit())
}
