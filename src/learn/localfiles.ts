import type { LocalFile } from './types'
import { fileNameOf } from './tabs'

/**
 * Local file list: external files dragged in and browsed through the normalize flow (the ones
 * not in the data directory).
 *
 * It used to accept only md / txt / html; anything else was rejected outright. The current rule
 * is accept everything: text kinds (a long suffix list, see LOCAL_TEXT_EXTS in
 * electron/storage/local) open in the editor; images / audio / video open in a media preview tab;
 * ones that cannot preview still keep their path in the list.
 */

/** List cap: this is 'recently opened', not a favorites folder; keeping the most-used batch is enough */
export const LOCAL_FILE_LIMIT = 30

/** Whether this file name can be dragged in: yes to all now (text / media each go to their own view, see viewOf in learn/tabs) */
export function isSupportedLocalFile(_name: string): boolean {
  return true
}

/**
 * Record one local file: if already in the list, move it to the front and refresh the time
 * (recently opened); otherwise add a new entry. The list is reverse-chronological by open time,
 * so the 'open old file' case should also bump the order.
 */
export function addLocalFile(list: LocalFile[], path: string, at: number): LocalFile[] {
  const rest = list.filter((f) => f.path !== path)
  const name = fileNameOf(path)
  return [{ path, name, openedAt: at }, ...rest].slice(0, LOCAL_FILE_LIMIT)
}

/** Remove one entry from the list (manual cleanup; the file on disk is untouched) */
export function removeLocalFile(list: LocalFile[], path: string): LocalFile[] {
  return list.filter((f) => f.path !== path)
}

/** Tab reference corresponding to one list entry */
export function localTabRef(f: LocalFile): { kind: 'local'; path: string } {
  return { kind: 'local', path: f.path }
}

/** List is reverse-chronological by open time (persisted in this order, so read-back needs no re-sort) */
export function sortLocalFiles(list: LocalFile[]): LocalFile[] {
  return [...list].sort((a, b) => b.openedAt - a.openedAt).slice(0, LOCAL_FILE_LIMIT)
}
