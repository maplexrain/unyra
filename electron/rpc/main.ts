import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { isRpcRequest, rpcErrorMessage, type RpcResponse } from '../../shared/rpc'

/**
 * Main-process RPC dispatcher.
 *
 * All request handlers register here instead of scattering ipcMain.handle channels. Preload talks to
 * one channel (`rpc:invoke`) and one fire-and-forget channel (`rpc:send`); the method name selects
 * the handler, and every handler keeps the legacy `(event, ...params)` signature so migration is
 * mechanical and the output envelope stays uniform.
 */

type InvokeHandler = (event: IpcMainInvokeEvent, ...params: any[]) => unknown
type SendHandler = (event: IpcMainEvent, ...params: any[]) => void

const invokeHandlers = new Map<string, InvokeHandler>()
const sendHandlers = new Map<string, SendHandler[]>()

export const rpcMain = {
  /** Register a request/response method. Duplicate registration is a programming error. */
  handle(method: string, handler: InvokeHandler): void {
    if (invokeHandlers.has(method)) {
      throw new Error(`Duplicate RPC handler: ${method}`)
    }
    invokeHandlers.set(method, handler)
  },

  /** Register a fire-and-forget command. Multiple listeners are allowed, like ipcMain.on. */
  on(method: string, handler: SendHandler): void {
    const list = sendHandlers.get(method) ?? []
    list.push(handler)
    sendHandlers.set(method, list)
  },

  has(method: string): boolean {
    return invokeHandlers.has(method)
  },

  /** Visible for tests/diagnostics without exposing handler internals to the renderer. */
  methods(): string[] {
    return [...invokeHandlers.keys()].sort()
  },
}

/** Install the single unified IPC ingress. Call once in main() before any window can invoke RPC. */
export function installRpcIpc(): void {
  ipcMain.handle('rpc:invoke', async (event, request: unknown): Promise<RpcResponse> => {
    if (!isRpcRequest(request)) {
      return { ok: false, error: 'Invalid RPC request format' }
    }
    const handler = invokeHandlers.get(request.method)
    if (!handler) {
      return { ok: false, error: `Unknown RPC method: ${request.method}` }
    }
    try {
      const result = await handler(event, ...request.params)
      return { ok: true, result }
    } catch (err) {
      return { ok: false, error: rpcErrorMessage(err) }
    }
  })

  ipcMain.on('rpc:send', (event, request: unknown) => {
    if (!isRpcRequest(request)) return
    const handlers = sendHandlers.get(request.method)
    if (!handlers?.length) return
    for (const handler of handlers) {
      try {
        handler(event, ...request.params)
      } catch (err) {
        console.error(`[rpc] send handler failed: ${request.method}`, err)
      }
    }
  })
}