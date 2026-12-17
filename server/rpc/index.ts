import { registerStorageRpc } from './storage'
import { registerBaseRpc } from './base'
import { registerCapabilitiesRpc } from './capabilities'
import { registerMiscRpc } from './misc'

let registered = false

/** Register every shared server RPC method once (idempotent; safe to call from routes or entrypoint). */
export function registerAllServerRpc(): void {
  if (registered) return
  registered = true
  registerStorageRpc()
  registerBaseRpc()
  registerCapabilitiesRpc()
  registerMiscRpc()
}

export { dispatchServerRpc, hasServerRpc, serverRpcMethods } from './registry'