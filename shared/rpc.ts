/**
 * Unified renderer ↔ host RPC contract.
 *
 * The renderer speaks one request shape: `{ method, params }`. Electron transports it through a
 * single IPC channel (`rpc:invoke` / `rpc:send`), while WebUI transports the same body to
 * `POST /api/rpc`. Both backends dispatch on the same method name, so switching local vs remote is
 * a transport concern, not a caller concern.
 */

/** A single invoke/send request. `params` are positional arguments, matching the legacy IPC calls. */
export interface RpcRequest {
  method: string
  params: unknown[]
}

/** Uniform envelope returned by every RPC transport (HTTP status stays 200 for method-level errors). */
export type RpcResponse<T = unknown> =
  | { ok: true; result: T }
  | { ok: false; error: string }

/** Transport-neutral bridge used by the shared NativeBridge facade. */
export interface RpcTransport {
  readonly kind: 'ipc' | 'http'
  readonly platform?: 'win32' | 'darwin' | 'linux'
  invoke<T>(method: string, ...params: unknown[]): Promise<T>
  send(method: string, ...params: unknown[]): void
  subscribe(event: string, cb: (...args: unknown[]) => void): () => void
  pathForFile?(file: File): string
  flushSync?(items: unknown[]): { ok: boolean; failed: string[] }
}

export function isRpcRequest(value: unknown): value is RpcRequest {
  if (!value || typeof value !== 'object') return false
  const rec = value as { method?: unknown; params?: unknown }
  return typeof rec.method === 'string' && rec.method.length > 0 && Array.isArray(rec.params)
}

export function rpcErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** JSON-safe encoding for positional params: trailing undefined values are dropped, not turned into null. */
export function normalizeRpcParams(params: unknown[]): unknown[] {
  const out = [...params]
  while (out.length > 0 && out[out.length - 1] === undefined) out.pop()
  return out
}