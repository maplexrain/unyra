/**
 * MCP 客户端（主进程侧）：真正起子进程 / 发 HTTP，与服务器说 JSON-RPC 2.0。
 *
 * 为什么放在主进程：stdio 需要 `child_process`，渲染进程里的沙箱 worker 没有；
 * 且连接要按「服务器配置」复用（每次工具调用都重连一次会慢到不能用）。
 *
 * 生命周期：
 * - 首次 `mcpCall` 按 config 建连接（并发共享同一个启动 Promise，只握手一次）；
 * - 之后每次调用复用它，空闲 10 分钟由清扫器关掉；
 * - config 变了（key 不同）就换一条连接，旧的自然被清扫。
 *
 * 错误一律收成 `{ ok:false, error }`，不把 env / headers 里的密钥带回渲染进程。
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
}

const CLIENT_INFO = { name: 'unyra', version: '0.8.1' }
const PROTOCOL_VERSION = '2024-11-05'
const REQUEST_TIMEOUT_MS = 60_000
const IDLE_CLOSE_MS = 10 * 60_000

/** 一条与 MCP 服务器的连接：统一收口 stdio 与 http 两种传输 */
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
  lastUsed = Date.now()

  constructor(key: string, cfg: McpServerConfig) {
    this.key = key
    this.cfg = cfg
  }

  get idleFor(): number {
    return Date.now() - this.lastUsed
  }

  /** 首次使用才握手；并发调用共享同一个 Promise（不重复 initialize） */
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
    await this.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { roots: { listChanged: false } },
      clientInfo: CLIENT_INFO,
    })
    this.notify('notifications/initialized', {})
    this.initialized = true
  }

  private spawnStdio(): void {
    const command = String(this.cfg.command ?? '').trim()
    if (!command) throw new Error('stdio 服务器缺少 command')
    const child = spawn(command, this.cfg.args ?? [], {
      env: { ...process.env, ...(this.cfg.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
      // Windows 上 npx / uvx 这类是 .cmd：经 shell 才能解析；类 Unix 直接 exec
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
      this.failAll(new Error('MCP 服务器已退出（code=' + String(code) + '）' + this.stderrHint()))
    })
    child.on('error', (err) => this.failAll(err))
  }

  private stderrHint(): string {
    return this.stderrTail.length ? '：' + this.stderrTail.slice(-2).join(' | ') : ''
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
      return // 非 JSON 的输出（服务器日志）直接忽略
    }
    // 服务器的反向请求（sampling 等）：本客户端不支持，明确回错误，别让它一直等
    if (msg.method && typeof msg.id === 'number') {
      this.post({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: '客户端不支持该方法' } }).catch(() => {})
      return
    }
    if (typeof msg.id !== 'number') return
    const call = this.pending.get(msg.id)
    if (!call) return
    this.pending.delete(msg.id)
    clearTimeout(call.timer)
    if (msg.error) call.reject(new Error(msg.error.message || 'MCP 调用失败'))
    else call.resolve(msg.result)
  }

  private async post(message: JsonRpcMessage): Promise<void> {
    if (this.cfg.transport === 'stdio') {
      const child = this.child
      if (!child?.stdin || child.stdin.destroyed) throw new Error('MCP 服务器进程不在了' + this.stderrHint())
      child.stdin.write(JSON.stringify(message) + '\n')
      return
    }
    const url = String(this.cfg.url ?? '').trim()
    if (!url) throw new Error('http 服务器缺少 url')
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(this.cfg.headers ?? {}),
      ...(this.sessionId ? { 'mcp-session-id': this.sessionId } : {}),
    }
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(message) })
    // 会话 id 由服务器在 initialize 的响应头里给出，后续请求必须带上
    const sid = res.headers.get('mcp-session-id')
    if (sid) this.sessionId = sid
    if (message.id === undefined) return // 通知没有回包
    const type = res.headers.get('content-type') ?? ''
    if (!res.ok) throw new Error('MCP HTTP 请求失败（' + String(res.status) + '）')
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
          // 事件里的非 JSON 片段忽略
        }
      }
      throw new Error('MCP HTTP 响应里没有找到回包')
    }
    const json = (await res.json()) as JsonRpcMessage
    this.onMessage(JSON.stringify(json))
  }

  private notify(method: string, params: unknown): void {
    this.post({ jsonrpc: '2.0', method, params }).catch(() => {})
  }

  async request(method: string, params?: unknown): Promise<unknown> {
    if (this.closed) throw new Error('MCP 连接已关闭')
    const id = this.nextId++
    this.lastUsed = Date.now()
    return await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('MCP 调用超时（' + String(REQUEST_TIMEOUT_MS) + 'ms）：' + method))
      }, REQUEST_TIMEOUT_MS)
      this.pending.set(id, { resolve, reject, timer })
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
    this.failAll(new Error('MCP 连接已关闭'))
    const child = this.child
    this.child = null
    try {
      child?.kill()
    } catch {
      // 进程已经没了，无所谓
    }
  }
}

