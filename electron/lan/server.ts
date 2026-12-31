import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { WebSocketServer, WebSocket } from 'ws'
import QRCode from 'qrcode'
import { getUserDataDir } from '../storage/userData'
import { getLanIpList } from './netInfo'
import { getMobileHtml } from './mobileHtml'
import { t } from '../i18n'
import type {
  LanDeviceInfo,
  LanRequestFileOptions,
  LanRequestFileResult,
  LanServerStatus,
  LanUploadedFile,
  LanWsClientMessage,
  LanWsServerMessage,
} from '../../shared/lan'

interface ConnectedClient {
  info: LanDeviceInfo
  ws: WebSocket
}

interface PendingRequest {
  resolve: (res: LanRequestFileResult) => void
  reject: (err: unknown) => void
  timer: NodeJS.Timeout
  options: LanRequestFileOptions
}

const DEFAULT_PORT = 51888
const MAX_HISTORY = 100

class LanTransferServer {
  private server: http.Server | null = null
  private wss: WebSocketServer | null = null
  private port: number = DEFAULT_PORT
  private selectedIp: string = ''
  private running = false

  private devices = new Map<string, ConnectedClient>()
  private files: LanUploadedFile[] = []
  private pendingRequests = new Map<string, PendingRequest>()
  private pingInterval: NodeJS.Timeout | null = null

  /** State and event listeners (notify IPC / desktop) */
  private statusListeners = new Set<(status: LanServerStatus) => void>()
  private fileListeners = new Set<(file: LanUploadedFile) => void>()
  private deviceListeners = new Set<(devices: LanDeviceInfo[]) => void>()

  public onStatusChange(cb: (status: LanServerStatus) => void): () => void {
    this.statusListeners.add(cb)
    return () => this.statusListeners.delete(cb)
  }

  public onFileReceived(cb: (file: LanUploadedFile) => void): () => void {
    this.fileListeners.add(cb)
    return () => this.fileListeners.delete(cb)
  }

  public onDeviceChange(cb: (devices: LanDeviceInfo[]) => void): () => void {
    this.deviceListeners.add(cb)
    return () => this.deviceListeners.delete(cb)
  }

  private notifyStatus(): void {
    const status = this.getStatus()
    for (const cb of this.statusListeners) {
      try { cb(status) } catch {}
    }
  }

  private notifyFile(file: LanUploadedFile): void {
    for (const cb of this.fileListeners) {
      try { cb(file) } catch {}
    }
  }

  private notifyDevices(): void {
    const devList = Array.from(this.devices.values()).map((d) => d.info)
    for (const cb of this.deviceListeners) {
      try { cb(devList) } catch {}
    }
    this.notifyStatus()
  }

  /** Get the persistence directory */
  public getStorageDir(): string {
    const baseDir = getUserDataDir()
    const target = path.join(baseDir, 'lan-transfers')
    if (!fs.existsSync(target)) {
      fs.mkdirSync(target, { recursive: true })
    }
    return target
  }

  /** Get the current connection URL */
  public getConnectUrl(ip?: string): string {
    const host = ip || this.selectedIp || getLanIpList().defaultIp
    return `http://${host}:${this.port}`
  }

  /** Generate the QR-code Base64 DataURL */
  public async getQrDataUrl(ip?: string): Promise<string> {
    const url = this.getConnectUrl(ip)
    try {
      return await QRCode.toDataURL(url, {
        margin: 2,
        width: 300,
        color: {
          dark: '#0f172a',
          light: '#ffffff',
        },
      })
    } catch {
      return ''
    }
  }

  /** Get the current service snapshot state */
  public getStatus(): LanServerStatus {
    const { defaultIp, allIps } = getLanIpList()
    const currentIp = this.selectedIp || defaultIp
    return {
      running: this.running,
      port: this.port,
      ipList: allIps,
      selectedIp: currentIp,
      qrUrl: this.getConnectUrl(currentIp),
      devices: Array.from(this.devices.values()).map((d) => d.info),
      files: [...this.files],
    }
  }

