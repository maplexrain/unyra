/**
 * MCP（Model Context Protocol）的跨进程契约：配置形状、可调用的方法、回执形状。
 *
 * 两侧共用这一份：
 * - 主进程（electron/base/mcp.ts）按 `config` 起进程 / 建 HTTP 会话，真正说 JSON-RPC；
 * - 渲染进程（src/agent/sandbox/api/mcp.ts）只把 config 与意图经 IPC 递过去。
 *
 * `config` 里可能带密钥（env / headers），所以**不要**把它原样回给模型：
 * 沙箱侧只暴露 id / name / transport（见 api.mcp.servers）。
 */

/** MCP 传输方式：本地子进程（stdio）或远端 HTTP（Streamable HTTP） */
export type McpTransportKind = 'stdio' | 'http'

/** 一台 MCP 服务器的配置（挂在 Agent 实体上，随 profile 落盘） */
export interface McpServerConfig {
  /** 稳定 id：沙箱里 api.mcp.* 用它指服务器 */
  id: string
  /** 展示名（缺省 = id） */
  name?: string
  /** 缺省视为启用；false 时不进沙箱配置 */
  enabled?: boolean
  transport: McpTransportKind
  /** stdio：可执行文件 / 命令（Windows 下经 shell 解析 npx.cmd 这类） */
  command?: string
  /** stdio：参数 */
  args?: string[]
  /** stdio：追加环境变量（会与当前进程环境合并） */
  env?: Record<string, string>
  /** http：服务器地址（Streamable HTTP） */
  url?: string
  /** http：附加请求头（如 Authorization） */
  headers?: Record<string, string>
}

/** 服务器提供的工具（tools/list 的条目） */
export interface McpToolInfo {
  name: string
  description?: string
  /** JSON Schema（原样透传，模型自己看得懂） */
  inputSchema?: unknown
}

/** 服务器暴露的资源（resources/list 的条目） */
export interface McpResourceInfo {
  uri: string
  name?: string
  description?: string
  mimeType?: string
}

/** 服务器提供的提示词（prompts/list 的条目） */
export interface McpPromptInfo {
  name: string
  description?: string
  arguments?: Array<{ name: string; description?: string; required?: boolean }>
}

/** 主进程侧支持的方法（一次调用只做一件事，连接在进程内按 config 复用） */
export type McpMethod =
  | 'ping'
  | 'tools'
  | 'callTool'
  | 'resources'
  | 'readResource'
  | 'prompts'
  | 'getPrompt'
  | 'close'
  /** 逃生口：按 JSON-RPC 原样递 { method, params }（见 api.mcp.raw） */
  | 'raw'

/** IPC 请求：config + 方法 + 参数（params 的形状由 McpMethod 决定） */
export interface McpCallRequest {
  config: McpServerConfig
  method: McpMethod
  params?: unknown
}

/** IPC 回执：成功带 result，失败带 error（错误文案里不含密钥） */
export interface McpCallResult {
  ok: boolean
  result?: unknown
  error?: string
}

/** 只留字符串键值对（env / headers 用；非字符串值整条丢弃，不猜类型） */
function stringPairsOf(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key.trim() || typeof value !== 'string') continue
    out[key.trim()] = value
  }
  return Object.keys(out).length ? out : undefined
}

/**
 * 落盘前的规范化：id 去重、传输方式合法、stdio 必须有命令、http 必须有 URL，
 * 其余字段只收正确类型。**空壳整条丢掉**——宁可少一台，也不要留一条跑不起来的。
 *
 * 设置页编辑完就调它，反序列化（src/agent/settings.ts）也调它，两处同一套判据。
 */
export function normalizeMcpServers(raw: unknown): McpServerConfig[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: McpServerConfig[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Partial<McpServerConfig>
    const id = typeof rec.id === 'string' ? rec.id.trim() : ''
    if (!id || seen.has(id)) continue
    const transport: McpTransportKind = rec.transport === 'http' ? 'http' : 'stdio'
    const command = typeof rec.command === 'string' ? rec.command.trim() : ''
    const url = typeof rec.url === 'string' ? rec.url.trim() : ''
    if (transport === 'stdio' ? !command : !url) continue
    seen.add(id)
    const server: McpServerConfig = { id, transport }
    if (typeof rec.name === 'string' && rec.name.trim()) server.name = rec.name.trim()
    if (rec.enabled === false) server.enabled = false
    if (command) server.command = command
    if (Array.isArray(rec.args)) {
      const args = rec.args.filter((arg): arg is string => typeof arg === 'string' && arg.trim() !== '')
      if (args.length) server.args = args
    }
    if (url) server.url = url
    const env = stringPairsOf(rec.env)
    if (env) server.env = env
    const headers = stringPairsOf(rec.headers)
    if (headers) server.headers = headers
    out.push(server)
  }
  return out
}
