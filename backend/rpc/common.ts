import { getFocusedAppName } from '../../electron/app/focusedApp'
import { fetchBinary, fetchPage } from '../../electron/web'
import type { RpcRegister } from './types'

/** Register network-capture handlers shared by Electron main and the Web server. */
export function registerWebRpc(register: RpcRegister): void {
  register('web:fetch', (url: unknown) => fetchPage(url))
  register('web:fetchBinary', (url: unknown) => fetchBinary(url))
}

export interface MiscRpcHost {
  getProxyHosts(): string[]
  setProxyHosts(hosts: string[]): void
}

/** Register small cross-host handlers (focused app name + LLM proxy allowlist). */
export function registerMiscRpc(register: RpcRegister, host: MiscRpcHost): void {
  register('window:getFocusedApp', () => getFocusedAppName())
  register('llm-proxy:setHosts', (hosts: unknown) => {
    if (!Array.isArray(hosts)) return host.getProxyHosts()
    host.setProxyHosts(hosts as string[])
    return host.getProxyHosts()
  })
  register('llm-proxy:getHosts', () => host.getProxyHosts())
}