/**
 * Renderer entry for the native bridge (window.unyraNative / legacy window.mojiNative).
 *
 * The full method facade now lives in shared/nativeBridge and is built on top of a transport:
 * Electron preload builds it over the unified IPC RPC transport; plain browsers build it over
 * the unified HTTP RPC transport (/api/rpc). Existing call sites keep the same native() API.
 */
import { t } from '../i18n'
import { createWebNativeBridge } from './nativeBridgeWeb'
import type { NativeBridge } from '../../shared/nativeBridge/types'

export * from '../../shared/nativeBridge/types'

declare global {
  interface Window {
    unyraNative?: NativeBridge
    mojiNative?: NativeBridge
  }
}

let webBridgeInstance: NativeBridge | null = null

export const native = (): NativeBridge => {
  if (typeof window !== 'undefined') {
    const bridge = window.unyraNative ?? window.mojiNative
    if (bridge) return bridge
    webBridgeInstance ??= createWebNativeBridge()
    return webBridgeInstance
  }
  throw new Error(t('No native or web bridge runtime detected: start the desktop client or local web service.'))
}

/** Whether running inside the Electron native client container */
export const isElectron = (): boolean =>
  typeof window !== 'undefined' && !!(window.unyraNative || window.mojiNative)

/** Whether running in plain browser (WebUI) mode */
export const isWeb = (): boolean =>
  typeof window !== 'undefined' && !window.unyraNative && !window.mojiNative

/** Judge whether the current runtime is macOS (platform inside the Electron shell, userAgent in the browser) */
export const isMac = (): boolean => {
  if (isElectron()) {
    return (window.unyraNative ?? window.mojiNative)?.platform === 'darwin'
  }
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent)
}