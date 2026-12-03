/**
 * 插件运行日志（仅内存）。
 *
 * 插件跑在渲染层，`unyra.log` 除了照旧打到 DevTools，还会在这里留一份环形缓冲：
 * 插件详情页能直接看运行时输出，不必让用户开控制台。日志不落盘，进程退出即清空。
 */
import type { PluginLogLevel, PluginLogger } from './pluginApi'

export interface PluginLogEntry {
  seq: number
  at: number
  level: PluginLogLevel
  text: string
}

/** 每个插件最多留这么多条；详情页只画最近一段，内存占用可控 */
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
    // 循环引用 / getter 抛错时不能让日志本身把插件带崩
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

/** 追加一条日志；返回落下的条目（缓冲满了会挤掉最旧的一条） */
export function appendPluginLog(pluginId: string, level: PluginLogLevel, args: unknown[]): PluginLogEntry {
  const entry: PluginLogEntry = { seq: ++nextSeq, at: Date.now(), level, text: formatArgs(args) }
  const prev = logs.get(pluginId) ?? []
  logs.set(pluginId, [...prev.slice(-(PLUGIN_LOG_LIMIT - 1)), entry])
  notify(pluginId)
  return entry
}

/** 某个插件的日志快照（旧 → 新）。没有日志时返回共享的空数组，方便 useSyncExternalStore 判等 */
const EMPTY: PluginLogEntry[] = []
export function pluginLogsOf(pluginId: string): PluginLogEntry[] {
  return logs.get(pluginId) ?? EMPTY
}

export function clearPluginLogs(pluginId: string): void {
  if (!logs.has(pluginId)) return
  logs.set(pluginId, [])
  notify(pluginId)
}

/** 订阅某个插件的日志变化；返回取消函数 */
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
 * 构造可调用的 logger：`log('x')` 等价 info；另有 debug / info / warn / error。
 * 既写内存缓冲，也照旧打控制台（开发时还能在 DevTools 里看调用栈）。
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
