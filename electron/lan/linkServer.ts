/**
 * LAN link server: presence discovery, 4-digit pairing and token-authenticated requests.
 *
 * Endpoints:
 *   GET  /api/link/info     public handshake (protocol + server identity only)
 *   GET  /api/link/me       Bearer token required
 *   POST /api/link/ping     Bearer token required
 *   POST /api/link/unpair   Bearer token required (revokes the calling device)
 *   WS   /ws/presence       unauthenticated presence channel (announce / pairing only)
 *
 * The 4-digit pairing code is generated on the desktop and never sent over the wire. A mobile
 * must prove it saw the code on the desktop screen to receive a bearer token; requests without a
 * valid token are rejected. Tokens are stored hashed on disk.
 */
import crypto from 'node:crypto'
import http from 'node:http'
import { WebSocketServer, WebSocket } from 'ws'
import { getUserDataDir } from '../storage/userData'
import { t } from '../i18n'
import { getLanIpList } from './netInfo'
import { LinkStore, newLinkToken } from './linkStore'
import { handleLinkResourceHttp } from './linkMobileHttp'
import {
  LINK_DEFAULT_PORT,
  LINK_PAIR_CODE_TTL_MS,
  LINK_PAIR_MAX_ATTEMPTS,
  LINK_PAIR_QR_TTL_MS,
  LINK_PROTOCOL,
  type LinkDesktopInfo,
  type LinkChatProvider,
  type LinkDevicePlatform,
  type LinkMeResponse,
  type LinkPairedDevice,
  type LinkPairQrInfo,
  type LinkPairQrScanResponse,
  type LinkPairingInfo,
  type LinkPairingStartResult,
  type LinkPingResponse,
  type LinkPresenceClientMessage,
  type LinkPresenceDevice,
  type LinkPresenceServerMessage,
  type LinkServerInfo,
  type LinkServerStatus,
} from '../../shared/link'

interface PresenceConnection {
  ws: WebSocket
  ip: string
  deviceId: string
  deviceName: string
  platform: LinkDevicePlatform
  model?: string
  exposedAt: number
  lastSeenAt: number
  paired: boolean
}

interface PairingSession {
  sessionId: string
  deviceId: string
  deviceName: string
  code: string
  createdAt: number
  expiresAt: number
  attemptsLeft: number
  state: LinkPairingInfo['state']
  error?: string
  timer: NodeJS.Timeout
  ws: WebSocket
}

export interface LinkServerOptions {
  port?: number
  dataDir?: string
  serverName?: string
  version?: string
}

const MAX_BODY_BYTES = 16 * 1024
const MAX_SEND_BODY_BYTES = 16 * 1024 * 1024
const PLATFORMS: ReadonlySet<string> = new Set(['ios', 'android', 'web', 'windows', 'macos', 'linux', 'unknown'])

function normalizePlatform(value: unknown): LinkDevicePlatform {
  return typeof value === 'string' && PLATFORMS.has(value) ? (value as LinkDevicePlatform) : 'unknown'
}

function normalizeIp(raw: string | undefined): string {
  if (!raw) return ''
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded) return
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}

function readJsonBody(req: http.IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBytes) {
        reject(new Error('payload_too_large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!chunks.length) {
        resolve({})
        return
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {})
      } catch {
        resolve({})
      }
    })
    req.on('error', reject)
  })
}

function codesEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  if (ba.length !== bb.length) return false
  try {
    return crypto.timingSafeEqual(ba, bb)
  } catch {
    return false
  }
}

export class LinkServer {
  private server: http.Server | null = null
  private wss: WebSocketServer | null = null
  private running = false
  private port: number
  private version: string
  private serverName: string
  private store: LinkStore | null = null
  private readonly options: LinkServerOptions
  private devices = new Map<string, PresenceConnection>()
  private session: PairingSession | null = null
  private statusListeners = new Set<(status: LinkServerStatus) => void>()
  private lastError: string | undefined
  private chatProvider: LinkChatProvider | null = null
  private pairQrToken: string | null = null
  private pairQrExpiresAt = 0

  constructor(options: LinkServerOptions = {}) {
    this.options = options
    this.port = options.port ?? LINK_DEFAULT_PORT
    this.version = options.version ?? '0.9.0'
    this.serverName = options.serverName ?? t('Unyra')
  }