  /** Switch the selected LAN IP (for showing the QR code on multi-NIC machines) */
  public setSelectedIp(ip: string): LanServerStatus {
    this.selectedIp = ip
    this.notifyStatus()
    return this.getStatus()
  }

  /** Find an available port and start the HTTP + WebSocket service */
  public async start(desiredPort = DEFAULT_PORT): Promise<LanServerStatus> {
    if (this.running && this.server) {
      return this.getStatus()
    }

    const { defaultIp } = getLanIpList()
    if (!this.selectedIp) {
      this.selectedIp = defaultIp
    }

    const port = await this.findAvailablePort(desiredPort)
    this.port = port

    const server = http.createServer((req, res) => {
      this.handleHttpRequest(req, res)
    })

    const wss = new WebSocketServer({ server, path: '/ws' })
    this.setupWebSocketServer(wss)

    await new Promise<void>((resolve, reject) => {
      server.listen(this.port, '0.0.0.0', () => {
        this.server = server
        this.wss = wss
        this.running = true
        resolve()
      })
      server.on('error', (err) => {
        reject(err)
      })
    })

    // Heartbeat keep-alive
    this.pingInterval = setInterval(() => {
      const now = Date.now()
      for (const [id, client] of this.devices.entries()) {
        if (now - client.info.lastSeenAt > 60000) {
          // Clean up after 60 s with no heartbeat
          try { client.ws.terminate() } catch {}
          this.devices.delete(id)
        } else if (client.ws.readyState === WebSocket.OPEN) {
          try {
            const pingMsg: LanWsServerMessage = { type: 'ping' }
            client.ws.send(JSON.stringify(pingMsg))
          } catch {}
        }
      }
    }, 15000)

    this.notifyStatus()
    return this.getStatus()
  }

  /** Stop the service */
  public async stop(): Promise<boolean> {
    if (this.pingInterval) {
      clearInterval(this.pingInterval)
      this.pingInterval = null
    }

    // Clear all pending intent requests
    for (const [, pending] of this.pendingRequests.entries()) {
      clearTimeout(pending.timer)
      pending.resolve({ ok: false, error: t('The service has stopped') })
    }
    this.pendingRequests.clear()

    // Close all WS
    if (this.wss) {
      for (const client of this.devices.values()) {
        try { client.ws.close() } catch {}
      }
      this.wss.close()
      this.wss = null
    }
    this.devices.clear()

    if (this.server) {
      await new Promise<void>((resolve) => {
        this.server?.close(() => resolve())
      })
      this.server = null
    }

    this.running = false
    this.notifyStatus()
    return true
  }

  /** Automatically replay retained intent requests to newly connected devices */
  private dispatchRetainedRequests(deviceId: string): void {
    const client = this.devices.get(deviceId)
    if (!client || client.ws.readyState !== WebSocket.OPEN) return

    for (const [requestId, pending] of this.pendingRequests.entries()) {
      if (pending.options.deviceId && pending.options.deviceId !== deviceId) {
        continue
      }
      const msg: LanWsServerMessage = {
        type: 'request_file',
        requestId,
        prompt: pending.options.prompt,
        accept: pending.options.accept,
      }
      try {
        client.ws.send(JSON.stringify(msg))
      } catch (err) {
        console.error('[LanServer] Failed to send retained intent:', err)
      }
    }
  }

  /** Cancel all retained / pending intent requests */
  public cancelPendingRequests(reason = t('The user canceled the request')): void {
    for (const [, pending] of this.pendingRequests.entries()) {
      clearTimeout(pending.timer)
      pending.resolve({ ok: false, error: reason })
    }
    this.pendingRequests.clear()
  }

