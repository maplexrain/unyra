import type { Server as HttpServer } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import { onWsChange } from '../electron/storage/ws'

let wss: WebSocketServer | null = null
const clients = new Set<WebSocket>()

/**
 * Mount the WebSocket server onto the existing HTTP server.
 * Realtime messages use the same envelope as RPC events:
 *   { type: 'rpc:event', event: string, payload: unknown[] }
 */
export function initWebSocketServer(server: HttpServer): void {
  wss = new WebSocketServer({ server, path: '/ws' })

  wss.on('connection', (ws) => {
    clients.add(ws)

    ws.on('close', () => {
      clients.delete(ws)
    })

    ws.on('message', (msg) => {
      try {
        const data = JSON.parse(msg.toString())
        if (data.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong' }))
        }
      } catch {
        // Ignore non-JSON frames
      }
    })
  })

  // Listen for underlying workspace directory changes and push a unified RPC event to all clients
  onWsChange(() => {
    broadcastRpcEvent('ws:changed')
  })
}

/** Broadcast one unified RPC event; payload is always an args array. */
export function broadcastRpcEvent(event: string, ...payload: unknown[]): void {
  broadcast({ type: 'rpc:event', event, payload })
}

/** Broadcast a raw message to all connected clients (kept for low-level/control frames). */
export function broadcast(payload: Record<string, unknown>): void {
  const json = JSON.stringify(payload)
  for (const client of clients) {
    if (client.readyState === 1 /* OPEN */) {
      try {
        client.send(json)
      } catch {
        // Client disconnects are cleaned up by the close hook
      }
    }
  }
}