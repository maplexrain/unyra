/**
 * Three bridges for plugin web capabilities in preload: selection change, annotation card buttons,
 * and text-selection menu items. Kept in its own file so electron/preload.ts does not keep growing
 * (size limit: 1000 lines).
 */
import type { IpcRenderer } from 'electron'
import type {
  PageMarkActionPayload,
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