  /** Core API: publish an intent to fetch a file to connected devices */
  public async requestDeviceFile(options: LanRequestFileOptions = {}): Promise<LanRequestFileResult> {
    // Ensure the service is running
    if (!this.running) {
      await this.start()
    }

    const onlineDevices = Array.from(this.devices.values())
    if (onlineDevices.length === 0 && !options.waitForDevice) {
      return { ok: false, error: t('No phone device is connected. Scan the QR code with your phone first.') }
    }

    const requestId = 'req_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8)
    const timeoutMs = options.timeoutMs || 180000

    return new Promise<LanRequestFileResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(requestId)
        resolve({ ok: false, error: t('Timed out waiting for the phone to upload') })
      }, timeoutMs)

      this.pendingRequests.set(requestId, {
        resolve,
        reject,
        timer,
        options,
      })

      // Send the intent message to the target device or all online devices
      const msg: LanWsServerMessage = {
        type: 'request_file',
        requestId,
        prompt: options.prompt,
        accept: options.accept,
      }
      const raw = JSON.stringify(msg)

      let sentCount = 0
      for (const client of onlineDevices) {
        if (!options.deviceId || client.info.id === options.deviceId) {
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.send(raw)
            sentCount++
          }
        }
      }

      if (sentCount === 0 && !options.waitForDevice) {
        clearTimeout(timer)
        this.pendingRequests.delete(requestId)
        resolve({ ok: false, error: t('The target device is offline or the message could not be sent') })
      }
    })
  }

  /** Handle HTTP requests */
  private async handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    // Set CORS
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', '*')

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    const rawUrl = req.url || '/'
    const parsed = new URL(rawUrl, `http://localhost:${this.port}`)
    const pathname = parsed.pathname

    if (pathname === '/' || pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(getMobileHtml())
      return
    }

    if (pathname === '/logo-badge.png') {
      const logoFile = [
        path.join(__dirname, '..', 'dist', 'logo-badge.png'),
        path.join(__dirname, '..', 'public', 'logo-badge.png'),
        path.join(__dirname, '..', '..', 'public', 'logo-badge.png'),
      ].find((candidate) => fs.existsSync(candidate))
      if (logoFile) {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' })
        fs.createReadStream(logoFile).pipe(res)
        return
      }
      res.writeHead(404)
      res.end()
      return
    }

    if (pathname === '/api/status') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(this.getStatus()))
      return
    }

    if (pathname === '/api/upload' && req.method === 'POST') {
      await this.handleFileUpload(req, res, parsed)
      return
    }

    if (pathname.startsWith('/api/file/')) {
      const fileId = pathname.slice('/api/file/'.length)
      const target = this.files.find((f) => f.id === fileId)
      if (target && fs.existsSync(target.path)) {
        res.writeHead(200, {
          'Content-Type': target.mime || 'application/octet-stream',
          'Content-Disposition': `inline; filename="${encodeURIComponent(target.name)}"`,
        })
        fs.createReadStream(target.path).pipe(res)
        return
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end(t('The file does not exist'))
      return
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not Found')
  }

  /** Handle file upload */
  private async handleFileUpload(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL,
  ): Promise<void> {
    try {
      const rawFilename = url.searchParams.get('filename') || 'upload_' + Date.now() + '.bin'
      const requestId = url.searchParams.get('requestId') || undefined
      const deviceId = url.searchParams.get('deviceId') || undefined
      const deviceName = url.searchParams.get('deviceName') || undefined

      // Sanitize the filename
      const sanitizedFilename = path.basename(decodeURIComponent(rawFilename)).replace(/[\\/:\*\?"<>\|]/g, '_')
      const ext = path.extname(sanitizedFilename)
      const base = path.basename(sanitizedFilename, ext)
      const storageDir = this.getStorageDir()

      let uniqueName = sanitizedFilename
      let targetPath = path.join(storageDir, uniqueName)
      let counter = 1
      while (fs.existsSync(targetPath)) {
        uniqueName = `${base}_${Date.now()}_${counter}${ext}`
        targetPath = path.join(storageDir, uniqueName)
        counter++
      }

      const fileWriteStream = fs.createWriteStream(targetPath)
      await pipeline(req, fileWriteStream)

      const stat = fs.statSync(targetPath)
      const contentType = req.headers['content-type'] || 'application/octet-stream'
      const fileId = 'file_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8)

      const uploadedFile: LanUploadedFile = {
        id: fileId,
        name: uniqueName,
        size: stat.size,
        mime: contentType,
        path: targetPath,
        url: `/api/file/${fileId}`,
        uploadTime: Date.now(),
        deviceId,
        deviceName,
        requestId,
      }

      this.files.unshift(uploadedFile)
      if (this.files.length > MAX_HISTORY) {
        this.files.pop()
      }

      // If a pending intent request is associated, wake the Promise immediately
      if (requestId && this.pendingRequests.has(requestId)) {
        const pending = this.pendingRequests.get(requestId)!
        clearTimeout(pending.timer)
        this.pendingRequests.delete(requestId)
        pending.resolve({ ok: true, file: uploadedFile })
      }

      // Desktop notification
      this.notifyFile(uploadedFile)
      this.notifyStatus()

      // Send a confirmation message to the device
      if (deviceId && this.devices.has(deviceId)) {
        const client = this.devices.get(deviceId)!
        if (client.ws.readyState === WebSocket.OPEN) {
          const ackMsg: LanWsServerMessage = {
            type: 'file_ack',
            fileId,
            name: uniqueName,
            requestId,
          }
          client.ws.send(JSON.stringify(ackMsg))
        }
      }

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: true, file: uploadedFile }))
    } catch (err: unknown) {
      console.error('[LanServer] File upload failed:', err)
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: String(err) }))
    }
  }

  /** WebSocket connection management */
  private setupWebSocketServer(wss: WebSocketServer): void {
    wss.on('connection', (ws, req) => {
      const clientIp = req.socket.remoteAddress || ''
      let currentDeviceId = ''

      ws.on('message', (data) => {
        try {
          const msg = JSON.parse(data.toString()) as LanWsClientMessage
          if (msg.type === 'device_join') {
            currentDeviceId = msg.deviceId
            const devInfo: LanDeviceInfo = {
              id: msg.deviceId,
              name: msg.deviceName || t('Mobile device'),
              ip: clientIp.replace(/^.*:/, ''), // Strip the IPv6 prefix
              userAgent: msg.userAgent || '',
              joinedAt: Date.now(),
              lastSeenAt: Date.now(),
            }
            this.devices.set(msg.deviceId, { info: devInfo, ws })
            this.notifyDevices()

            const welcome: LanWsServerMessage = {
              type: 'device_welcome',
              serverName: t('Unyra'),
              deviceId: msg.deviceId,
            }
            ws.send(JSON.stringify(welcome))

            // Automatically replay retained intent requests to newly connected devices
            this.dispatchRetainedRequests(msg.deviceId)
          } else if (msg.type === 'pong') {
            if (currentDeviceId && this.devices.has(currentDeviceId)) {
              this.devices.get(currentDeviceId)!.info.lastSeenAt = Date.now()
            }
          } else if (msg.type === 'intent_rejected') {
            if (this.pendingRequests.has(msg.requestId)) {
              const pending = this.pendingRequests.get(msg.requestId)!
              clearTimeout(pending.timer)
              this.pendingRequests.delete(msg.requestId)
              pending.resolve({ ok: false, error: msg.reason || t('The mobile user canceled the upload') })
            }
          }
        } catch (err) {
          console.error('[LanServer] WS message parse error:', err)
        }
      })

      ws.on('close', () => {
        if (currentDeviceId && this.devices.has(currentDeviceId)) {
          this.devices.delete(currentDeviceId)
          this.notifyDevices()
        }
      })

      ws.on('error', () => {
        if (currentDeviceId && this.devices.has(currentDeviceId)) {
          this.devices.delete(currentDeviceId)
          this.notifyDevices()
        }
      })
    })
  }

  /** Port probing */
  private async findAvailablePort(startPort: number): Promise<number> {
    let port = startPort
    while (port < startPort + 100) {
      const available = await this.checkPortAvailable(port)
      if (available) return port
      port++
    }
    return startPort
  }

  private checkPortAvailable(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const tester = http.createServer()
      tester.once('error', () => resolve(false))
      tester.once('listening', () => {
        tester.close(() => resolve(true))
      })
      tester.listen(port, '0.0.0.0')
    })
  }
}

export const lanServer = new LanTransferServer()
