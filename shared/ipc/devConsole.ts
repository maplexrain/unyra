/**
 * IPC contract for the developer console: log entries from the main process and the main window's
 * renderer, plus the open-window receipt.
 *
 * Used by: electron/app/devLogs.ts produces and buffers the entries, electron/app/devConsoleWindow.ts
 * opens and pushes them; preload's devConsole group and DevConsoleWindow in the renderer consume them.
 */

export type DevLogSource = 'main' | 'renderer'
export type DevLogLevel = 'debug' | 'log' | 'info' | 'warn' | 'error'

/** One developer-console log entry. id increases monotonically; the renderer uses it for dedupe and ordering. */
export interface DevLogEntry {
  id: number
  ts: number
  source: DevLogSource
  level: DevLogLevel
  text: string
  /** Source location of a renderer log (file:line); main-process logs have none */
  origin?: string
}

/** Receipt for opening the developer console. reused means no new window was created, the existing one was focused. */
export interface DevConsoleOpenResult {
  ok: boolean
  reused?: boolean
  error?: string
}
