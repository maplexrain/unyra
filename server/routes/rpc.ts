import { Hono } from 'hono'
import { isRpcRequest, rpcErrorMessage, type RpcResponse } from '../../shared/rpc'
import { dispatchServerRpc, registerAllServerRpc } from '../rpc'

/**
 * Unified server RPC endpoint: `POST /api/rpc` with `{ method, params }`.
 *
 * Mirrors Electron's `rpc:invoke`: method names and payloads are identical, so the shared
 * NativeBridge facade needs only a different RpcTransport to run against a remote server.
 */
export const rpcRouter = new Hono()

rpcRouter.post('/', async (c) => {
  registerAllServerRpc()
  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    return c.json<RpcResponse>({ ok: false, error: 'RPC request body is not valid JSON' }, 400)
  }
  if (!isRpcRequest(body)) {
    return c.json<RpcResponse>({ ok: false, error: 'Invalid RPC request shape' }, 400)
  }
  try {
    const result = await dispatchServerRpc(body.method, body.params)
    return c.json<RpcResponse>({ ok: true, result })
  } catch (err) {
    return c.json<RpcResponse>({ ok: false, error: rpcErrorMessage(err) })
  }
})