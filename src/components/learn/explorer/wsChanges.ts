/**
 * This file owns the notification bell for 'a real file in the workspace changed' plus the
 * registry of 'which directories to watch'.
 *
 * Two sources, one bell:
 * - **In-app** actions (create / rename / drag run on the host side; notifyWsChanged is
 *   called after real persistence) — mounted directories re-list themselves on hearing it,
 *   so caches do not go stale;
 * - **Out-of-app** changes (add / delete / rename in the system file manager): each WsDir /
 *   WorkspaceFlat registers its own layer in watchedDirs (registered on expand / mount,
 *   unregistered on collapse / unmount). This list is pushed to the main process to attach
 *   fs.watch per directory (see electron/storage/ws); on any change in a directory the main
 *   process pushes back via ws:changed, and subscribers (ExplorerSidebar) ring the same bell.
 *
 * Why both registry and push live here: the registrants are dozens of row components
 * scattered in the tree; they should not each talk to IPC. Module-level singleton: the
 * sidebar has one copy, and registrations attach / detach with mount.
 * A separate file is required because component files should not export functions in passing
 * (react/only-export-components; see the note at the top of explorer/types.ts).
 */
import { native } from '../../../lib/native'
import { userAbsPath } from '../../../lib/storage'

const listeners = new Set<() => void>()

/** Called when a file / directory in the workspace is created or renamed (after real persistence), or when an external change pushes back */
export function notifyWsChanged(): void {
  for (const listener of [...listeners]) listener()
}

/** Subscribe to that bell; returns the unsubscribe function (detach on WsDir unmount) */
export function subscribeWsChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/* ---------- Registry of 'which workspace directories to watch' (source list for the main-process watcher) ---------- */

/** Workspace directories to watch (relative to the current user, e.g. docs/calculus/workspace/project-A) */
const watchedDirs = new Set<string>()
let pushTimer: number | undefined
/** Retry budget when the storage location is not ready yet (see pushWatchList): give up at the limit, no busy loop */
let retryBudget = 20

/**
 * Register a workspace directory to watch; returns the unregister function (put it in the
 * effect cleanup). With frequent open/close and mount/unmount, accumulate a beat before
 * pushing (see schedulePush); diffing and dedup are done in the main process.
 */
export function registerWsWatch(rel: string): () => void {
  watchedDirs.add(rel)
  schedulePush()
  return () => {
    watchedDirs.delete(rel)
    schedulePush()
  }
}

function schedulePush(delay = 60): void {
  window.clearTimeout(pushTimer)
  pushTimer = window.setTimeout(() => {
    pushTimer = undefined
    pushWatchList()
  }, delay)
}

/** Push the registry (converted to absolute paths) to the main process; retry later if the storage location is not ready yet */
function pushWatchList(): void {
  const list: string[] = []
  let unresolved = false
  for (const rel of watchedDirs) {
    const abs = userAbsPath(rel)
    if (abs) list.push(abs)
    else unresolved = true
  }
  try {
    void native().ws.watch(list)
  } catch {
    // Pure-web dev mode has no main process: this feature is absent altogether, without affecting the rest
    return
  }
  if (!unresolved) {
    retryBudget = 20
    return
  }
  // Storage location not ready yet (first beats of startup / user not logged in): retry a round after two seconds — 'which directories to watch'
  // The list itself has not changed, but once ready (re-mount / another push) it runs again; give up at the limit, no busy loop.
  if (retryBudget > 0) {
    retryBudget -= 1
    schedulePush(2000)
  }
}
