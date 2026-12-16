/**
 * Plugin runtime logs (in-memory only): ring buffer, levels, subscription, and clearing.
 * Logs are the only data source for the plugin detail page; capacity or circular references
 * must not crash the plugin.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import {
  PLUGIN_LOG_LIMIT,
  appendPluginLog,
  clearPluginLogs,
  createPluginLogger,
  pluginLogsOf,
  subscribePluginLogs,
} from '../src/lib/pluginLogs'

beforeEach(() => {
  clearPluginLogs('p1')
})

describe('插件日志缓冲', () => {
  it('按插件隔离，级别与参数都记下来', () => {
    const log = createPluginLogger('p1')
    log('hello', 42, { a: 1 })
    log.warn('小心')
    log.error(new Error('炸了'))
    const entries = pluginLogsOf('p1')
    expect(entries).toHaveLength(3)
    expect(entries[0]).toMatchObject({ level: 'info' })
    expect(entries[0].text).toContain('hello 42')
    expect(entries[1]).toMatchObject({ level: 'warn', text: '小心' })
    expect(entries[2]).toMatchObject({ level: 'error' })
    expect(entries[2].text).toContain('炸了')
    expect(pluginLogsOf('p2')).toHaveLength(0)
  })

  it('超过上限只留最近 N 条', () => {
    for (let i = 0; i < PLUGIN_LOG_LIMIT + 5; i++) appendPluginLog('p1', 'debug', ['第 ' + i + ' 条'])
    const entries = pluginLogsOf('p1')
    expect(entries).toHaveLength(PLUGIN_LOG_LIMIT)
    expect(entries[0].text).toBe('第 5 条')
    expect(entries[entries.length - 1].text).toBe('第 ' + (PLUGIN_LOG_LIMIT + 4) + ' 条')
  })

  it('循环引用不会把日志本身带崩', () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(() => appendPluginLog('p1', 'info', [cyclic])).not.toThrow()
    expect(pluginLogsOf('p1')[0].text).toContain('Object')
  })

  it('订阅者收到变化，取消后不再收到；清空也通知', () => {
    const fn = vi.fn()
    const off = subscribePluginLogs('p1', fn)
    appendPluginLog('p1', 'info', ['一'])
    expect(fn).toHaveBeenCalledTimes(1)
    clearPluginLogs('p1')
    expect(fn).toHaveBeenCalledTimes(2)
    off()
    appendPluginLog('p1', 'info', ['二'])
    expect(fn).toHaveBeenCalledTimes(2)
  })
})
