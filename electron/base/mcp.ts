/**
 * MCP client (main-process side): actually spawns the subprocess / sends HTTP, speaking JSON-RPC 2.0
 * with the server.
 *
 * Why in the main process: stdio needs `child_process`, which sandboxed renderer workers lack; and
 * connections must be reused per "server config" (reconnecting on every tool call would be too slow to
 * be usable).
 *
 * Lifecycle:
 * - first `mcpCall` builds the connection per config (concurrent calls share one startup Promise,
 *   handshake once);
 * - later calls reuse it; after 10 min idle the sweeper closes it;
 * - if config changes (different key), a new connection is made and the old one is swept naturally.
 *
 * Errors are all collected as `{ ok:false, error }`; secrets from env / headers are not brought back
 * to the renderer.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import type { McpCallRequest, McpCallResult, McpServerConfig } from '../../shared/ipc/mcp'

interface JsonRpcMessage {
  jsonrpc?: '2.0'
  id?: number
  method?: string
  params?: unknown
  result?: unknown
  error?: { code?: number; message?: string; data?: unknown }
}

interface PendingCall {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
  /** The JSON-RPC method awaiting a reply; codes like -32601 must be translated into the error message */
  method: string
}

const CLIENT_INFO = { name: 'unyra', version: '0.9.0-alpha' }
const PROTOCOL_VERSION = '2024-11-05'
const REQUEST_TIMEOUT_MS = 60_000
const IDLE_CLOSE_MS = 10 * 60_000

/** One connection to an MCP server: a unified seam for both stdio and http transports */
class McpConnection {
  readonly key: string
  private cfg: McpServerConfig
  private child: ChildProcess | null = null
  private buffer = ''
  private stderrTail: string[] = []
  private nextId = 1
  private pending = new Map<number, PendingCall>()
  private started: Promise<void> | null = null
  private initialized = false
  private closed = false
  private sessionId: string | null = null
  /** Capabilities declared in the initialize reply (tools / resources / prompts…): check before calling */
  private capabilities: Record<string, unknown> = {}
  lastUsed = Date.now()

  constructor(key: string, cfg: McpServerConfig) {
    this.key = key
    this.cfg = cfg
  }

  get idleFor(): number {
    return Date.now() - this.lastUsed
  }

  /** Server id (used in error messages to say which one) */
  get id(): string {
    return this.cfg.id
  }

  /** Capability names declared in initialize, joined into one line for error messages */
  get capabilityNames(): string {
    const names = Object.keys(this.capabilities)
    return names.length ? names.join(' / ') : 'none'
  }

  /** Did this server declare a given capability (tools / resources / prompts) */
  supports(cap: 'tools' | 'resources' | 'prompts'): boolean {
    return Boolean(this.capabilities[cap])
  }

  /** Handshake only on first use; concurrent calls share one Promise (no repeated initialize) */
  async ensureReady(): Promise<void> {
    if (this.initialized) return
    if (!this.started) {
      this.started = this.connect().catch((err: unknown) => {
        this.started = null
        throw err
      })
    }
    await this.started
  }

