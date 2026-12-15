import { diskPathKey } from '../../../lib/storage'

/**
 * Self-write suppression guard table:
 * records the absolute path and valid timestamp of files the app itself actively writes
 * (Ctrl+S, :w, or autosave). When the main process file watcher reports a change, if the change
 * belongs to content just persisted by the app itself (within the 1500ms window), suppress and
 * consume the notification outright, eliminating the tab rebuild and flicker caused by mistaking
 * a self-save for an external third-party modification.
 */
const selfWritingMap = new Map<string, number>()

/** Mark the current path as actively written by the app itself; hold the 1500ms protection window. */
export function markSelfWritingPath(path: string, durationMs = 1500): void {
  const key = diskPathKey(path)
  selfWritingMap.set(key, Date.now() + durationMs)
}

/**
 * Check and consume a self-write guard:
 * on a hit within the validity window, return true (this was a self-write; the caller should skip
 * reload) and clear the record; otherwise return false.
 */
export function consumeSelfWritingPath(path: string): boolean {
  const key = diskPathKey(path)
  const expire = selfWritingMap.get(key)
  if (!expire) return false

  const now = Date.now()
  if (now <= expire) {
    selfWritingMap.delete(key)
    return true
  }
  selfWritingMap.delete(key)
  return false
}
