/**
 * Shared backend RPC contract: transport-agnostic handler registration.
 *
 * Electron main registers these handlers through `rpcMain`; the Node Web server registers the same
 * handlers through `registerServerRpc`. Business logic lives in the handler modules, while the host
 * only adapts transport, events and OS dialogs.
 */
export type RpcHandler = (...params: any[]) => unknown
export type RpcRegister = (method: string, handler: RpcHandler) => void