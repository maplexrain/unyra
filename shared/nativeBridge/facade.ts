import type { RpcTransport } from '../rpc'
import type { NativeBridge } from './types'
import { createBridgeOps } from './ops'
import { createCoreBridge } from './core'
import { createPlatformBridge } from './platform'
import { createWebBridge } from './web'

/**
 * Build the full native bridge on top of one transport.
 *
 * Electron preload and WebUI both call this with their own `RpcTransport`, so method names, payloads
 * and result handling live in one place; switching local IPC vs remote HTTP happens only in the
 * transport.
 */
export function createNativeBridge(transport: RpcTransport): NativeBridge {
  const ops = createBridgeOps(transport)
  return {
    isElectron: true,
    platform: transport.platform ?? 'darwin',
    ...createCoreBridge(ops),
    ...createPlatformBridge(ops),
    ...createWebBridge(ops),
  }
}