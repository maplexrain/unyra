/**
 * PaddleOCR-VL 本地模型的 preload 桥。
 *
 * 单独成文件，避免继续把 1.7 GB 模型的下载通道塞进已经接近体积红线的
 * electron/preload.ts；和 caps 其它方法一样只转 IPC，不在这里读写磁盘。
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
  /** 让用户选一个目录；取消时 canceled=true，dir=null */
  pickDir: (): Promise<CapsPaddlePickResult> => ipcRenderer.invoke('caps:paddle:pickDir'),

  /** 目录里已有哪些文件、还差多少字节、运行环境和本地服务状态 */
  status: (dir: string): Promise<CapsPaddleModelStatus> => ipcRenderer.invoke('caps:paddle:status', dir),

  /** 一键安装/续传：模型 + llama.cpp 运行时，装完自动启动本地服务 */
  download: (dir: string): Promise<CapsPaddleDownloadResult> => ipcRenderer.invoke('caps:paddle:download', dir),

  /** 已安装后单独启动/重启本地服务 */
  start: (dir: string): Promise<CapsPaddleServiceResult> => ipcRenderer.invoke('caps:paddle:start', dir),

  /** 停止应用拉起的本地服务 */
  stop: (): Promise<CapsPaddleServiceResult> => ipcRenderer.invoke('caps:paddle:stop'),

  cancel: (): Promise<boolean> => ipcRenderer.invoke('caps:paddle:cancel'),

  /** 订阅下载进度；返回取消订阅函数 */
  onProgress: (cb: (p: CapsPaddleProgress) => void): (() => void) => {
    const listener = (_e: unknown, payload: CapsPaddleProgress): void => cb(payload)
    ipcRenderer.on('caps:paddle:progress', listener)
    return () => ipcRenderer.removeListener('caps:paddle:progress', listener)
  },
}