  private async connect(): Promise<void> {
    if (this.cfg.transport === 'stdio') this.spawnStdio()
    const init = (await this.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { roots: { listChanged: false } },
      clientInfo: CLIENT_INFO,
    })) as { capabilities?: unknown } | null
    this.capabilities =
      init?.capabilities && typeof init.capabilities === 'object'
        ? (init.capabilities as Record<string, unknown>)
        : {}
    this.notify('notifications/initialized', {})
    this.initialized = true
  }

  private spawnStdio(): void {
    const command = String(this.cfg.command ?? '').trim()
    if (!command) throw new Error('The stdio server is missing command')
    const child = spawn(command, this.cfg.args ?? [], {
      env: { ...process.env, ...(this.cfg.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
      // On Windows, npx / uvx and the like are .cmd: resolved through the shell; on Unix-like systems exec directly
      shell: process.platform === 'win32',
    })
    this.child = child
    child.stdout?.on('data', (chunk: Buffer) => this.onStdout(chunk.toString('utf8')))
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim()
      if (!text) return
      this.stderrTail.push(text)
      if (this.stderrTail.length > 6) this.stderrTail.shift()
    })
    child.on('exit', (code) => {
      this.failAll(new Error('The MCP server exited (code=' + String(code) + ')' + this.stderrHint()))
    })
    child.on('error', (err) => this.failAll(err))
  }

  private stderrHint(): string {
    return this.stderrTail.length ? ': ' + this.stderrTail.slice(-2).join(' | ') : ''
  }

  private onStdout(text: string): void {
    this.buffer += text
    let index = this.buffer.indexOf('\n')
    while (index >= 0) {
      const line = this.buffer.slice(0, index).trim()
      this.buffer = this.buffer.slice(index + 1)
      if (line) this.onMessage(line)
      index = this.buffer.indexOf('\n')
    }
  }

  private onMessage(line: string): void {
    let msg: JsonRpcMessage
    try {
      msg = JSON.parse(line) as JsonRpcMessage
    } catch {
      return // Non-JSON output (server logs) is ignored directly
    }
    // Reverse requests from the server (sampling etc.): this client does not support them; reply with an explicit error rather than letting it wait
    if (msg.method && typeof msg.id === 'number') {
      this.post({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'The client does not support this method' } }).catch(() => {})
      return
    }
    if (typeof msg.id !== 'number') return
    const call = this.pending.get(msg.id)
    if (!call) return
    this.pending.delete(msg.id)
    clearTimeout(call.timer)
    if (msg.error) call.reject(new Error(this.describeRpcError(msg.error.message, call.method)))
    else call.resolve(msg.result)
  }

  /**
   * JSON-RPC error translation: -32601 "Method not found" in MCP almost always means "the server did
   * not declare this capability"; throwing it verbatim to the model is unintelligible (B7 in user
   * field feedback was this bare error).
   */
  private describeRpcError(message: string | undefined, method: string): string {
    const text = message || 'MCP call failed'
    if (text.trim() === 'Method not found') {
      return `Server "${this.id}" does not support ${method} (JSON-RPC -32601; declared capabilities: ${this.capabilityNames})`
    }
    return text
  }

  private async post(message: JsonRpcMessage): Promise<void> {
    if (this.cfg.transport === 'stdio') {
      const child = this.child
      if (!child?.stdin || child.stdin.destroyed) throw new Error('The MCP server process is gone' + this.stderrHint())
      child.stdin.write(JSON.stringify(message) + '\n')
      return
    }
    const url = String(this.cfg.url ?? '').trim()
    if (!url) throw new Error('The HTTP server is missing url')
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(this.cfg.headers ?? {}),
      ...(this.sessionId ? { 'mcp-session-id': this.sessionId } : {}),
    }
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(message) })
    // The session id is given by the server in the initialize response headers; subsequent requests must carry it
    const sid = res.headers.get('mcp-session-id')
    if (sid) this.sessionId = sid
    if (message.id === undefined) return // Notifications have no reply
    const type = res.headers.get('content-type') ?? ''
    if (!res.ok) throw new Error('MCP HTTP request failed (' + String(res.status) + ')')
    if (type.includes('text/event-stream')) {
      const body = await res.text()
      for (const chunk of body.split('\n')) {
        const line = chunk.trim()
        if (!line.startsWith('data:')) continue
        try {
          const parsed = JSON.parse(line.slice(5).trim()) as JsonRpcMessage
          if (parsed.id !== undefined) {
            this.onMessage(JSON.stringify(parsed))
            return
          }
        } catch {
          // Non-JSON fragments in events are ignored
        }
      }
      throw new Error('No reply packet found in the MCP HTTP response')
    }
    const json = (await res.json()) as JsonRpcMessage
    this.onMessage(JSON.stringify(json))
  }

  private notify(method: string, params: unknown): void {
    this.post({ jsonrpc: '2.0', method, params }).catch(() => {})
  }

  async request(method: string, params?: unknown): Promise<unknown> {
    if (this.closed) throw new Error('The MCP connection is closed')
    const id = this.nextId++
    this.lastUsed = Date.now()
    return await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('MCP call timed out (' + String(REQUEST_TIMEOUT_MS) + 'ms): ' + method))
      }, REQUEST_TIMEOUT_MS)
      this.pending.set(id, { resolve, reject, timer, method })
      this.post({ jsonrpc: '2.0', id, method, params }).catch((err: unknown) => {
        this.pending.delete(id)
        clearTimeout(timer)
        reject(err instanceof Error ? err : new Error(String(err)))
      })
    })
  }

  private failAll(err: Error): void {
    for (const [, call] of this.pending) {
      clearTimeout(call.timer)
      call.reject(err)
    }
    this.pending.clear()
    this.initialized = false
    this.closed = true
  }

  close(): void {
    this.closed = true
    this.failAll(new Error('The MCP connection is closed'))
    const child = this.child
    this.child = null
    try {
      child?.kill()
    } catch {
      // The process is already gone; no matter
    }
  }
}

const connections = new Map<string, McpConnection>()

/** Config fingerprint: changing command / address for the same server counts as a different connection */
function keyOf(cfg: McpServerConfig): string {
  return JSON.stringify([cfg.transport, cfg.command ?? '', cfg.args ?? [], cfg.url ?? ''])
}

function connOf(cfg: McpServerConfig): McpConnection {
  const key = keyOf(cfg)
  let conn = connections.get(key)
  if (!conn) {
    const fresh = new McpConnection(key, cfg)
    connections.set(key, fresh)
    // On failure to connect, do not leave the dead connection in the pool; retry fresh next time
    fresh.ensureReady().catch(() => {
      fresh.close()
      if (connections.get(key) === fresh) connections.delete(key)
    })
    conn = fresh
  }
  return conn
}

