import type { Server as HttpServer } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import { onWsChange } from '../electron/storage/ws'

let wss: WebSocketServer | null = null
const clients = new Set<WebSocket>()

/**
 * Mount the WebSocket server onto the existing HTTP server.
 * Handles realtime push: workspace directory changes, local file changes, terminal output, etc.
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

  // Listen for underlying workspace directory changes and actively broadcast to all connected web clients
  onWsChange(() => {
    broadcast({ type: 'ws:changed' })
  })
}

/** Broadcast a message to all connected clients */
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
