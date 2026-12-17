import { registerStorageRpc as registerSharedStorageRpc } from '../../backend/rpc/storage'
import { registerServerRpc } from './registry'

/** Server transport adapter for the shared storage/local/notice handlers. */
export function registerStorageRpc(): void {
  registerSharedStorageRpc(registerServerRpc, {
    revealStorage: () => ({ ok: true }),
    revealLocal: () => ({ ok: true }),
    pickLocal: () => ({ ok: false, canceled: true }),
    pickAttach: () => ({ ok: false, canceled: true }),
    setLocalWatchList: () => ({ ok: true }),
  })
}