  /** Main process cannot reach renderer Agent stores directly: install the RPC bridge that does. */
  setChatProvider(provider: LinkChatProvider | null): void {
    this.chatProvider = provider
  }

  private ensureStore(): LinkStore {
    if (!this.store) {
      this.store = new LinkStore(this.options.dataDir ?? getUserDataDir())
    }
    return this.store
  }

  private desktopInfo(): LinkDesktopInfo {
    return { id: this.ensureStore().getServerId(), name: this.serverName, version: this.version }
  }

  getStatus(): LinkServerStatus {
    const store = this.ensureStore()
    const ips = getLanIpList()
    const devices: LinkPresenceDevice[] = Array.from(this.devices.values()).map((d) => ({
      deviceId: d.deviceId,
      name: d.deviceName,
      platform: d.platform,
      ...(d.model ? { model: d.model } : {}),
      ip: d.ip,
      exposedAt: d.exposedAt,
      lastSeenAt: d.lastSeenAt,
      paired: d.paired,
    }))
    const pairedDevices: LinkPairedDevice[] = store.listPaired().map((d) => {
      const online = this.devices.get(d.deviceId)
      return online ? { ...d, lastSeenAt: online.lastSeenAt } : d
    })
    const pairQr = this.pairQrInfo()
    return {
      running: this.running,
      port: this.port,
      ips: ips.allIps,
      primaryIp: ips.defaultIp,
      serverId: store.getServerId(),
      serverName: this.serverName,
      version: this.version,
      protocol: LINK_PROTOCOL,
      devices,
      pairedDevices,
      pairing: this.session ? this.sessionInfo(this.session) : null,
      ...(pairQr ? { pairQr } : {}),
      ...(this.lastError ? { error: this.lastError } : {}),
    }
  }

  /** Short-lived one-time QR payload; rotated after each successful scan or expiry. */
  private pairQrInfo(): LinkPairQrInfo | undefined {
    if (!this.running) return undefined
    const now = Date.now()
    if (!this.pairQrToken || now >= this.pairQrExpiresAt) {
      this.pairQrToken = crypto.randomBytes(18).toString('base64url')
      this.pairQrExpiresAt = now + LINK_PAIR_QR_TTL_MS
    }
    const ips = getLanIpList()
    const params = new URLSearchParams({
      v: '1',
      host: ips.defaultIp,
      port: String(this.port),
      token: this.pairQrToken,
      sid: this.ensureStore().getServerId(),
      name: this.serverName,
    })
    return { url: `unyra://pair?${params.toString()}`, expiresAt: this.pairQrExpiresAt }
  }

  onStatusChange(cb: (status: LinkServerStatus) => void): () => void {
    this.statusListeners.add(cb)
    return () => this.statusListeners.delete(cb)
  }

  private notifyStatus(): void {
    const status = this.getStatus()
    for (const cb of this.statusListeners) {
      try {
        cb(status)
      } catch {}
    }
  }

  private sessionInfo(session: PairingSession): LinkPairingInfo {
    return {
      sessionId: session.sessionId,
      deviceId: session.deviceId,
      deviceName: session.deviceName,
      code: session.code,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      attemptsLeft: session.attemptsLeft,
      state: session.state,
      ...(session.error ? { error: session.error } : {}),
    }
  }

