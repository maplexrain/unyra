import { registerMiscRpc as registerSharedMiscRpc, registerWebRpc } from '../../backend/rpc/common'
import { captureDesktopScreen } from './screenCapture'
import { getServerAllowedHosts, setServerAllowedHosts } from './proxyState'
import { registerServerRpc } from './registry'

export function registerMiscRpc(): void {
  registerWebRpc(registerServerRpc)
  registerSharedMiscRpc(registerServerRpc, {
    getProxyHosts: getServerAllowedHosts,
    setProxyHosts: setServerAllowedHosts,
  })
  // Server-side desktop capture implementation (works when the Node service runs on the desktop host).
  registerServerRpc('tools:capture-screen', () => captureDesktopScreen())
}