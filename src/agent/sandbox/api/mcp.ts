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
 * 2026-12-03 按 agent 实测反馈重做（research.md 那份「api.mcp 组实测」）：
 * - **入参归一化修正**：`wrapApi` 传进来的是**一个参数数组**，这里必须按 `args[0]`、
 *   `args[1]` 取；上一版把回调写成 `(server, tool, args)` 平铺签名，拿到的永远是整个数组，
 *   于是 `call / readResource / prompt` 一律回「要指定…」，连传来的值都没看。
 * - 位置形态与对象形态都支持，取不到才报错，并且**回显收到了什么**，不再把锅甩给调用方。
 * - `server` 严格校验：给了就必须是字符串且真的存在；拼错 / 传数字一律报错并列出现有 id。
 * - 列表类统一 `{ ok, server, items }`（servers / tools / resources / prompts），
 *   动作类统一 `{ ok, server, result }`（call / readResource / prompt / ping / close / raw）。
 * - 工具返回 `isError:true` 记为 `ok:false`：错误文本进 `error`，原始回包仍留在 `result`。
 * - 工具调用失败时附一份可用工具名清单，省掉一次 `tools()` 往返。
 * - 新增 `mcp.raw`：直接递一个 JSON-RPC method + params，封装出问题时的逃生口。
 */
import { wrapApi } from '../wrap'
import { getNativeMcp } from './native'
import type { SandboxCall, SandboxOptions } from '../types'
import type { McpCallResult, McpMethod, McpServerConfig } from '../../../../shared/ipc/mcp'

type Rec = Record<string, unknown>
/** 失败回执：错误 + 可选上下文（server / got / hint / result…） */
type McpFail = { ok: false; error: string } & Rec

const isRec = (v: unknown): v is Rec => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const textOf = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** 回显「实际收到了什么」：字符串加引号，对象截断，undefined 直说 —— 失败时能自查 */
function gotOf(...values: unknown[]): string {
  return values
    .map((v) => {
      if (v === undefined) return 'undefined'
      if (typeof v === 'string') return JSON.stringify(v.length > 80 ? v.slice(0, 80) + '…' : v)
      try {
        const s = JSON.stringify(v)
        if (s === undefined) return String(v)
        return s.length > 120 ? s.slice(0, 120) + '…' : s
      } catch {
        return typeof v
      }
    })
    .join(', ')
}

function fail(error: string, extra?: Rec): McpFail {
  return { ok: false, error, ...(extra ?? {}) }
}

/** 工具回包里的文本（isError 时当错误文案） */
function contentTextOf(content: unknown): string {
  if (!Array.isArray(content)) return ''
  const parts = content
    .filter(isRec)
    .map((part) => (part.type === 'text' ? textOf(part.text) : ''))
    .filter(Boolean)
  return parts.join('\n').trim()
}

