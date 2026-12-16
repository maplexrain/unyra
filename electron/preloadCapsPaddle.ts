/**
 * Preload bridge for the PaddleOCR-VL local model.
 *
 * Kept in its own file so the 1.7 GB model download channel does not keep going into
 * electron/preload.ts, which is already near its size limit. Like other caps methods it only proxies
 * IPC; it does not read or write disk here.
 */

import { ipcRenderer } from 'electron'
import type {
  CapsPaddleDownloadResult,
  CapsPaddleModelStatus,
  CapsPaddlePickResult,
  CapsPaddleProgress,
  CapsPaddleServiceResult,
} from '../shared/ipc/capabilities'

export const paddleCapsApi = {
  /** Let the user pick a directory; on cancel canceled=true, dir=null */
  pickDir: (): Promise<CapsPaddlePickResult> => ipcRenderer.invoke('caps:paddle:pickDir'),

  /** Which files already exist in the directory, how many bytes remain, and the runtime + local service status */
  status: (dir: string): Promise<CapsPaddleModelStatus> => ipcRenderer.invoke('caps:paddle:status', dir),

  /** One-click install/resume: model + llama.cpp runtime; the local service starts automatically once installed */
  download: (dir: string): Promise<CapsPaddleDownloadResult> => ipcRenderer.invoke('caps:paddle:download', dir),

  /** Start/restart the local service separately after installation */
  start: (dir: string): Promise<CapsPaddleServiceResult> => ipcRenderer.invoke('caps:paddle:start', dir),

  /** Stop the local service launched by the app */
  stop: (): Promise<CapsPaddleServiceResult> => ipcRenderer.invoke('caps:paddle:stop'),

  cancel: (): Promise<boolean> => ipcRenderer.invoke('caps:paddle:cancel'),

  /** Subscribe to download progress; returns an unsubscribe function */
  onProgress: (cb: (p: CapsPaddleProgress) => void): (() => void) => {
    const listener = (_e: unknown, payload: CapsPaddleProgress): void => cb(payload)
    ipcRenderer.on('caps:paddle:progress', listener)
    return () => ipcRenderer.removeListener('caps:paddle:progress', listener)
  },
}
