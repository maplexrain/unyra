/**
 * Cross-process contract for MCP (Model Context Protocol): config shape, callable methods, receipt shape.
 *
 * Both sides share this one file:
 * - the main process (electron/base/mcp.ts) spawns processes / opens HTTP sessions from `config` and talks JSON-RPC;
 * - the renderer (src/agent/sandbox/api/mcp.ts) only forwards config and intent over IPC.
 *
 * `config` may carry secrets (env / headers), so **never** hand it back to the model: the sandbox side
 * exposes only id / name / transport (see api.mcp.servers).
 */

/** MCP transport: local subprocess (stdio) or remote HTTP (Streamable HTTP) */
export type McpTransportKind = 'stdio' | 'http'

/** Config of one MCP server (attached to an agent entity, persisted with its profile) */
export interface McpServerConfig {
  /** Stable id: api.mcp.* in the sandbox uses it to address the server */
  id: string
  /** Display name (defaults to the id) */
  name?: string
  /** Treated as enabled by default; false keeps it out of the sandbox config */
  enabled?: boolean
  transport: McpTransportKind
  /** stdio: executable / command (resolved through the shell on Windows so npx.cmd works) */
  command?: string
  /** stdio: arguments */
  args?: string[]
  /** stdio: extra environment variables (merged over the current process env) */
  env?: Record<string, string>
  /** http: server URL (Streamable HTTP) */
  url?: string
  /** http: extra request headers (e.g. Authorization) */
  headers?: Record<string, string>
}

/** Tools the server exposes (tools/list entries) */
export interface McpToolInfo {
  name: string
  description?: string
  /** JSON Schema (passed through as-is; the model reads it) */
  inputSchema?: unknown
}

/** Resources the server exposes (resources/list entries) */
export interface McpResourceInfo {
  uri: string
  name?: string
  description?: string
  mimeType?: string
}

/** Prompts the server exposes (prompts/list entries) */
export interface McpPromptInfo {
  name: string
  description?: string
  arguments?: Array<{ name: string; description?: string; required?: boolean }>
}

/** Methods the main process supports (one call does one thing; connections are reused per config inside the process) */
export type McpMethod =
  | 'ping'
  | 'tools'
  | 'callTool'
  | 'resources'
  | 'readResource'
  | 'prompts'
  | 'getPrompt'
  | 'close'
  /** Escape hatch: pass { method, params } straight through as JSON-RPC (see api.mcp.raw) */
  | 'raw'

/** IPC request: config + method + params (params shape is decided by McpMethod) */
export interface McpCallRequest {
  config: McpServerConfig
  method: McpMethod
  params?: unknown
}

/** IPC receipt: success carries result, failure carries error (error text never contains secrets) */
export interface McpCallResult {
  ok: boolean
  result?: unknown
  error?: string
}

/** Keep string key/value pairs only (for env / headers; non-string values are dropped whole, never coerced) */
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
 * Normalization before persisting: de-duplicate ids, validate the transport, require a command for stdio
 * and a URL for http, and accept the remaining fields only at the right type. **Empty shells are dropped
 * entirely** — better one server fewer than a row that cannot start.
 *
 * The settings page calls it after editing, and deserialization (src/agent/settings.ts) calls it too, so
 * both go through the same judgement.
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
