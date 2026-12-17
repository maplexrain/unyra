import { onProcessExit, onProcessOutput } from '../../electron/base/process'
import { registerBaseRpc as registerSharedBaseRpc } from '../../backend/rpc/base'
import { broadcastRpcEvent } from '../ws'
import { registerServerRpc } from './registry'

/** Server transport adapter for the shared base.files / base.process / MCP / project fs handlers. */
export function registerBaseRpc(): void {
  registerSharedBaseRpc(registerServerRpc, {
    onFileChanged: (path, action, content) => {
      broadcastRpcEvent('base:files:changed', { path, action, content })
    },
  })

  onProcessOutput((process_id, text, stream) => {
    broadcastRpcEvent('base:process:data', { process_id, text, stream })
  })
  onProcessExit((process_id, exitCode, signal) => {
    broadcastRpcEvent('base:process:exit', { process_id, exitCode, signal })
  })
}