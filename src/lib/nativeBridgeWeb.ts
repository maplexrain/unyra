/**
 * WebUI transport for the shared NativeBridge facade.
 *
 * Every network-backed method goes through one endpoint (`POST /api/rpc`) with the same
 * `{ method, params }` body used by Electron IPC. Realtime events arrive over `/ws` as
 * `{ type: 'rpc:event', event, payload: args[] }`.
 */
import { createNativeBridge } from '../../shared/nativeBridge/facade'
import type { NativeBridge } from '../../shared/nativeBridge/types'
import {
  normalizeRpcParams,
  type RpcRequest,
  type RpcResponse,
  type RpcTransport,
} from '../../shared/rpc'

const getApiBase = (): string => {
  if (typeof window === 'undefined') return 'http://localhost:3800'
  if (window.location.port === '5173') return 'http://localhost:3800'
  return ''
}

const rpcUrl = (): string => `${getApiBase()}/api/rpc`

let wsClient: WebSocket | null = null
const eventListeners = new Map<string, Set<(...args: unknown[]) => void>>()

function dispatchEvent(event: string, payload: unknown[]): void {
  const listeners = eventListeners.get(event)
  if (!listeners) return
  for (const cb of listeners) {
    try {
      cb(...payload)
    } catch {
      // One bad listener must not break the rest of the event fan-out
    }
  }
}

function ensureWebSocket(): void {
  if (typeof window === 'undefined' || wsClient) return
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const host = window.location.port === '5173' ? 'localhost:3800' : window.location.host
  try {
    wsClient = new WebSocket(`${protocol}//${host}/ws`)
    wsClient.onmessage = (event) => {
      try {
        const data = JSON.parse(String(event.data)) as {
          type?: string
          event?: string
          payload?: unknown[]
        }
        if (data.type === 'rpc:event' && typeof data.event === 'string') {
          dispatchEvent(data.event, Array.isArray(data.payload) ? data.payload : [])
        } else if (data.type === 'ws:changed') {
          // Legacy frame from older servers: workspace directories are retired; ignore.
        }
      } catch {
        // Ignore malformed frames
      }
    }
    wsClient.onclose = () => {
      wsClient = null
      setTimeout(ensureWebSocket, 3000)
    }
  } catch {
    wsClient = null
  }
}

async function httpInvoke<T>(method: string, params: unknown[]): Promise<T> {
  const body: RpcRequest = { method, params: normalizeRpcParams(params) }
  const res = await fetch(rpcUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`Server request failed: ${res.status} ${res.statusText}`)
  const json = (await res.json()) as RpcResponse<T>
  if (!json || json.ok !== true) {
    throw new Error(json && !json.ok ? json.error : 'Invalid RPC response format')
  }
  return json.result
}

function httpSend(method: string, params: unknown[]): void {
  const body: RpcRequest = { method, params: normalizeRpcParams(params) }
  void fetch(rpcUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    keepalive: true,
  }).catch(() => {})
}

export function createWebNativeBridge(): NativeBridge {
  ensureWebSocket()

  const transport: RpcTransport = {
    kind: 'http',
    invoke: <T>(method: string, ...params: unknown[]) => httpInvoke<T>(method, params),
    send: (method: string, ...params: unknown[]) => httpSend(method, params),
    subscribe: (event, cb) => {
      let listeners = eventListeners.get(event)
      if (!listeners) {
        listeners = new Set()
        eventListeners.set(event, listeners)
      }
      listeners.add(cb)
      ensureWebSocket()
      return () => {
        listeners?.delete(cb)
        if (listeners && listeners.size === 0) eventListeners.delete(event)
      }
    },
    flushSync: (items) => {
      httpSend('storage:flush', [items])
      return { ok: true, failed: [] }
    },
  }

  return createNativeBridge(transport)
}