export function installMcp(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  const servers = (): McpServerConfig[] => (opts.mcp?.() ?? []).filter((s) => s && s.id && s.enabled !== false)

  /**
   * 选定一台服务器（严格版）：
   * - 没给 → 只有一台就用它；多台必须指定；
   * - 给了 → 必须是字符串，且 id 真的存在；否则报错并列出现有 id（不再静默落到第一台）。
   */
  const pick = (raw: unknown): { cfg?: McpServerConfig; fail?: McpFail } => {
    const list = servers()
    if (!list.length) {
      return {
        fail: fail('这个 agent 没有配置 MCP 服务器（去「智能体设置 → MCP」里加一台，或直接编辑 mcp.json）', {
          code: 'MCP_NONE',
        }),
      }
    }
    const ids = list.map((s) => s.id).join(' / ')
    if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) {
      if (list.length === 1) return { cfg: list[0] }
      return {
        fail: fail('配了多台 MCP 服务器，必须用 server 指定：' + ids, {
          code: 'MCP_SERVER_REQUIRED',
          servers: list.map((s) => s.id),
        }),
      }
    }
    if (typeof raw !== 'string') {
      return {
        fail: fail(`server 参数要是字符串（收到 ${gotOf(raw)}）；现有：${ids}`, {
          code: 'MCP_SERVER_TYPE',
          servers: list.map((s) => s.id),
        }),
      }
    }
    const id = raw.trim()
    const hit = list.find((s) => s.id === id)
    return hit
      ? { cfg: hit }
      : {
          fail: fail(`没有这台 MCP 服务器：${id}；现有：${ids}`, {
            code: 'MCP_SERVER_NOT_FOUND',
            server: id,
            servers: list.map((s) => s.id),
          }),
        }
  }

  /** 递一次调用给主进程；无桥时明确说不可用（不假装成功） */
  const bridge = async (
    cfg: McpServerConfig,
    method: McpMethod,
    params?: unknown,
  ): Promise<McpCallResult> => {
    const native = getNativeMcp()
    if (!native) return { ok: false, error: '当前宿主没有接上 MCP 客户端（需要桌面端主进程）' }
    try {
      return await native.call({ config: cfg, method, params })
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /** 列表类回执：把主进程回包里的某个数组字段摊成 items */
  const listOf = async (cfg: McpServerConfig, method: McpMethod, field: string): Promise<Rec> => {
    const r = await bridge(cfg, method)
    if (!r.ok) return fail(r.error ?? '列取失败', { server: cfg.id })
    const result = isRec(r.result) ? r.result : {}
    const items = Array.isArray(result[field]) ? (result[field] as unknown[]) : []
    return { ok: true, server: cfg.id, items }
  }

  /** 失败时顺带列一下这台服务器有哪些工具（拿不到就算了，不能在错误路径上再抛） */
  const toolsHintOf = async (cfg: McpServerConfig): Promise<string> => {
    const r = await bridge(cfg, 'tools')
    if (!r.ok) return ''
    const result = isRec(r.result) ? r.result : {}
    const names = (Array.isArray(result.tools) ? result.tools : [])
      .filter(isRec)
      .map((t) => textOf(t.name))
      .filter(Boolean)
    if (!names.length) return ''
    return '可用工具：' + names.slice(0, 12).join(' / ') + (names.length > 12 ? ' …' : '')
  }

  wrapApi(
    api,
    'mcp.servers',
    () => {
      const list = servers()
      if (!list.length) {
        return fail('这个 agent 没有配置 MCP 服务器（去「智能体设置 → MCP」里加一台，或直接编辑 mcp.json）', {
          code: 'MCP_NONE',
        })
      }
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
    async (args) => {
      const raw = isRec(args[0]) ? args[0].server ?? args[0].id : args[0]
      const { cfg, fail: why } = pick(raw)
      if (!cfg) return why ?? fail('选服务器失败')
      return await listOf(cfg, 'tools', 'tools')
    },
    log,
  )

  wrapApi(
    api,
    'mcp.call',
    async (args) => {
      /*
       * 两种写法都认：
       *   mcp.call(server, tool, args)
       *   mcp.call({ server, tool, arguments })
       * 注意这里拿到的是**参数数组**（见 wrapApi），不是平铺参数。
       */
      const obj = isRec(args[0]) ? args[0] : null
      const rawServer = obj ? obj.server ?? obj.id : args[0]
      const rawTool = obj ? obj.tool ?? obj.name : args[1]
      const rawInput = obj ? obj.arguments ?? obj.args : args[2]

      const { cfg, fail: why } = pick(rawServer)
      if (!cfg) return why ?? fail('选服务器失败')

      const name = textOf(rawTool)
      if (!name) {
        return fail('mcp.call 没取到工具名（收到参数：' + gotOf(rawServer, rawTool, rawInput) + '）', {
          code: 'MCP_TOOL_MISSING',
          got: { server: textOf(rawServer) || null, tool: rawTool ?? null },
          hint: '两种写法：mcp.call(server, tool, args) 或 mcp.call({ server, tool, arguments })',
        })
      }
      if (rawInput !== undefined && rawInput !== null && !isRec(rawInput)) {
        return fail(`mcp.call 的 arguments 要是对象（收到 ${gotOf(rawInput)}）`, {
          code: 'MCP_ARGS_TYPE',
          server: cfg.id,
          tool: name,
        })
      }

      const r = await bridge(cfg, 'callTool', { name, arguments: isRec(rawInput) ? rawInput : {} })
      if (!r.ok) {
        const hint = await toolsHintOf(cfg)
        return fail(r.error ?? '工具调用失败', { server: cfg.id, tool: name, ...(hint ? { hint } : {}) })
      }
      const result = isRec(r.result) ? r.result : {}
      // 工具自己报错（MCP 规范里的 isError）：这是失败，但原始回包要留着给模型看
      if (result.isError === true) {
        const hint = await toolsHintOf(cfg)
        return fail(contentTextOf(result.content) || '工具返回 isError（没有文本内容）', {
          server: cfg.id,
          tool: name,
          result,
          ...(hint ? { hint } : {}),
        })
      }
      return { ok: true, server: cfg.id, tool: name, result: r.result ?? {} }
    },
    log,
  )

  wrapApi(
    api,
    'mcp.resources',
    async (args) => {
      const raw = isRec(args[0]) ? args[0].server ?? args[0].id : args[0]
      const { cfg, fail: why } = pick(raw)
      if (!cfg) return why ?? fail('选服务器失败')
      return await listOf(cfg, 'resources', 'resources')
    },
    log,
  )

  wrapApi(
    api,
    'mcp.readResource',
    async (args) => {
      const obj = isRec(args[0]) ? args[0] : null
      const rawServer = obj ? obj.server ?? obj.id : args[0]
      const rawUri = obj ? obj.uri : args[1]
      const { cfg, fail: why } = pick(rawServer)
      if (!cfg) return why ?? fail('选服务器失败')
      const uri = textOf(rawUri)
      if (!uri) {
        return fail('mcp.readResource 没取到 uri（收到参数：' + gotOf(rawServer, rawUri) + '）', {
          code: 'MCP_URI_MISSING',
          got: { server: textOf(rawServer) || null, uri: rawUri ?? null },
          hint: '两种写法：mcp.readResource(server, uri) 或 mcp.readResource({ server, uri })',
        })
      }
      const r = await bridge(cfg, 'readResource', { uri })
      if (!r.ok) return fail(r.error ?? '读资源失败', { server: cfg.id, uri })
      return { ok: true, server: cfg.id, result: r.result ?? {} }
    },
    log,
  )

  wrapApi(
    api,
    'mcp.prompts',
    async (args) => {
      const raw = isRec(args[0]) ? args[0].server ?? args[0].id : args[0]
      const { cfg, fail: why } = pick(raw)
      if (!cfg) return why ?? fail('选服务器失败')
      return await listOf(cfg, 'prompts', 'prompts')
    },
    log,
  )

  wrapApi(
    api,
    'mcp.prompt',
    async (args) => {
      const obj = isRec(args[0]) ? args[0] : null
      const rawServer = obj ? obj.server ?? obj.id : args[0]
      const rawName = obj ? obj.prompt ?? obj.name : args[1]
      const rawInput = obj ? obj.arguments ?? obj.args : args[2]
      const { cfg, fail: why } = pick(rawServer)
      if (!cfg) return why ?? fail('选服务器失败')
      const name = textOf(rawName)
      if (!name) {
        return fail('mcp.prompt 没取到模板名（收到参数：' + gotOf(rawServer, rawName, rawInput) + '）', {
          code: 'MCP_PROMPT_MISSING',
          got: { server: textOf(rawServer) || null, name: rawName ?? null },
          hint: '两种写法：mcp.prompt(server, name, args) 或 mcp.prompt({ server, name, arguments })',
        })
      }
      const r = await bridge(cfg, 'getPrompt', {
        name,
        arguments: isRec(rawInput) ? rawInput : {},
      })
      if (!r.ok) return fail(r.error ?? '取提示词失败', { server: cfg.id, name })
      return { ok: true, server: cfg.id, result: r.result ?? {} }
    },
    log,
  )

  wrapApi(
    api,
    'mcp.ping',
    async (args) => {
      const raw = isRec(args[0]) ? args[0].server ?? args[0].id : args[0]
      const { cfg, fail: why } = pick(raw)
      if (!cfg) return why ?? fail('选服务器失败')
      const r = await bridge(cfg, 'ping')
      if (!r.ok) return fail(r.error ?? '探活失败', { server: cfg.id })
      return { ok: true, server: cfg.id, result: r.result ?? {} }
    },
    log,
  )

  wrapApi(
    api,
    'mcp.close',
    async (args) => {
      const raw = isRec(args[0]) ? args[0].server ?? args[0].id : args[0]
      const { cfg, fail: why } = pick(raw)
      if (!cfg) return why ?? fail('选服务器失败')
      const r = await bridge(cfg, 'close')
      if (!r.ok) return fail(r.error ?? '关闭连接失败', { server: cfg.id })
      return { ok: true, server: cfg.id, result: r.result ?? {} }
    },
    log,
  )

  wrapApi(
    api,
    'mcp.raw',
    async (args) => {
      /*
       * 逃生口：封装层出问题时，至少还能按 JSON-RPC 原样递一条请求。
       * 只堵两条：握手（initialize）与通知（notifications/…），那些会破坏连接状态。
       */
      const obj = isRec(args[0]) ? args[0] : null
      const rawServer = obj ? obj.server ?? obj.id : args[0]
      const rawMethod = obj ? obj.method : args[1]
      const rawParams = obj ? obj.params : args[2]
      const { cfg, fail: why } = pick(rawServer)
      if (!cfg) return why ?? fail('选服务器失败')
      const method = textOf(rawMethod)
      if (!method) {
        return fail('mcp.raw 没取到 method（收到参数：' + gotOf(rawServer, rawMethod, rawParams) + '）', {
          code: 'MCP_RAW_METHOD_MISSING',
          hint: '写法：mcp.raw(server, "tools/list", {}) 或 mcp.raw({ server, method, params })',
        })
      }
      if (method === 'initialize' || method.startsWith('notifications/')) {
        return fail('mcp.raw 不能用 ' + method + '：握手与通知会破坏连接状态', {
          code: 'MCP_RAW_FORBIDDEN',
          server: cfg.id,
        })
      }
      const r = await bridge(cfg, 'raw', { method, params: isRec(rawParams) ? rawParams : {} })
      if (!r.ok) return fail(r.error ?? 'raw 调用失败', { server: cfg.id, method })
      return { ok: true, server: cfg.id, result: r.result ?? {} }
    },
    log,
  )
}