const connections = new Map<string, McpConnection>()

/** 配置指纹：同一台服务器改了命令 / 地址就算另一条连接 */
function keyOf(cfg: McpServerConfig): string {
  return JSON.stringify([cfg.transport, cfg.command ?? '', cfg.args ?? [], cfg.url ?? ''])
}

function connOf(cfg: McpServerConfig): McpConnection {
  const key = keyOf(cfg)
  let conn = connections.get(key)
  if (!conn) {
    const fresh = new McpConnection(key, cfg)
    connections.set(key, fresh)
    // 连不上时别把死连接留在池子里，下次重新试
    fresh.ensureReady().catch(() => {
      fresh.close()
      if (connections.get(key) === fresh) connections.delete(key)
    })
    conn = fresh
  }
  return conn
}

/** 按方法分发：把 MCP 的原始协议收成沙箱能直接用的形状 */
async function dispatch(conn: McpConnection, method: McpCallRequest['method'], params: unknown): Promise<unknown> {
  const p = (params ?? {}) as Record<string, unknown>
  switch (method) {
    case 'ping':
      return await conn.request('ping', {})
    case 'tools': {
      // 分页最多翻 5 页：工具特别多的服务器也不至于把上下文撑爆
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
      if (!name) throw new Error('callTool 缺少 name')
      return await conn.request('tools/call', {
        name,
        arguments: (p.arguments ?? {}) as Record<string, unknown>,
      })
    }
    case 'resources': {
      const res = (await conn.request('resources/list', {})) as { resources?: unknown[] }
      return { resources: res?.resources ?? [] }
    }
    case 'readResource': {
      const uri = String(p.uri ?? '').trim()
      if (!uri) throw new Error('readResource 缺少 uri')
      return await conn.request('resources/read', { uri })
    }
    case 'prompts': {
      const res = (await conn.request('prompts/list', {})) as { prompts?: unknown[] }
      return { prompts: res?.prompts ?? [] }
    }
    case 'getPrompt': {
      const name = String(p.name ?? '').trim()
      if (!name) throw new Error('getPrompt 缺少 name')
      return await conn.request('prompts/get', {
        name,
        arguments: (p.arguments ?? {}) as Record<string, string>,
      })
    }
    case 'close':
      return { closed: true }
    default:
      throw new Error('不支持的 MCP 方法：' + String(method))
  }
}

/** IPC 入口：一次调用 = 一台服务器上的一个动作 */
export async function mcpCall(req: McpCallRequest): Promise<McpCallResult> {
  const cfg = req?.config
  if (!cfg || !cfg.id || !cfg.transport) return { ok: false, error: 'MCP 配置不完整（缺 id / transport）' }
  if (cfg.transport === 'stdio' && !String(cfg.command ?? '').trim()) {
    return { ok: false, error: 'stdio 服务器缺少 command' }
  }
  if (cfg.transport === 'http' && !String(cfg.url ?? '').trim()) {
    return { ok: false, error: 'http 服务器缺少 url' }
  }
  if (req.method === 'close') {
    const conn = connections.get(keyOf(cfg))
    if (conn) {
      conn.close()
      connections.delete(keyOf(cfg))
    }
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

/** 空闲连接清扫：应用退出或长时间没人用就关掉子进程，别留孤儿 */
export function cleanupMcpConnections(force = false): void {
  for (const [key, conn] of connections) {
    if (force || conn.idleFor > IDLE_CLOSE_MS) {
      conn.close()
      connections.delete(key)
    }
  }
}
