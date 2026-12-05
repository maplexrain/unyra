/**
 * preload 里「插件网页能力」的三条桥：选区变化、标注卡片按钮、划词菜单项。
 * 单独一个文件是为了让 electron/preload.ts 不继续长（体积门禁 1000 行）。
 */
import type { IpcRenderer } from 'electron'
import type {
  PageMarkActionPayload,
  PageSelectionPayload,
  SelectionMenuExtra,
  WebSelectionPayload,
} from '../shared/webMarks'

export interface WebExtraBridge {
  /** 四条都是 `browser` 上的订阅/发送：内置划词动作 + 插件三件 */
  readonly browserHooks: {
    onWebSelection(cb: (p: WebSelectionPayload) => void): () => void
    onSelectionChange(cb: (p: PageSelectionPayload) => void): () => void
    onMarkAction(cb: (p: PageMarkActionPayload) => void): () => void
    setPluginSelectionItems(items: SelectionMenuExtra[]): void
  }
}

export function createWebExtraBridge(ipc: IpcRenderer): WebExtraBridge {
  return {
    browserHooks: {
      onWebSelection(cb) {
        const listener = (_e: unknown, p: WebSelectionPayload): void => cb(p)
        ipc.on('web:selection', listener)
        return () => ipc.removeListener('web:selection', listener)
      },
      onSelectionChange(cb) {
        const listener = (_e: unknown, p: PageSelectionPayload): void => cb(p)
        ipc.on('web:selection-change', listener)
        return () => ipc.removeListener('web:selection-change', listener)
      },
      onMarkAction(cb) {
        const listener = (_e: unknown, p: PageMarkActionPayload): void => cb(p)
        ipc.on('web:mark-action', listener)
        return () => ipc.removeListener('web:mark-action', listener)
      },
      setPluginSelectionItems(items) {
        ipc.send('web:plugin-selection-items', items)
      },
    },
  }
}
