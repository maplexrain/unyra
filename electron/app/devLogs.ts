/**
 * Log hub for the dev console: main-process console capture, main-window renderer console forwarding,
 * ring buffer, and real-time subscriptions.
 *
 * This file **does not touch window lifecycle** (opening windows lives in devConsoleWindow.ts): the
 * main-window renderer's console-message is attached from windows.ts, and the main-process console is
 * installed once at the earliest point in main.ts startup. The console can thus replay earlier logs
 * from the buffer when opened late, and pushes them in real time while open.
 */
import { format } from 'node:util'
import type { BrowserWindow } from 'electron'
import type { DevLogEntry, DevLogLevel, DevLogSource } from '../../shared/ipc'

const MAX_ENTRIES = 2_000
const MAX_TEXT = 16_000

/**
 * Chromium's own `content-visibility` diagnostics, not app logs.
 *
 * The page uses `content-visibility` for persistent tabs and top-level blocks in teaching documents;
 * certain layout reads make Blink force-render inside a display-locked subtree. It logs the same
 * warning to console every time, and Electron forwards the renderer console verbatim to the terminal,
 * flooding the screen while editing documents. Chrome itself caps at 50 messages followed by
 * `Further messages will be suppressed.`, but the forwarding layer pulls all of them in. They carry
 * no actionable app-side information (real slow layouts are seen in the trace), so they are dropped
 * uniformly in both the terminal and the dev console buffer.
 */
export function isContentVisibilityNoise(text: string): boolean {
  return text.trimStart().startsWith('Rendering was performed in a subtree hidden by content-visibility.')
}

let entries: DevLogEntry[] = []
let nextId = 1
const listeners = new Set<(entry: DevLogEntry) => void>()
let mainCaptureInstalled = false

/** Truncate over-long logs, so a giant object inspect does not overflow the ring buffer. */
function clip(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text
}

/** Fold multiple console arguments into one line per util.format rules (%s, objects, Error all readable). */
export function formatLogText(args: unknown[]): string {
  if (args.length === 0) return ''
  try {
    return clip(format(...args))
  } catch {
    return clip(args.map((arg) => (arg instanceof Error ? arg.stack ?? arg.message : String(arg))).join(' '))
  }
}

/**
 * Write one log entry. Exported for log capture and tests; empty messages do not take buffer space.
 * A subscriber error must not break the main-process log chain in return — that entry is dropped
 * silently here.
 */
export function recordDevLog(
  source: DevLogSource,
  level: DevLogLevel,
  text: string,
  origin?: string,
): DevLogEntry | null {
  const body = clip(text)
  if (!body.trim()) return null
  const entry: DevLogEntry = {
    id: nextId++,
    ts: Date.now(),
    source,
    level,
    text: body,
    ...(origin ? { origin } : {}),
  }
  entries.push(entry)
  if (entries.length > MAX_ENTRIES) entries = entries.slice(entries.length - MAX_ENTRIES)
  for (const listener of [...listeners]) {
    try {
      listener(entry)
    } catch {
      // If the subscriber (window destroyed / page reloaded) cannot receive it, that is fine; the log chain must not break
    }
  }
  return entry
}

/** Snapshot of the current buffer. The console window replays this first on open, then receives updates via subscription. */
export function devLogSnapshot(): DevLogEntry[] {
  return entries.map((entry) => ({ ...entry }))
}

/** Subscribe to new logs. Returns an unsubscribe function; must be called when the window closes. */
export function subscribeDevLogs(listener: (entry: DevLogEntry) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Main-process console → log buffer.
 *
 * stdout/stderr are not replaced: almost every module in the main process goes through console;
 * replacing these methods suffices and does not affect Electron's own terminal output. Repeated calls
 * are idempotent.
 *
 * `[renderer] ...` is the copy attachConsoleForwarding in windows.ts echoes **renderer-process**
 * logs to the main-process terminal; real renderer logs are already captured directly by
 * attachRendererLogForwarding. It is skipped here, otherwise every entry appears twice in the console.
 */
export function installMainLogCapture(): void {
  if (mainCaptureInstalled) return
  mainCaptureInstalled = true

  const methods: Array<{ name: 'log' | 'info' | 'debug' | 'warn' | 'error'; level: DevLogLevel }> = [
    { name: 'log', level: 'log' },
    { name: 'info', level: 'info' },
    { name: 'debug', level: 'debug' },
    { name: 'warn', level: 'warn' },
    { name: 'error', level: 'error' },
  ]

  for (const { name, level } of methods) {
    const original = console[name].bind(console)
    console[name] = (...args: unknown[]) => {
      const text = formatLogText(args)
      if (text && !text.startsWith('[renderer] ')) recordDevLog('main', level, text)
      original(...args)
    }
  }
}

/** New signature of renderer console-message: a single details event object. */
type RendererConsoleDetails = {
  message?: string
  level?: 'debug' | 'info' | 'warning' | 'error'
  lineNumber?: number
  sourceId?: string
}

function levelOf(level: RendererConsoleDetails['level']): DevLogLevel {
  if (level === 'error') return 'error'
  if (level === 'warning') return 'warn'
  if (level === 'info') return 'info'
  return 'debug'
}

/** Keep only source file name and line number, not the full local absolute path — one line of the dev console fits. */
function originOf(sourceId: string | undefined, line: number | undefined): string | undefined {
  if (!sourceId) return undefined
  const clean = sourceId.split(/[?#]/)[0]
  const name = clean.split(/[\\/]/).pop()
  return name ? `${name}:${line ?? 0}` : undefined
}

/**
 * Main-window renderer console → log buffer. Attached to the main window only (satellite windows do
 * not appear here); must be called before the page loads, so early startup errors are captured too.
 */
export function attachRendererLogForwarding(win: BrowserWindow): void {
  win.webContents.on('console-message', (details) => {
    const text = details.message ?? ''
    if (!text || isContentVisibilityNoise(text)) return
    recordDevLog('renderer', levelOf(details.level), text, originOf(details.sourceId, details.lineNumber))
  })
}
