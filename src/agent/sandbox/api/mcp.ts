/**
 * Facade in the sandbox for the MCP (Model Context Protocol) client: `api.mcp.*`.
 *
 * This is a **work-layer fixed api** (held by every agent, not given to the role layer): the
 * client itself is in the main process (stdio needs child_process, see electron/base/mcp.ts);
 * this file only does three things:
 * 1. Fetch the servers configured for this agent from `opts.mcp()` on demand (computed per
 *    call, settings changes take effect immediately);
 * 2. Pass "which server + what to do" across the native bridge, taking the main-process
 *    receipt;
 * 3. Collect errors into `{ ok:false, error }`, and keep **secrets (env / headers) on the
 *    main process**; only id / name / transport appear in the receipt.
 *
 * Rebuilt on 2026-12-03 from agent-tested feedback (the "api.mcp group field test" in
 * research.md):
 * - **Input normalization fix**: `wrapApi` passes in **one argument array**; here we must
 *   read `args[0]`, `args[1]`; the previous version wrote the callback as a flat `(server,
 *   tool, args)` signature, and always received the whole array, so `call / readResource /
 *   prompt` all returned "must specify…" without even looking at the passed values.
 * - Both positional and object forms are supported; error only when nothing can be read, and
 *   **echo what was received**, no longer shifting blame to the caller.
 * - `server` is strictly validated: if given it must be a string and actually exist; a
 *   misspelling / number errors out and lists existing ids.
 * - List calls unify `{ ok, server, items }` (servers / tools / resources / prompts); action
 *   calls unify `{ ok, server, result }` (call / readResource / prompt / ping / close /
 *   raw).
 * - A tool returning `isError:true` is recorded as `ok:false`: error text goes into `error`,
 *   the raw reply stays in `result`.
 * - On tool-call failure, a list of available tool names is attached, saving one `tools()`
 *   round-trip.
 * - Added `mcp.raw`: pass a JSON-RPC method + params directly, an escape hatch when the
 *   wrapper has a problem.
 */
import { wrapApi } from '../wrap'
import { getNativeMcp } from './native'
import type { ApiModuleContext } from '../core/contract'
import { legacyApiModuleContext } from '../../executeApi/services'
import type { SandboxCall, SandboxOptions } from '../types'
import type { McpCallResult, McpMethod, McpServerConfig } from '../../../../shared/ipc/mcp'

type Rec = Record<string, unknown>
/** Failure receipt: error + optional context (server / got / hint / result…) */
type McpFail = { ok: false; error: string } & Rec

const isRec = (v: unknown): v is Rec => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const textOf = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** Echo "what was actually received": string quoted, object truncated, undefined stated plainly — self-checkable on failure */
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

/** Text in the tool reply (used as error copy when isError) */
function contentTextOf(content: unknown): string {
  if (!Array.isArray(content)) return ''
  const parts = content
    .filter(isRec)
    .map((part) => (part.type === 'text' ? textOf(part.text) : ''))
    .filter(Boolean)
  return parts.join('\n').trim()
}