  async start(overrides: { port?: number; version?: string } = {}): Promise<LinkServerStatus> {
    if (overrides.version) this.version = overrides.version
    if (this.running && this.server) return this.getStatus()
    this.ensureStore()
    const desired = overrides.port ?? this.options.port ?? LINK_DEFAULT_PORT

    const server = http.createServer((req, res) => {
      void this.handleHttp(req, res).catch((err) => {
        console.error('[LinkServer] HTTP handler error:', err)
        sendJson(res, 500, { ok: false, error: 'internal_error' })
      })
    })
    const wss = new WebSocketServer({ server, path: '/ws/presence', maxPayload: MAX_BODY_BYTES })
    wss.on('connection', (ws, req) => this.handleConnection(ws, req))

    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (err: Error) => reject(err)
        server.once('error', onError)
        server.listen(desired, '0.0.0.0', () => {
          server.removeListener('error', onError)
          resolve()
        })
      })
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err)
      try {
        wss.close()
      } catch {}
      try {
        server.close()
      } catch {}
      this.notifyStatus()
      return this.getStatus()
    }

    const address = server.address()
    if (address && typeof address === 'object') this.port = address.port
    this.server = server
    this.wss = wss
    this.running = true
    this.lastError = undefined
    server.on('error', (err) => {
      this.lastError = err.message
      console.error('[LinkServer] Service error:', err)
      this.notifyStatus()
    })
    this.notifyStatus()
    return this.getStatus()
  }

  async stop(): Promise<boolean> {
    if (this.session) {
      clearTimeout(this.session.timer)
      this.session = null
    }
    this.pairQrToken = null
    this.pairQrExpiresAt = 0
    for (const conn of this.devices.values()) {
      try {
        conn.ws.terminate()
      } catch {}
    }
    this.devices.clear()
    if (this.wss) {
      for (const client of this.wss.clients) {
        try {
          client.terminate()
        } catch {}
      }
      await new Promise<void>((resolve) => this.wss?.close(() => resolve()))
      this.wss = null
    }
    if (this.server) {
      const s = this.server
      this.server = null
      await new Promise<void>((resolve) => s.close(() => resolve()))
    }
    this.running = false
    this.notifyStatus()
    return true
  }

  /** PC-side "search": drop stale presence sockets and return the current exposed-device snapshot */
  searchDevices(): LinkServerStatus {
    for (const [id, conn] of this.devices.entries()) {
      if (conn.ws.readyState !== WebSocket.OPEN) this.devices.delete(id)
    }
    this.notifyStatus()
    return this.getStatus()
  }

  startPairing(deviceId: string): LinkPairingStartResult {
    const conn = this.devices.get(deviceId)
    if (!conn || conn.ws.readyState !== WebSocket.OPEN) {
      return { ok: false, error: t('The device is offline. Make sure the phone app is open and on the same network.') }
    }
    if (this.session) this.cancelPairingInternal('replaced')
    const code = crypto.randomInt(0, 10000).toString().padStart(4, '0')
    const createdAt = Date.now()
    const expiresAt = createdAt + LINK_PAIR_CODE_TTL_MS
    const sessionId = `pair_${crypto.randomBytes(8).toString('hex')}`
    const session: PairingSession = {
      sessionId,
      deviceId: conn.deviceId,
      deviceName: conn.deviceName,
      code,
      createdAt,
      expiresAt,
      attemptsLeft: LINK_PAIR_MAX_ATTEMPTS,
      state: 'waiting',
      timer: setTimeout(() => this.expireSession(sessionId), LINK_PAIR_CODE_TTL_MS),
      ws: conn.ws,
    }
    this.session = session
    this.sendWs(conn.ws, {
      type: 'pairing_request',
      sessionId,
      desktopName: this.serverName,
      expiresAt,
    })
    this.notifyStatus()
    return { ok: true, session: this.sessionInfo(session) }
  }

  cancelPairing(sessionId?: string): boolean {
    if (!this.session) return false
    if (sessionId && this.session.sessionId !== sessionId) return false
    this.cancelPairingInternal('cancelled')
    return true
  }

  private cancelPairingInternal(code: 'replaced' | 'cancelled'): void {
    const session = this.session
    if (!session) return
    clearTimeout(session.timer)
    this.session = null
    this.sendWs(session.ws, { type: 'pairing_expired', sessionId: session.sessionId })
    this.notifyStatus()
    void code
  }

  private expireSession(sessionId: string): void {
    const session = this.session
    if (!session || session.sessionId !== sessionId) return
    clearTimeout(session.timer)
    this.session = null
    this.sendWs(session.ws, { type: 'pairing_expired', sessionId })
    this.notifyStatus()
  }

  private removeSession(session: PairingSession): void {
    clearTimeout(session.timer)
    if (this.session === session) this.session = null
  }

  unpairDevice(deviceId: string): boolean {
    const removed = this.ensureStore().removePaired(deviceId)
    const conn = this.devices.get(deviceId)
    if (conn) {
      conn.paired = false
      this.sendWs(conn.ws, { type: 'unpaired', ok: true })
    }
    if (removed) this.notifyStatus()
    return removed
  }

  private sendWs(ws: WebSocket, msg: LinkPresenceServerMessage): void {
    if (ws.readyState !== WebSocket.OPEN) return
    try {
      ws.send(JSON.stringify(msg))
    } catch {}
  }

  private handleConnection(ws: WebSocket, req: http.IncomingMessage): void {
    const ip = normalizeIp(req.socket.remoteAddress)
    const conn: PresenceConnection = {
      ws,
      ip,
      deviceId: '',
      deviceName: '',
      platform: 'unknown',
      exposedAt: Date.now(),
      lastSeenAt: Date.now(),
      paired: false,
    }

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString()) as LinkPresenceClientMessage
        if (!msg || typeof msg !== 'object') return
        this.handlePresenceMessage(conn, msg)
      } catch {
        // Ignore malformed presence frames
      }
    })

    const cleanup = () => {
      if (conn.deviceId && this.devices.get(conn.deviceId) === conn) {
        this.devices.delete(conn.deviceId)
        if (this.session && this.session.ws === ws) {
          const session = this.session
          this.removeSession(session)
        }
        this.notifyStatus()
      }
    }
    ws.on('close', cleanup)
    ws.on('error', cleanup)
  }

  private handlePresenceMessage(conn: PresenceConnection, msg: LinkPresenceClientMessage): void {
    switch (msg.type) {
      case 'presence_announce': {
        if (msg.protocol !== LINK_PROTOCOL) return
        if (typeof msg.deviceId !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(msg.deviceId)) return
        const deviceName =
          typeof msg.deviceName === 'string' && msg.deviceName.trim()
            ? msg.deviceName.trim().slice(0, 48)
            : t('Mobile device')
        const platform = normalizePlatform(msg.platform)
        const model = typeof msg.model === 'string' && msg.model.trim() ? msg.model.trim().slice(0, 48) : undefined
        const store = this.ensureStore()
        let paired = false
        if (typeof msg.token === 'string' && msg.token) {
          const record = store.findPairedByToken(msg.token)
          if (record && record.deviceId === msg.deviceId) {
            paired = true
            store.touchPaired(msg.deviceId, Date.now())
          }
        }
        const previous = this.devices.get(msg.deviceId)
        if (previous && previous !== conn && previous.ws.readyState === WebSocket.OPEN) {
          try {
            previous.ws.close()
          } catch {}
        }
        conn.deviceId = msg.deviceId
        conn.deviceName = deviceName
        conn.platform = platform
        conn.model = model
        conn.exposedAt = previous && previous !== conn ? previous.exposedAt : Date.now()
        conn.lastSeenAt = Date.now()
        conn.paired = paired
        this.devices.set(msg.deviceId, conn)
        this.sendWs(conn.ws, {
          type: 'presence_ack',
          protocol: LINK_PROTOCOL,
          serverId: store.getServerId(),
          serverName: this.serverName,
          serverVersion: this.version,
          paired,
        })
        this.notifyStatus()
        return
      }
      case 'presence_ping': {
        conn.lastSeenAt = Date.now()
        const store = this.ensureStore()
        if (conn.deviceId) store.touchPaired(conn.deviceId, conn.lastSeenAt)
        this.sendWs(conn.ws, { type: 'presence_pong', ...(typeof msg.t === 'number' ? { t: msg.t } : {}) })
        return
      }
      case 'pairing_verify': {
        if (!conn.deviceId) return
        conn.lastSeenAt = Date.now()
        this.handlePairingVerify(conn, msg.sessionId, msg.code)
        return
      }
      case 'pairing_cancel': {
        if (!conn.deviceId || !this.session) return
        if (this.session.deviceId !== conn.deviceId) return
        if (msg.sessionId && this.session.sessionId !== msg.sessionId) return
        this.cancelPairingInternal('cancelled')
        return
      }
      case 'unpair': {
        if (!conn.deviceId) return
        const store = this.ensureStore()
        if (typeof msg.token === 'string' && msg.token) {
          const record = store.findPairedByToken(msg.token)
          if (record && record.deviceId === conn.deviceId) {
            store.removePaired(conn.deviceId)
            conn.paired = false
            this.sendWs(conn.ws, { type: 'unpaired', ok: true })
            this.notifyStatus()
            return
          }
        }
        this.sendWs(conn.ws, { type: 'unpaired', ok: false })
        return
      }
      default:
        return
    }
  }

  private handlePairingVerify(conn: PresenceConnection, sessionId: string, rawCode: string): void {
    const session = this.session
    if (!session || session.sessionId !== sessionId) {
      this.sendWs(conn.ws, {
        type: 'pairing_result',
        sessionId: String(sessionId ?? ''),
        ok: false,
        error: t('The pairing request does not exist or has expired'),
        code: 'unknown_session',
      })
      return
    }
    if (session.deviceId !== conn.deviceId || session.ws !== conn.ws) {
      this.sendWs(conn.ws, {
        type: 'pairing_result',
        sessionId,
        ok: false,
        error: t('The device does not match the pairing request'),
        code: 'device_mismatch',
      })
      return
    }
    if (Date.now() > session.expiresAt) {
      this.removeSession(session)
      this.sendWs(conn.ws, {
        type: 'pairing_result',
        sessionId,
        ok: false,
        error: t('The pairing code has expired. Start the connection again on the computer.'),
        code: 'expired',
      })
      this.notifyStatus()
      return
    }
    const code = typeof rawCode === 'string' ? rawCode.trim() : ''
    if (!/^\d{4}$/.test(code) || !codesEqual(code, session.code)) {
      session.attemptsLeft -= 1
      if (session.attemptsLeft <= 0) {
        this.removeSession(session)
        this.sendWs(conn.ws, {
          type: 'pairing_result',
          sessionId,
          ok: false,
          error: t('Too many wrong pairing-code attempts. Start the connection again on the computer.'),
          code: 'too_many_attempts',
          attemptsLeft: 0,
        })
      } else {
        session.state = 'waiting'
        session.error = 'invalid_code'
        this.sendWs(conn.ws, {
          type: 'pairing_result',
          sessionId,
          ok: false,
          error: t('The pairing code is incorrect'),
          code: 'invalid_code',
          attemptsLeft: session.attemptsLeft,
        })
      }
      this.notifyStatus()
      return
    }

    const store = this.ensureStore()
    const token = newLinkToken()
    const pairedAt = Date.now()
    store.upsertPaired({
      deviceId: conn.deviceId,
      name: conn.deviceName,
      platform: conn.platform,
      ip: conn.ip,
      pairedAt,
      token,
    })
    conn.paired = true
    conn.lastSeenAt = pairedAt
    this.removeSession(session)
    this.sendWs(conn.ws, {
      type: 'pairing_result',
      sessionId,
      ok: true,
      token,
      desktop: this.desktopInfo(),
      deviceId: conn.deviceId,
      pairedAt,
    })
    this.notifyStatus()
  }

  private authenticate(req: http.IncomingMessage): LinkPairedDevice | null {
    const header = req.headers.authorization
    if (typeof header !== 'string') return null
    const match = /^Bearer\s+(\S+)$/i.exec(header.trim())
    if (!match) return null
    const token = match[1]
    const record = this.ensureStore().findPairedByToken(token)
    if (record) {
      this.ensureStore().touchPaired(record.deviceId, Date.now())
    }
    return record
  }

  private async handleHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
    res.setHeader('Access-Control-Max-Age', '600')
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    const url = new URL(req.url || '/', `http://localhost:${this.port}`)
    const pathname = url.pathname

    if (pathname === '/api/link/info' && req.method === 'GET') {
      const store = this.ensureStore()
      const info: LinkServerInfo = {
        ok: true,
        protocol: LINK_PROTOCOL,
        serverId: store.getServerId(),
        serverName: this.serverName,
        version: this.version,
      }
      sendJson(res, 200, info)
      return
    }

    if (pathname === '/api/link/pair/qr' && req.method === 'POST') {
      await this.handlePairQrScan(req, res)
      return
    }

    const isMe = pathname === '/api/link/me' && req.method === 'GET'
    const isPing = pathname === '/api/link/ping' && req.method === 'POST'
    const isUnpair = pathname === '/api/link/unpair' && req.method === 'POST'
    const isChats = pathname === '/api/link/chats' && req.method === 'GET'
    const isMessages = pathname === '/api/link/chats/messages' && req.method === 'GET'
    const isSend = pathname === '/api/link/chats/send' && req.method === 'POST'
    const isAsk = pathname === '/api/link/chats/ask' && req.method === 'POST'
    const isMedia = pathname === '/api/link/media' && req.method === 'GET'
    const isGoals = pathname === '/api/link/goals' && req.method === 'GET'
    const isGoalUpdate = pathname === '/api/link/goals/update' && req.method === 'POST'
    const isGlosses = pathname === '/api/link/glosses' && req.method === 'GET'
    const isProfile = pathname === '/api/link/profile' && req.method === 'GET'
    const isProfileUpdate = pathname === '/api/link/profile/update' && req.method === 'POST'
    const isProfileSwitch = pathname === '/api/link/profile/switch' && req.method === 'POST'
    const isResources = pathname === '/api/link/resources' && req.method === 'GET'
    const isResourceContent = pathname === '/api/link/resources/content' && req.method === 'GET'
    const isChatApi = isChats || isMessages || isSend || isAsk
    const isResourceApi =
      isMedia ||
      isGoals ||
      isGoalUpdate ||
      isGlosses ||
      isProfile ||
      isProfileUpdate ||
      isProfileSwitch ||
      isResources ||
      isResourceContent
    if (!isMe && !isPing && !isUnpair && !isChatApi && !isResourceApi) {
      sendJson(res, 404, { ok: false, error: 'not_found' })
      return
    }

    const device = this.authenticate(req)
    if (!device) {
      res.setHeader('WWW-Authenticate', 'Bearer')
      sendJson(res, 401, { ok: false, error: 'unauthorized' })
      return
    }

    if (isChatApi) {
      await this.handleChatHttp(req, res, url, isChats, isMessages, isSend, isAsk)
      return
    }
    if (isResourceApi) {
      const provider = this.chatProvider
      if (!provider) {
        sendJson(res, 503, { ok: false, error: 'desktop_unavailable' })
        return
      }
      await handleLinkResourceHttp(provider, req, res, url, {
        isMedia,
        isGoals,
        isGoalUpdate,
        isGlosses,
        isProfile,
        isProfileUpdate,
        isProfileSwitch,
        isResources,
        isResourceContent,
      })
      return
    }

    if (isMe) {
      const body: LinkMeResponse = {
        ok: true,
        desktop: this.desktopInfo(),
        device: { id: device.deviceId, name: device.name, platform: device.platform },
        pairedAt: device.pairedAt,
      }
      sendJson(res, 200, body)
      return
    }

    if (isPing) {
      let message = ''
      try {
        const body = await readJsonBody(req)
        if (typeof body.message === 'string') message = body.message.slice(0, 500)
      } catch {
        sendJson(res, 413, { ok: false, error: 'payload_too_large' })
        return
      }
      const body: LinkPingResponse = {
        ok: true,
        pong: true,
        echo: message,
        desktopName: this.serverName,
        serverTime: Date.now(),
      }
      sendJson(res, 200, body)
      return
    }

    // POST /api/link/unpair
    this.ensureStore().removePaired(device.deviceId)
    const conn = this.devices.get(device.deviceId)
    if (conn) {
      conn.paired = false
      this.sendWs(conn.ws, { type: 'unpaired', ok: true })
    }
    this.notifyStatus()
    sendJson(res, 200, { ok: true })
  }

  private async handleChatHttp(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL,
    isChats: boolean,
    isMessages: boolean,
    isSend: boolean,
    isAsk: boolean,
  ): Promise<void> {
    const provider = this.chatProvider
    if (!provider) {
      sendJson(res, 503, { ok: false, error: 'desktop_unavailable' })
      return
    }
    try {
      if (isChats) {
        const goalId = (url.searchParams.get('goalId') ?? '').trim()
        const data = goalId
          ? await provider.request('listChats', { goalId })
          : await provider.request('listChats')
        sendJson(res, 200, data)
        return
      }
      if (isMessages) {
        const chatId = (url.searchParams.get('id') ?? url.searchParams.get('chatId') ?? '').trim()
        if (!chatId) {
          sendJson(res, 400, { ok: false, error: 'missing_chat_id' })
          return
        }
        const sinceRaw = Number(url.searchParams.get('since') ?? '')
        const beforeId = (url.searchParams.get('before') ?? url.searchParams.get('beforeId') ?? '').trim()
        const limitRaw = Number(url.searchParams.get('limit') ?? '')
        const params: Record<string, unknown> = { chatId }
        if (Number.isFinite(sinceRaw) && sinceRaw > 0) params.since = Math.floor(sinceRaw)
        if (beforeId) params.beforeId = beforeId.slice(0, 200)
        if (Number.isFinite(limitRaw) && limitRaw > 0) params.limit = Math.min(100, Math.floor(limitRaw))
        const data = await provider.request('getMessages', params)
        sendJson(res, 200, data)
        return
      }
      if (isSend) {
        let body: Record<string, unknown>
        try {
          body = await readJsonBody(req, MAX_SEND_BODY_BYTES)
        } catch {
          sendJson(res, 413, { ok: false, error: 'upload_too_large' })
          return
        }
        const chatId = typeof body.chatId === 'string' ? body.chatId.trim() : ''
        const text = typeof body.text === 'string' ? body.text : ''
        if (!chatId) {
          sendJson(res, 400, { ok: false, error: 'missing_chat_id' })
          return
        }
        const uploads = Array.isArray(body.uploads) ? body.uploads : []
        if (uploads.length > 6) {
          sendJson(res, 413, { ok: false, error: 'upload_too_large' })
          return
        }
        if (!text.trim() && !uploads.length) {
          sendJson(res, 400, { ok: false, error: 'empty_message' })
          return
        }
        if (text.length > 4000) {
          sendJson(res, 400, { ok: false, error: 'message_too_long' })
          return
        }
        const params: Record<string, unknown> = { chatId, text }
        if (uploads.length) params.uploads = uploads
        if (typeof body.roleId === 'string' && body.roleId.trim()) params.roleId = body.roleId.trim()
        if (typeof body.goalId === 'string' && body.goalId.trim()) params.goalId = body.goalId.trim()
        const data = await provider.request('sendMessage', params)
        sendJson(res, 200, data)
        return
      }
      if (isAsk) {
        const body = await readJsonBody(req)
        const askId = typeof body.askId === 'string' ? body.askId.trim() : ''
        const action = body.action === 'submit' || body.action === 'cancel' ? body.action : null
        if (!askId || !action) {
          sendJson(res, 400, { ok: false, error: 'invalid_ask_action' })
          return
        }
        if (action === 'submit') {
          if (!Array.isArray(body.answers)) {
            sendJson(res, 400, { ok: false, error: 'invalid_ask_answers' })
            return
          }
          const data = await provider.request('answerAsk', { askId, answers: body.answers })
          sendJson(res, 200, data)
        } else {
          const data = await provider.request('cancelAsk', { askId })
          sendJson(res, 200, data)
        }
      }
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : 'chat_request_failed'
      sendJson(res, 500, { ok: false, error: message })
    }
  }

  private async handlePairQrScan(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (!this.running) {
      sendJson(res, 503, { ok: false, error: t('The pairing service is not running yet'), code: 'not_running' })
      return
    }
    let body: Record<string, unknown>
    try {
      body = await readJsonBody(req)
    } catch {
      sendJson(res, 413, { ok: false, error: 'payload_too_large', code: 'payload_too_large' })
      return
    }
    const token = typeof body.token === 'string' ? body.token.trim() : ''
    const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : ''
    if (!deviceId || !/^[A-Za-z0-9_-]{8,80}$/.test(deviceId) || !token) {
      sendJson(res, 400, { ok: false, error: t('Missing device info or QR code token'), code: 'bad_request' })
      return
    }
    if (!this.pairQrToken || Date.now() > this.pairQrExpiresAt) {
      sendJson(res, 401, { ok: false, error: t('The QR code has expired. Refresh it on the computer and scan again.'), code: 'expired' })
      return
    }
    if (!codesEqual(token, this.pairQrToken)) {
      sendJson(res, 401, { ok: false, error: t('The QR code is invalid. Scan again.'), code: 'invalid_token' })
      return
    }
    const deviceName =
      typeof body.deviceName === 'string' && body.deviceName.trim()
        ? body.deviceName.trim().slice(0, 48)
        : t('Mobile device')
    const platform = normalizePlatform(body.platform)
    const store = this.ensureStore()
    const newToken = newLinkToken()
    const pairedAt = Date.now()
    const ip = normalizeIp(req.socket.remoteAddress)
    store.upsertPaired({ deviceId, name: deviceName, platform, ip, pairedAt, token: newToken })
    // One-time QR: consume and immediately let the desktop display rotate to a fresh code.
    this.pairQrToken = null
    this.pairQrExpiresAt = 0
    const conn = this.devices.get(deviceId)
    if (conn) {
      conn.paired = true
      conn.lastSeenAt = pairedAt
    }
    const result: LinkPairQrScanResponse = {
      ok: true,
      token: newToken,
      desktop: this.desktopInfo(),
      deviceId,
      pairedAt,
    }
    this.notifyStatus()
    sendJson(res, 200, result)
  }
}

export const linkServer = new LinkServer()