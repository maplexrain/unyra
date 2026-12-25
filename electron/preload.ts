/**
 * Electron preload: a thin unified RPC transport over one IPC channel.
 *
 * The full NativeBridge facade lives in shared/nativeBridge and is instantiated for both Electron
 * and WebUI. This file only supplies the local transport primitives (invoke/send/subscribe,
 * pathForFile, sync flush) and exposes the built bridge as window.unyraNative / window.mojiNative.
 */
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { createNativeBridge } from '../shared/nativeBridge/facade'
import type { NativeBridge } from '../shared/nativeBridge/types'
import type { RpcRequest, RpcResponse, RpcTransport } from '../shared/rpc'

const invoke = async <T>(method: string, ...params: unknown[]): Promise<T> => {
  const request: RpcRequest = { method, params }
  const response = (await ipcRenderer.invoke('rpc:invoke', request)) as RpcResponse<T>
  if (!response || response.ok !== true) {
    throw new Error(response && !response.ok ? response.error : `RPC failed: ${method}`)
  }
  return response.result
}

const transport: RpcTransport = {
  kind: 'ipc',
  platform: process.platform as 'win32' | 'darwin' | 'linux',
  invoke,
  send: (method, ...params) => {
    ipcRenderer.send('rpc:send', { method, params } satisfies RpcRequest)
  },
  subscribe: (event, cb) => {
    const listener = (_e: unknown, ...args: unknown[]) => cb(...args)
    ipcRenderer.on(event, listener)
    return () => ipcRenderer.removeListener(event, listener)
  },
  pathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  flushSync: (items) => ipcRenderer.sendSync('storage:flush', items) as { ok: boolean; failed: string[] },
}

const api: NativeBridge = createNativeBridge(transport)

contextBridge.exposeInMainWorld('unyraNative', api)
contextBridge.exposeInMainWorld('mojiNative', api)