export function installMcpModule(ctx: ApiModuleContext): void {
  const mcp = ctx.service<NonNullable<SandboxOptions['mcp']>>('mcp')
  const { api, log } = ctx
  const servers = (): McpServerConfig[] => (mcp?.() ?? []).filter((s) => s && s.id && s.enabled !== false)

  /**
   * Select one server (strict version):
   * - not given → use the only one; with multiple, one must be specified;
   * - given → must be a string, and the id really exists; otherwise error out and list existing
   *   ids (no longer silently fall to the first).
   */
  const pick = (raw: unknown): { cfg?: McpServerConfig; fail?: McpFail } => {
    const list = servers()
    if (!list.length) {
      return {
        fail: fail('This agent has no MCP servers configured (add one in "Agent settings → MCP", or edit mcp.json directly)', {
          code: 'MCP_NONE',
        }),
      }
    }
    const ids = list.map((s) => s.id).join(' / ')
    if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) {
      if (list.length === 1) return { cfg: list[0] }
      return {
        fail: fail('Multiple MCP servers configured; specify one with server: ' + ids, {
          code: 'MCP_SERVER_REQUIRED',
          servers: list.map((s) => s.id),
        }),
      }
    }
    if (typeof raw !== 'string') {
      return {
        fail: fail(`server must be a string (got ${gotOf(raw)}); existing: ${ids}`, {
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
          fail: fail(`No such MCP server: ${id}; existing: ${ids}`, {
            code: 'MCP_SERVER_NOT_FOUND',
            server: id,
            servers: list.map((s) => s.id),
          }),
        }
  }

  /** Pass one call to the main process; when there is no bridge, say unavailable plainly (do not fake success) */
  const bridge = async (
    cfg: McpServerConfig,
    method: McpMethod,
    params?: unknown,
  ): Promise<McpCallResult> => {
    const native = getNativeMcp()
    if (!native) return { ok: false, error: 'Host has no MCP client connected (requires the desktop main process)' }
    try {
      return await native.call({ config: cfg, method, params })
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /** List-call receipt: flatten some array field from the main-process reply into items */
  const listOf = async (cfg: McpServerConfig, method: McpMethod, field: string): Promise<Rec> => {
    const r = await bridge(cfg, method)
    if (!r.ok) return fail(r.error ?? 'List failed', { server: cfg.id })
    const result = isRec(r.result) ? r.result : {}
    const items = Array.isArray(result[field]) ? (result[field] as unknown[]) : []
    return { ok: true, server: cfg.id, items }
  }

  /** On failure, list which tools this server has as a courtesy; if unavailable, drop it — do not throw again on the error path */
  const toolsHintOf = async (cfg: McpServerConfig): Promise<string> => {
    const r = await bridge(cfg, 'tools')
    if (!r.ok) return ''
    const result = isRec(r.result) ? r.result : {}
    const names = (Array.isArray(result.tools) ? result.tools : [])
      .filter(isRec)
      .map((t) => textOf(t.name))
      .filter(Boolean)
    if (!names.length) return ''
    return 'Available tools: ' + names.slice(0, 12).join(' / ') + (names.length > 12 ? ' …' : '')
  }

  wrapApi(
    api,
    'mcp.servers',
    () => {
      const list = servers()
      if (!list.length) {
        return fail('This agent has no MCP servers configured (add one in "Agent settings → MCP", or edit mcp.json directly)', {
          code: 'MCP_NONE',
        })
      }
      // Return identity only, not env / headers: they carry secrets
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
      if (!cfg) return why ?? fail('Server selection failed')
      return await listOf(cfg, 'tools', 'tools')
    },
    log,
  )

  wrapApi(
    api,
    'mcp.call',
    async (args) => {
      /*
       * Both spellings accepted:
       *   mcp.call(server, tool, args)
       *   mcp.call({ server, tool, arguments })
       * Note what is received here is an **argument array** (see wrapApi), not flat arguments.
       */
      const obj = isRec(args[0]) ? args[0] : null
      const rawServer = obj ? obj.server ?? obj.id : args[0]
      const rawTool = obj ? obj.tool ?? obj.name : args[1]
      const rawInput = obj ? obj.arguments ?? obj.args : args[2]

      const { cfg, fail: why } = pick(rawServer)
      if (!cfg) return why ?? fail('Server selection failed')

      const name = textOf(rawTool)
      if (!name) {
        return fail('mcp.call got no tool name (received args: ' + gotOf(rawServer, rawTool, rawInput) + ')', {
          code: 'MCP_TOOL_MISSING',
          got: { server: textOf(rawServer) || null, tool: rawTool ?? null },
          hint: 'Two forms: mcp.call(server, tool, args) or mcp.call({ server, tool, arguments })',
        })
      }
      if (rawInput !== undefined && rawInput !== null && !isRec(rawInput)) {
        return fail(`mcp.call arguments must be an object (got ${gotOf(rawInput)})`, {
          code: 'MCP_ARGS_TYPE',
          server: cfg.id,
          tool: name,
        })
      }

      const r = await bridge(cfg, 'callTool', { name, arguments: isRec(rawInput) ? rawInput : {} })
      if (!r.ok) {
        const hint = await toolsHintOf(cfg)
        return fail(r.error ?? 'Tool call failed', { server: cfg.id, tool: name, ...(hint ? { hint } : {}) })
      }
      const result = isRec(r.result) ? r.result : {}
      // The tool errors itself out (isError in the MCP spec): this is a failure, but keep the raw reply for the model to see
      if (result.isError === true) {
        const hint = await toolsHintOf(cfg)
        return fail(contentTextOf(result.content) || 'Tool returned isError (no text content)', {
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
      if (!cfg) return why ?? fail('Server selection failed')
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
      if (!cfg) return why ?? fail('Server selection failed')
      const uri = textOf(rawUri)
      if (!uri) {
        return fail('mcp.readResource got no uri (received args: ' + gotOf(rawServer, rawUri) + ')', {
          code: 'MCP_URI_MISSING',
          got: { server: textOf(rawServer) || null, uri: rawUri ?? null },
          hint: 'Two forms: mcp.readResource(server, uri) or mcp.readResource({ server, uri })',
        })
      }
      const r = await bridge(cfg, 'readResource', { uri })
      if (!r.ok) return fail(r.error ?? 'Read resource failed', { server: cfg.id, uri })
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
      if (!cfg) return why ?? fail('Server selection failed')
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
      if (!cfg) return why ?? fail('Server selection failed')
      const name = textOf(rawName)
      if (!name) {
        return fail('mcp.prompt got no template name (received args: ' + gotOf(rawServer, rawName, rawInput) + ')', {
          code: 'MCP_PROMPT_MISSING',
          got: { server: textOf(rawServer) || null, name: rawName ?? null },
          hint: 'Two forms: mcp.prompt(server, name, args) or mcp.prompt({ server, name, arguments })',
        })
      }
      const r = await bridge(cfg, 'getPrompt', {
        name,
        arguments: isRec(rawInput) ? rawInput : {},
      })
      if (!r.ok) return fail(r.error ?? 'Get prompt failed', { server: cfg.id, name })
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
      if (!cfg) return why ?? fail('Server selection failed')
      const r = await bridge(cfg, 'ping')
      if (!r.ok) return fail(r.error ?? 'Ping failed', { server: cfg.id })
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
      if (!cfg) return why ?? fail('Server selection failed')
      const r = await bridge(cfg, 'close')
      if (!r.ok) return fail(r.error ?? 'Close connection failed', { server: cfg.id })
      return { ok: true, server: cfg.id, result: r.result ?? {} }
    },
    log,
  )

  wrapApi(
    api,
    'mcp.raw',
    async (args) => {
      /*
       * Escape hatch: when the wrapper layer has a problem, at least one request can still be
       * passed verbatim per JSON-RPC.
       * Only two are blocked: handshake (initialize) and notifications (notifications/…), which
       * would break connection state.
       */
      const obj = isRec(args[0]) ? args[0] : null
      const rawServer = obj ? obj.server ?? obj.id : args[0]
      const rawMethod = obj ? obj.method : args[1]
      const rawParams = obj ? obj.params : args[2]
      const { cfg, fail: why } = pick(rawServer)
      if (!cfg) return why ?? fail('Server selection failed')
      const method = textOf(rawMethod)
      if (!method) {
        return fail('mcp.raw got no method (received args: ' + gotOf(rawServer, rawMethod, rawParams) + ')', {
          code: 'MCP_RAW_METHOD_MISSING',
          hint: 'Form: mcp.raw(server, "tools/list", {}) or mcp.raw({ server, method, params })',
        })
      }
      if (method === 'initialize' || method.startsWith('notifications/')) {
        return fail('mcp.raw cannot use ' + method + ': handshakes and notifications break connection state', {
          code: 'MCP_RAW_FORBIDDEN',
          server: cfg.id,
        })
      }
      const r = await bridge(cfg, 'raw', { method, params: isRec(rawParams) ? rawParams : {} })
      if (!r.ok) return fail(r.error ?? 'Raw call failed', { server: cfg.id, method })
      return { ok: true, server: cfg.id, result: r.result ?? {} }
    },
    log,
  )
}

/** Compatibility wrapper for existing callers/tests. */
export function installMcp(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  installMcpModule(legacyApiModuleContext(api, opts, log))
}
