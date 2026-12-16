/**
 * Regression for api.mcp argument normalization (field feedback from the agent
 * forwarded by the user on 2026-12-03).
 *
 * Key lesson: `wrapApi` passes the api implementation **one array of arguments**,
 * not spread arguments. The previous version wrote the callback as `(server, tool, args)`,
 * so call / readResource / prompt received the whole array and validation always failed —
 * it reported "tool name must be specified" even though one was passed, and an unknown
 * server silently fell back to the first one.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { installMcp } from '../src/agent/sandbox/api/mcp'
import type { McpServerConfig } from '../shared/ipc/mcp'

const weather: McpServerConfig = { id: 'weather', name: '天气', transport: 'stdio', command: 'npx', args: ['-y', 'x'] }
const files: McpServerConfig = { id: 'files', transport: 'stdio', command: 'npx' }

type Req = { method: string; params?: unknown }
let calls: Req[] = []

function fakeBridge() {
  return {
    call: async (req: Req & { config: McpServerConfig }) => {
      calls.push({ method: req.method, params: req.params })
      const p = (req.params ?? {}) as { name?: string; arguments?: Record<string, unknown> }
      switch (req.method) {
        case 'tools':
          return { ok: true, result: { tools: [{ name: 'get_weather', inputSchema: {} }] } }
        case 'callTool':
          if (p.arguments?.city === '漳州') {
            return {
              ok: true,
              result: { isError: true, content: [{ type: 'text', text: '错误: 地理编码失败: 无法找到城市: 漳州' }] },
            }
          }
          return { ok: true, result: { content: [{ type: 'text', text: '27.9°C' }] } }
        case 'resources':
          return {
            ok: false,
            error: '服务器「weather」未声明 resources 能力（initialize 声明的能力：tools），不能 resources/list',
          }
        case 'readResource':
          return {
            ok: false,
            error: '服务器「weather」未声明 resources 能力（initialize 声明的能力：tools），不能 resources/read',
          }
        case 'ping':
          return { ok: true, result: {} }
        case 'close':
          return { ok: true, result: { closed: false, note: '当前没有在跑的连接，下次调用会重新握手' } }
        case 'raw':
          return { ok: true, result: { echo: req.params } }
        default:
          return { ok: false, error: 'unknown method ' + req.method }
      }
    },
  }
}

function build(list: McpServerConfig[]): Record<string, (...a: unknown[]) => unknown> {
  ;(globalThis as unknown as { window: unknown }).window = { mojiNative: { mcp: fakeBridge() } }
  const api: Record<string, unknown> = {}
  installMcp(api, { mcp: () => list } as never, [])
  return api.mcp as Record<string, (...a: unknown[]) => unknown>
}

describe('api.mcp 入参归一化', () => {
  beforeEach(() => {
    calls = []
  })

  it('call 位置形态真的把 tool / arguments 传了下去', async () => {
    const mcp = build([weather])
    const r = (await mcp.call('weather', 'get_weather', { city: 'Zhangzhou', days: 1 })) as {
      ok: boolean
      tool?: string
    }
    expect(r.ok).toBe(true)
    expect(r.tool).toBe('get_weather')
    expect(calls.at(-1)).toEqual({ method: 'callTool', params: { name: 'get_weather', arguments: { city: 'Zhangzhou', days: 1 } } })
  })

  it('call 对象形态同样可用', async () => {
    const mcp = build([weather])
    const r = (await mcp.call({ server: 'weather', tool: 'get_weather', arguments: { city: 'Zhangzhou' } })) as { ok: boolean }
    expect(r.ok).toBe(true)
    expect(calls.at(-1)?.method).toBe('callTool')
  })

  it('没取到 tool 时回显收到了什么，而不是一句「要指定 tool 名」', async () => {
    const mcp = build([weather])
    const r = (await mcp.call('weather')) as { ok: boolean; error?: string; got?: unknown }
    expect(r.ok).toBe(false)
    expect(r.error).toContain('got no tool name')
    expect(r.error).toContain('received args')
    expect(r.got).toEqual({ server: 'weather', tool: null })
  })

  it('server 拼错 / 传非字符串都报错，不再静默落到唯一那台', async () => {
    const mcp = build([weather])
    const wrong = (await mcp.tools('nope')) as { ok: boolean; error?: string }
    expect(wrong.ok).toBe(false)
    expect(wrong.error).toContain('No such MCP server: nope')
    expect(wrong.error).toContain('weather')
    expect(calls.length).toBe(0)

    const bad = (await mcp.tools(123)) as { ok: boolean; error?: string }
    expect(bad.ok).toBe(false)
    expect(bad.error).toContain('must be a string')
  })

  it('多台服务器时省略 server 必须报错，不许默认取第一台', async () => {
    const mcp = build([weather, files])
    const r = (await mcp.tools()) as { ok: boolean; error?: string }
    expect(r.ok).toBe(false)
    expect(r.error).toContain('specify one with server')
    expect(r.error).toContain('weather')
    expect(r.error).toContain('files')
  })

  it('列表类统一回 items（不再套一层 result.tools）', async () => {
    const mcp = build([weather])
    const r = (await mcp.tools('weather')) as { ok: boolean; items?: Array<{ name: string }>; result?: unknown }
    expect(r.ok).toBe(true)
    expect(r.items?.[0]?.name).toBe('get_weather')
    expect(r.result).toBeUndefined()
  })

  it('能力缺失的错误原样带上服务器与能力说明', async () => {
    const mcp = build([weather])
    const r = (await mcp.resources('weather')) as { ok: boolean; error?: string }
    expect(r.ok).toBe(false)
    expect(r.error).toContain('未声明 resources 能力')
    expect(r.error).toContain('weather')
  })

  it('工具返回 isError 记为失败，错误文本进 error、原包留在 result、hint 列可用工具', async () => {
    const mcp = build([weather])
    const r = (await mcp.call('weather', 'get_weather', { city: '漳州' })) as {
      ok: boolean
      error?: string
      hint?: string
      result?: { isError?: boolean }
    }
    expect(r.ok).toBe(false)
    expect(r.error).toContain('地理编码失败')
    expect(r.result?.isError).toBe(true)
    expect(r.hint).toContain('Available tools: get_weather')
  })

  it('readResource / prompt 的位置形态也能把第二个参数送进去', async () => {
    const mcp = build([weather])
    const rr = (await mcp.readResource('weather', 'file:///x')) as { ok: boolean; error?: string }
    expect(rr.ok).toBe(false)
    expect(rr.error).toContain('未声明 resources 能力')
    expect(calls.at(-1)).toEqual({ method: 'readResource', params: { uri: 'file:///x' } })
  })

  it('raw 按 JSON-RPC 原样递 method + params，并拦住握手/通知', async () => {
    const mcp = build([weather])
    const r = (await mcp.raw('weather', 'tools/list', {})) as { ok: boolean }
    expect(r.ok).toBe(true)
    expect(calls.at(-1)).toEqual({ method: 'raw', params: { method: 'tools/list', params: {} } })

    const denied = (await mcp.raw('weather', 'initialize', {})) as { ok: boolean; error?: string }
    expect(denied.ok).toBe(false)
    expect(denied.error).toContain('cannot use initialize')
  })

  it('close 把真实的 closed 值透出来（没有连接时不是假成功）', async () => {
    const mcp = build([weather])
    const r = (await mcp.close('weather')) as { ok: boolean; result?: { closed: boolean; note?: string } }
    expect(r.ok).toBe(true)
    expect(r.result?.closed).toBe(false)
    expect(r.result?.note).toContain('重新握手')
  })
})
