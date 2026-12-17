import { registerCapabilitiesRpc as registerSharedCapabilitiesRpc } from '../../backend/rpc/capabilities'
import { registerServerRpc } from './registry'

/** Server transport adapter for the shared capability handlers. */
export function registerCapabilitiesRpc(): void {
  registerSharedCapabilitiesRpc(registerServerRpc)
}