/**
 * Plugin runtime logs (in-memory only).
 *
 * Plugins run in the renderer; besides hitting DevTools as usual, `unyra.log` keeps a
 * ring buffer here: the plugin details page can read runtime output directly, without
 * asking the user to open the console. Logs aren't persisted; they clear when the
 * process exits.
 */
import type { PluginLogLevel, PluginLogger } from './pluginApi'

export interface PluginLogEntry {
  seq: number
  at: number
  level: PluginLogLevel
  text: string
}

/** Max entries kept per plugin; the details page only draws the recent segment, keeping memory usage bounded */
export const PLUGIN_LOG_LIMIT = 200
const ARG_MAX_CHARS = 1200
const ENTRY_MAX_CHARS = 4000

const logs = new Map<string, PluginLogEntry[]>()
const listeners = new Map<string, Set<() => void>>()
let nextSeq = 0

function oneLine(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof Error) return value.stack || `${value.name}: ${value.message}`
  if (value === undefined) return 'undefined'
  if (value === null) return 'null'
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  try {
    const json = JSON.stringify(value)
    return json === undefined ? String(value) : json
  } catch {
    // On circular references / throwing getters, the log itself mustn't take the plugin down
    return Object.prototype.toString.call(value)
  }
}

function formatArgs(args: unknown[]): string {
  const text = args
    .map((arg) => {
      const part = oneLine(arg)
      return part.length > ARG_MAX_CHARS ? part.slice(0, ARG_MAX_CHARS) + '…' : part
    })
    .join(' ')
  return text.length > ENTRY_MAX_CHARS ? text.slice(0, ENTRY_MAX_CHARS) + '…' : text
}

function notify(pluginId: string): void {
  const set = listeners.get(pluginId)
  if (!set) return
  for (const fn of set) fn()
}

/** Append one log entry; returns the stored entry (when the buffer is full, the oldest entry is pushed out) */
export function appendPluginLog(pluginId: string, level: PluginLogLevel, args: unknown[]): PluginLogEntry {
  const entry: PluginLogEntry = { seq: ++nextSeq, at: Date.now(), level, text: formatArgs(args) }
  const prev = logs.get(pluginId) ?? []
  logs.set(pluginId, [...prev.slice(-(PLUGIN_LOG_LIMIT - 1)), entry])
  notify(pluginId)
  return entry
}

/** Snapshot of one plugin's logs (old → new). Returns the shared empty array when there are none, so useSyncExternalStore can compare by equality */
const EMPTY: PluginLogEntry[] = []
export function pluginLogsOf(pluginId: string): PluginLogEntry[] {
  return logs.get(pluginId) ?? EMPTY
}

export function clearPluginLogs(pluginId: string): void {
  if (!logs.has(pluginId)) return
  logs.set(pluginId, [])
  notify(pluginId)
}

/** Subscribe to a plugin's log changes; returns an unsubscribe function */
export function subscribePluginLogs(pluginId: string, fn: () => void): () => void {
  let set = listeners.get(pluginId)
  if (!set) {
    set = new Set()
    listeners.set(pluginId, set)
  }
  set.add(fn)
  return () => {
    const current = listeners.get(pluginId)
    if (!current) return
    current.delete(fn)
    if (!current.size) listeners.delete(pluginId)
  }
}

/**
 * Build a callable logger: `log('x')` is equivalent to info; there are also debug /
 * info / warn / error. It writes the memory buffer and still hits the console as usual
 * (the call stack is visible in DevTools during development).
 */
export function createPluginLogger(pluginId: string): PluginLogger {
  const write = (level: PluginLogLevel, args: unknown[]) => {
    appendPluginLog(pluginId, level, args)
    console[level](`[plugin:${pluginId}]`, ...args)
  }
  const logger = ((...args: unknown[]) => write('info', args)) as PluginLogger
  logger.debug = (...args: unknown[]) => write('debug', args)
  logger.info = (...args: unknown[]) => write('info', args)
  logger.warn = (...args: unknown[]) => write('warn', args)
  logger.error = (...args: unknown[]) => write('error', args)
  return logger
}