/**
 * Capability negotiation up front: if the server did not declare resources / prompts, do not send the
 * request and wait for a -32601 (user field test B7: this case returns only "Method not found", with no
 * clue which server or which capability is missing).
 */
function requireCapability(conn: McpConnection, cap: 'resources' | 'prompts', method: string): void {
  if (conn.supports(cap)) return
  throw new Error(
    `Server "${conn.id}" did not declare the ${cap} capability (declared capabilities: ${conn.capabilityNames}); cannot ${method}`,
  )
}

/** Dispatch by method: collect the raw MCP protocol into a shape the sandbox can use directly */
async function dispatch(conn: McpConnection, method: McpCallRequest['method'], params: unknown): Promise<unknown> {
  const p = (params ?? {}) as Record<string, unknown>
  switch (method) {
    case 'ping':
      return await conn.request('ping', {})
    case 'tools': {
      // Paginate at most 5 pages: even servers with very many tools cannot blow up the context
      const items: unknown[] = []
      let cursor: string | undefined
      for (let page = 0; page < 5; page += 1) {
        const res = (await conn.request('tools/list', cursor ? { cursor } : {})) as {
          tools?: unknown[]
          nextCursor?: string
        }
        items.push(...(res?.tools ?? []))
        cursor = typeof res?.nextCursor === 'string' ? res.nextCursor : undefined
        if (!cursor) break
      }
      return { tools: items }
    }
    case 'callTool': {
      const name = String(p.name ?? '').trim()
      if (!name) throw new Error('callTool is missing name')
      return await conn.request('tools/call', {
        name,
        arguments: (p.arguments ?? {}) as Record<string, unknown>,
      })
    }
    case 'resources': {
      requireCapability(conn, 'resources', 'resources/list')
      const res = (await conn.request('resources/list', {})) as { resources?: unknown[] }
      return { resources: res?.resources ?? [] }
    }
    case 'readResource': {
      requireCapability(conn, 'resources', 'resources/read')
      const uri = String(p.uri ?? '').trim()
      if (!uri) throw new Error('readResource is missing uri')
      return await conn.request('resources/read', { uri })
    }
    case 'prompts': {
      requireCapability(conn, 'prompts', 'prompts/list')
      const res = (await conn.request('prompts/list', {})) as { prompts?: unknown[] }
      return { prompts: res?.prompts ?? [] }
    }
    case 'getPrompt': {
      requireCapability(conn, 'prompts', 'prompts/get')
      const name = String(p.name ?? '').trim()
      if (!name) throw new Error('getPrompt is missing name')
      return await conn.request('prompts/get', {
        name,
        arguments: (p.arguments ?? {}) as Record<string, string>,
      })
    }
    case 'raw': {
      // Escape hatch: pass through one JSON-RPC verbatim (see api.mcp.raw). Handshake and notifications do not go through this, to avoid corrupting connection state
      const m = String(p.method ?? '').trim()
      if (!m) throw new Error('raw is missing method')
      if (m === 'initialize' || m.startsWith('notifications/')) {
        throw new Error('raw cannot use ' + m + ': handshake and notifications corrupt the connection state')
      }
      return await conn.request(m, p.params ?? {})
    }
    case 'close':
      return { closed: true }
    default:
      throw new Error('Unsupported MCP method: ' + String(method))
  }
}

/** IPC entry: one call = one action on one server */
export async function mcpCall(req: McpCallRequest): Promise<McpCallResult> {
  const cfg = req?.config
  if (!cfg || !cfg.id || !cfg.transport) return { ok: false, error: 'Incomplete MCP config (missing id / transport)' }
  if (cfg.transport === 'stdio' && !String(cfg.command ?? '').trim()) {
    return { ok: false, error: 'The stdio server is missing command' }
  }
  if (cfg.transport === 'http' && !String(cfg.url ?? '').trim()) {
    return { ok: false, error: 'The HTTP server is missing url' }
  }
  if (req.method === 'close') {
    // Be honest about whether it really closed: do not return closed:true when the connection is not in the pool (user field test B4's empty close)
    const conn = connections.get(keyOf(cfg))
    if (!conn) {
      return { ok: true, result: { closed: false, note: 'No connection is running; the next call will re-handshake' } }
    }
    conn.close()
    connections.delete(keyOf(cfg))
    return { ok: true, result: { closed: true } }
  }
  try {
    const conn = connOf(cfg)
    await conn.ensureReady()
    const result = await dispatch(conn, req.method, req.params)
    return { ok: true, result }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/** Idle connection sweeper: close the subprocess on app exit or after long disuse; leave no orphan */
export function cleanupMcpConnections(force = false): void {
  for (const [key, conn] of connections) {
    if (force || conn.idleFor > IDLE_CLOSE_MS) {
      conn.close()
      connections.delete(key)
    }
  }
}
