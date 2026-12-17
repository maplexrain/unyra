import type { RpcRegister } from '../../backend/rpc/types'
import { rpcMain } from './main'

/** Adapt the shared backend handler table to Electron's single RPC ingress. */
export const registerElectronRpc: RpcRegister = (method, handler) => {
  rpcMain.handle(method, (_event, ...params) => handler(...params))
}