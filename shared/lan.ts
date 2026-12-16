/**
 * Contract for the LAN interconnect and file transfer service.
 * Shared by the renderer, the main process and the mobile H5 client.
 */

export interface LanDeviceInfo {
  id: string
  name: string
  ip: string
  userAgent: string
  joinedAt: number
  lastSeenAt: number
}

export interface LanUploadedFile {
  id: string
  name: string
  size: number
  mime: string
  path: string
  url: string
  uploadTime: number
  deviceId?: string
  deviceName?: string
  requestId?: string
}

export interface LanServerStatus {
  running: boolean
  port: number
  ipList: string[]
  selectedIp: string
  qrUrl: string
  devices: LanDeviceInfo[]
  files: LanUploadedFile[]
}

export interface LanRequestFileOptions {
  /** Prompt text (e.g. 'take or pick a photo of the wrong answer') */
  prompt?: string
  /** Accepted MIME types or file extensions, e.g. 'image/*', '.pdf' */
  accept?: string
  /** Which device the request goes to (broadcast to all currently connected devices when omitted) */
  deviceId?: string
  /** Timeout in ms, default 180000 (3 minutes) */
  timeoutMs?: number
  /** Whether to park the request until a device connects when none is connected now; default false */
  waitForDevice?: boolean
}

export interface LanRequestFileResult {
  ok: boolean
  file?: LanUploadedFile
  error?: string
}

/** WebSocket signalling messages the mobile client sends to the server */
export type LanWsClientMessage =
  | { type: 'device_join'; deviceId: string; deviceName: string; userAgent?: string }
  | { type: 'pong' }
  | { type: 'intent_rejected'; requestId: string; reason?: string }

/** WebSocket signalling messages the server pushes to the mobile client */
export type LanWsServerMessage =
  | { type: 'device_welcome'; serverName: string; deviceId: string }
  | { type: 'ping' }
  | { type: 'request_file'; requestId: string; prompt?: string; accept?: string }
  | { type: 'file_ack'; requestId?: string; fileId: string; name: string }
