/**
 * Three bridges for plugin web capabilities in preload: selection change, annotation card buttons,
 * and text-selection menu items. Kept in its own file so electron/preload.ts does not keep growing
 * (size limit: 1000 lines).
 */
import type { IpcRenderer } from 'electron'
import type {
  PageBrowseSelectionPayload,
  PageMarkActionPayload,
  PageMarkHoverPayload,
  PageMarkLeavePayload,
  PageSelectionPayload,
  SelectionMenuExtra,
  WebSelectionPayload,
} from '../shared/webMarks'

export interface WebExtraBridge {
  /** All four are subscribe/send calls on `browser`: built-in selection actions plus the three plugin bridges */
  readonly browserHooks: {
    onWebSelection(cb: (p: WebSelectionPayload) => void): () => void
    onSelectionChange(cb: (p: PageSelectionPayload) => void): () => void
    onMarkAction(cb: (p: PageMarkActionPayload) => void): () => void
    onMarkHover(cb: (p: PageMarkHoverPayload) => void): () => void
    onMarkLeave(cb: (p: PageMarkLeavePayload) => void): () => void
    onBrowseSelection(cb: (p: PageBrowseSelectionPayload) => void): () => void
    onBrowseDismiss(cb: (p: { wcId: number }) => void): () => void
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
      onMarkHover(cb) {
        const listener = (_e: unknown, p: PageMarkHoverPayload): void => cb(p)
        ipc.on('web:mark-hover', listener)
        return () => ipc.removeListener('web:mark-hover', listener)
      },
      onMarkLeave(cb) {
        const listener = (_e: unknown, p: PageMarkLeavePayload): void => cb(p)
        ipc.on('web:mark-leave', listener)
        return () => ipc.removeListener('web:mark-leave', listener)
      },
      onBrowseSelection(cb) {
        const listener = (_e: unknown, p: PageBrowseSelectionPayload): void => cb(p)
        ipc.on('web:browse-selection', listener)
        return () => ipc.removeListener('web:browse-selection', listener)
      },
      onBrowseDismiss(cb) {
        const listener = (_e: unknown, p: { wcId: number }): void => cb(p)
        ipc.on('web:browse-dismiss', listener)
        return () => ipc.removeListener('web:browse-dismiss', listener)
      },
      setPluginSelectionItems(items) {
        ipc.send('web:plugin-selection-items', items)
      },
    },
  }
}
