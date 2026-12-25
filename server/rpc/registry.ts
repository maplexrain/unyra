import { rpcErrorMessage } from '../../shared/rpc'

/** A server-side RPC method. Params are positional, matching the Electron handler signatures. */
export type ServerRpcHandler = (...params: any[]) => unknown | Promise<unknown>

const handlers = new Map<string, ServerRpcHandler>()

/** Register a server RPC method. Duplicate registration is a programming error. */
export function registerServerRpc(method: string, handler: ServerRpcHandler): void {
  if (handlers.has(method)) {
    throw new Error(`Duplicate server RPC handler: ${method}`)
  }
  handlers.set(method, handler)
}

export function hasServerRpc(method: string): boolean {
  return handlers.has(method)
}

export function serverRpcMethods(): string[] {
  return [...handlers.keys()].sort()
}

/** Dispatch one request; throws when the method is missing so the HTTP layer can return ok:false. */
export async function dispatchServerRpc<T = unknown>(method: string, params: unknown[]): Promise<T> {
  const handler = handlers.get(method)
  if (!handler) throw new Error(`Unknown RPC method: ${method}`)
  try {
    return (await handler(...params)) as T
  } catch (err) {
    throw new Error(rpcErrorMessage(err))
  }
}