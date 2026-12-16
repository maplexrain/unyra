/**
 * Watcher for **external changes** to workspace directories (for the file explorer: project /
 * subdirectory rows are re-listed automatically when added, deleted, or renamed outside the app).
 *
 * The renderer pushes the list of "workspace directories expanded right now" (absolute paths; see
 * ws:watch); here a non-recursive fs.watch is attached per directory — a watcher on one directory
 * reports only its **direct children**, matching the display semantics where each row lists only its
 * own level. Events are debounced once, then `ws:changed` is broadcast (no arguments); on receipt the
 * renderer rings wsChanges once, and each level re-lists itself.
 *
 * Two deliberate differences from the local.ts set (open external files):
 * - No file-name filtering, and no "self-written window" tracking: re-listing is **idempotent** (only
 *   the directory list is refreshed, editors are not re-attached); an echo from the app's own writes
 *   costs at most one extra listing — not worth maintaining a self-write table for it.
 * - Events carry no concrete path: consistent with wsChanges' broadcast semantics ("workspace
 *   changed"); each level reconciles itself.
 *
 * Why watch "expanded directories" rather than a recursive watch over all of docs: recursive
 * fs.watch is unsupported on Linux and produces heavy event volume; watching only the currently
 * expanded levels matches the semantics and the overhead. Watchers are always persistent: false, so
 * they do not block process exit; on directory deletion / rename the watcher self-destructs on
 * error, and rebuilds when the renderer pushes the next list.
 */
import fs from 'node:fs'
import path from 'node:path'

/** Watched directories (absolute paths) → watcher; one per directory, torn down on exit */
const watchers = new Map<string, fs.FSWatcher>()

/** External event listeners (for Web server WebSocket broadcasts) */
const changeListeners = new Set<() => void>()

/** Subscribe to workspace file-change events (for Web server WebSocket broadcasts) */
export function onWsChange(fn: () => void): () => void {
  changeListeners.add(fn)
  return () => changeListeners.delete(fn)
}

/** Debounce window: one external operation often fires several events (deleting a directory tree on Windows comes in a burst) */
const DEBOUNCE_MS = 180
let pending: ReturnType<typeof setTimeout> | null = null

/** Broadcast "workspace changed": every window and Web client receives it */
function broadcastWsChanged(): void {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron')
    if (electron?.BrowserWindow?.getAllWindows) {
      for (const win of electron.BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('ws:changed')
      }
    }
  } catch {
    // not in electron
  }
  for (const listener of changeListeners) {
    try {
      listener()
    } catch {
      // Ignore a single listener error
    }
  }
}

function onDirEvent(): void {
  if (pending) clearTimeout(pending)
  pending = setTimeout(() => {
    pending = null
    broadcastWsChanged()
  }, DEBOUNCE_MS)
}

function watchDir(dir: string): void {
  if (watchers.has(dir)) return
  let watcher: fs.FSWatcher
  try {
    watcher = fs.watch(dir, { persistent: false }, () => onDirEvent())
  } catch {
    // Directory unreadable (not created yet / just deleted): skip watching; wait for the next list sync or the parent watcher to surface it
    return
  }
  // On watcher error (directory deleted, permissions changed), tear it all down; the next list sync rebuilds it
  watcher.on('error', () => {
    watcher.close()
    watchers.delete(dir)
  })
  watchers.set(dir, watcher)
}

function unwatchDir(dir: string): void {
  const watcher = watchers.get(dir)
  if (!watcher) return
  watcher.close()
  watchers.delete(dir)
}

/**
 * The list of "workspace directories to watch right now" pushed by the renderer: diff against what
 * is watched, attach new ones and tear down dropped ones. An empty list means tear down all (the
 * renderer pushes this when the sidebar collapses / user switches — it clears before re-attaching).
 */
export function setWsWatchList(raw: unknown): { ok: boolean } {
  const list = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []
  const next = new Set<string>()
  for (const item of list) {
    const p = path.normalize(item.trim())
    if (path.isAbsolute(p)) next.add(p)
  }
  for (const dir of next) if (!watchers.has(dir)) watchDir(dir)
  for (const dir of [...watchers.keys()]) if (!next.has(dir)) unwatchDir(dir)
  return { ok: true }
}
