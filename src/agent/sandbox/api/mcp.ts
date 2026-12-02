/**
 * MCP（Model Context Protocol）客户端在沙箱里的门面：`api.mcp.*`。
 *
 * 这是 **work 层固定 api**（所有 agent 都持有，role 层不给）：客户端本身在主进程
 * （stdio 要 child_process，见 electron/base/mcp.ts），这里只做三件事：
 * 1. 从 `opts.mcp()` 现取本 agent 配置的服务器（每次调用现算，改设置立刻生效）；
 * 2. 把「哪台服务器 + 要干什么」递过原生桥，拿主进程的回执；
 * 3. 把错误收成 `{ ok:false, error }`，并把**密钥（env / headers）留在主进程**，
 *    回执里只出现 id / name / transport。
 *
 * 覆盖完整 MCP 用法：列工具、调工具、列/读资源、列/取提示词、ping、关连接。
 * skill 走另一条路（frontmatter 自动注入 + files/process 现读现跑），不经过这里。
 */
import { wrapApi } from '../wrap'
import { getNativeMcp } from './native'
import type { SandboxCall, SandboxOptions } from '../types'
import type { McpCallResult, McpMethod, McpServerConfig } from '../../../../shared/ipc/mcp'

/** 从参数里取服务器 id：支持位置参数与对象两种写法 */
function serverArgOf(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim()
  if (raw && typeof raw === 'object') {
    const v = (raw as { server?: unknown; id?: unknown }).server ?? (raw as { id?: unknown }).id
    return typeof v === 'string' ? v.trim() : ''
  }
  return ''
}

export function installMcp(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  const servers = (): McpServerConfig[] => (opts.mcp?.() ?? []).filter((s) => s && s.id && s.enabled !== false)

  /** 选定一台服务器：给了 id 就按 id；没给且只有一台就当它；多台就报清楚 */
  const pick = (raw: unknown): { cfg?: McpServerConfig; error?: string } => {
    const list = servers()
    if (!list.length) return { error: '这个 agent 没有配置 MCP 服务器（去「智能体设置 → MCP」里加一台）' }
    const id = serverArgOf(raw)
    if (id) {
      const hit = list.find((s) => s.id === id)
      return hit ? { cfg: hit } : { error: '没有这台 MCP 服务器：' + id + '；现有：' + list.map((s) => s.id).join(' / ') }
    }
    if (list.length === 1) return { cfg: list[0] }
    return { error: '配了多台 MCP 服务器，请用 server 指定：' + list.map((s) => s.id).join(' / ') }
  }

  /** 递一次调用给主进程；无桥时明确说不可用（不假装成功） */
  const bridge = async (cfg: McpServerConfig, method: McpMethod, params?: unknown): Promise<McpCallResult> => {
    const native = getNativeMcp()
    if (!native) return { ok: false, error: '当前宿主没有接上 MCP 客户端（需要桌面端主进程）' }
    try {
      return await native.call({ config: cfg, method, params })
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  wrapApi(
    api,
    'mcp.servers',
    () => {
      const list = servers()
      if (!list.length) return { ok: false, error: '这个 agent 没有配置 MCP 服务器（去「智能体设置 → MCP」里加一台）' }
      // 只回身份，不回 env / headers：里面有密钥
      return {
        ok: true,
        items: list.map((s) => ({ id: s.id, name: s.name ?? s.id, transport: s.transport })),
      }
    },
    log,
  )

  wrapApi(
    api,
    'mcp.tools',
    async (raw?: unknown) => {
      const { cfg, error } = pick(raw)
      if (!cfg) return { ok: false, error }
      return await bridge(cfg, 'tools')
    },
    log,
  )

  wrapApi(
    api,
    'mcp.call',
    async (rawServer?: unknown, tool?: unknown, args?: unknown) => {
      let server = rawServer
      let name = typeof tool === 'string' ? tool.trim() : ''
      let input: unknown = args
      if (rawServer && typeof rawServer === 'object' && !Array.isArray(rawServer)) {
        const obj = rawServer as { server?: unknown; id?: unknown; tool?: unknown; name?: unknown; arguments?: unknown }
        server = obj.server ?? obj.id
        name = String(obj.tool ?? obj.name ?? '').trim()
        input = obj.arguments
      }
      const { cfg, error } = pick(server)
      if (!cfg) return { ok: false, error }
      if (!name) return { ok: false, error: 'mcp.call 要指定 tool 名' }
      return await bridge(cfg, 'callTool', { name, arguments: input ?? {} })
    },
    log,
  )

  wrapApi(
    api,
    'mcp.resources',
    async (raw?: unknown) => {
      const { cfg, error } = pick(raw)
      if (!cfg) return { ok: false, error }
      return await bridge(cfg, 'resources')
    },
    log,
  )

  wrapApi(
    api,
    'mcp.readResource',
    async (rawServer?: unknown, uri?: unknown) => {
      let server = rawServer
      let target = typeof uri === 'string' ? uri.trim() : ''
      if (rawServer && typeof rawServer === 'object' && !Array.isArray(rawServer)) {
        const obj = rawServer as { server?: unknown; id?: unknown; uri?: unknown }
        server = obj.server ?? obj.id
        target = typeof obj.uri === 'string' ? obj.uri.trim() : ''
      }
      const { cfg, error } = pick(server)
      if (!cfg) return { ok: false, error }
      if (!target) return { ok: false, error: 'mcp.readResource 要指定 uri' }
      return await bridge(cfg, 'readResource', { uri: target })
    },
    log,
  )

  wrapApi(
    api,
    'mcp.prompts',
    async (raw?: unknown) => {
      const { cfg, error } = pick(raw)
      if (!cfg) return { ok: false, error }
      return await bridge(cfg, 'prompts')
    },
    log,
  )

  wrapApi(
    api,
    'mcp.prompt',
    async (rawServer?: unknown, promptName?: unknown, promptArgs?: unknown) => {
      let server = rawServer
      let name = typeof promptName === 'string' ? promptName.trim() : ''
      let input: unknown = promptArgs
      if (rawServer && typeof rawServer === 'object' && !Array.isArray(rawServer)) {
        const obj = rawServer as {
          server?: unknown
          id?: unknown
          name?: unknown
          prompt?: unknown
          arguments?: unknown
        }
        server = obj.server ?? obj.id
        name = String(obj.prompt ?? obj.name ?? '').trim()
        input = obj.arguments
      }
      const { cfg, error } = pick(server)
      if (!cfg) return { ok: false, error }
      if (!name) return { ok: false, error: 'mcp.prompt 要指定 name' }
      return await bridge(cfg, 'getPrompt', { name, arguments: input ?? {} })
    },
    log,
  )

  wrapApi(
    api,
    'mcp.ping',
    async (raw?: unknown) => {
      const { cfg, error } = pick(raw)
      if (!cfg) return { ok: false, error }
      return await bridge(cfg, 'ping')
    },
    log,
  )

  wrapApi(
    api,
    'mcp.close',
    async (raw?: unknown) => {
      const { cfg, error } = pick(raw)
      if (!cfg) return { ok: false, error }
      return await bridge(cfg, 'close')
    },
    log,
  )
}
