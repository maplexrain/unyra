/**
 * This file owns the IPC contract for the **window shell / persistence** channel group: close
 * behavior, data root, directory entries, synchronous flush items, and the shared success /
 * failure / re-root results.
 *
 * It was split out of shared/ipc.ts by channel group. Shapes are unchanged and everything is
 * re-exported verbatim through the shared/ipc.ts facade, so callers keep their import paths.
 */

/* ---------- Window shell / persistence ---------- */

/**
 * Close behavior: what the close button does. The default is 'ask' — do not decide for the user;
 * let them choose once (with a 'do not ask again' checkbox to remember it).
 *
 * - ask: show a dialog (drawn by the renderer, see src/components/CloseDialog.tsx)
 * - close: close and quit
 * - tray: minimize to the tray and keep running
 *
 * Used by: preload's shell.getCloseBehavior / setCloseBehavior (electron/storage/ipc.ts),
 * src/lib/closeBehavior.ts and src/components/CloseDialog.tsx.
 */
export type CloseBehavior = 'ask' | 'close' | 'tray'

/** Answer to the close prompt: cancel keeps the window open.
 *  Used by: preload's shell.decideClose (channel window:closeDecision, electron/app/ipc.ts),
 *  and src/components/CloseDialog.tsx which collects the choice. */
export type CloseAction = 'close' | 'tray' | 'cancel'

/** Data root: which one is in use, which is the default, and whether they are the same.
 *  Used by: preload's storage.info (channel storage:info, electron/storage/ipc.ts),
 *  src/lib/storage.ts and src/components/settings/StoragePanel.tsx. */
export interface StorageInfo {
  /** The user data root currently in effect */
  root: string
  /** Default root (the app data directory under appdata) */
  defaultRoot: string
  /** Whether the current root is the default one */
  isDefault: boolean
  /** Working directory of the current process (process.cwd) */
  cwd?: string
  /** OS user home directory (os.homedir) */
  homedir?: string
  /**
   * Containment risk between the data root and the **install directory**. Updates run a silent NSIS
   * install that first uninstalls the old version; the uninstaller wipes the whole install directory,
   * so if the data root is contained in it (or contains it) the data goes with the update — users hit
   * this for real. When non-empty, settings must warn and the updater must refuse.
     */
  rootRisk?: RootRisk
}

/** Risk kind between data root and install directory (decided by dataRootRiskOf in electron/storage/settings) */
export type RootRisk =
  /** Data root inside the install directory: the update will delete it */
  | 'inside-install-dir'
  /** Data root contains the install directory: that subtree is definitely lost (data may survive, still unacceptable) */
  | 'contains-install-dir'

/** One entry in the data directory (file or directory).
 *  Used by: preload's storage.list (see StorageListResult on the preload side),
 *  and listDir in src/lib/storage.ts. */
export interface StorageEntry {
  name: string
  dir: boolean
}

/** A batch of items flushed synchronously: the storage:flush sendSync runs before page unload, when async writes can no longer be queued.
 *  Used by: preload's storage.flush, flushSync in electron/storage/flush.ts,
 *  flushCommitsSync in src/lib/storage.ts and src/learn/store/assets.ts. */
export interface FlushItem {
  rel: string
  /** 'yaml' | 'json' decides serialization; ignored when remove or move is set */
  kind?: 'yaml' | 'json'
  data?: unknown
  /** true deletes the path */
  remove?: boolean
  /** Move destination; used together with move */
  to?: string
  /**
   * true moves the whole rel to `to` (see movePath). Mutually exclusive with remove.
   * The caller guarantees the order: **moves must come before removes**, otherwise the delete
   * half of a rename wipes the assets that were not moved yet.
     */
  move?: boolean
}

/* ---------- Shared persistence results ---------- */

/** Shared failure shape for persistence.
 *  Used by: half the return values of preload's storage.* / local.* / plugins.* / runner.*,
 *  and electron/storage/**. */
export type StorageFail = { ok: false; error: string }

/** Shared success shape (callers do not care what was written).
 *  Used by: half the return values of preload's storage.* / local.* / plugins.* / runner.*,
 *  and electron/storage/**. */
export type StorageOk = { ok: true }

/** Result of switching the data root.
 *  Used by: preload's storage.setRoot (channel storage:setRoot, electron/storage/ipc.ts),
 *  src/lib/storage.ts and src/components/settings/StoragePanel.tsx. */
export type StorageRootResult = { ok: boolean; root: string; error?: string }

