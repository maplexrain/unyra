/**
 * Persistence: global settings and local file read/write.
 *
 * The renderer runs with contextIsolation + sandbox and cannot touch fs directly; all file
 * operations go through the IPC channels here (see window.mojiNative.storage in preload.ts).
 *
 * Two layers:
 * - **Global settings**: the user data root and close behavior, stored under appdata
 *   (app.getPath('userData'), i.e. global.yaml). They are tied to this machine and belong to no
 *   user, so they do not live in the data directory.
 * - **User data**: everything under `{root}/users/{uid}/`; the renderer organizes the concrete
 *   structure (user.yaml / setting.yaml / docs/…), and the main process only guards path bounds.
 *
 * Boundary guard: what the renderer passes in is always a relative path, validated segment by
 * segment and resolved inside root; any absolute path, drive letter, or `..` is rejected. The
 * renderer is this app's own code, but the data directory also holds the user's own files, so this
 * extra check is worth it.
 *
 * The implementation is split by responsibility under electron/storage/; this file only re-exports —
 * symbols imported from the original paths are unchanged:
 *   settings.ts global settings and the lowest-level helpers of the dependency graph / files.ts text
 *   and paths / binary.ts binary
 *   flush.ts synchronous flush before close / local.ts external files and watchers / attach.ts
 *   attachments / ipc.ts channel registration
 */

export type { CloseBehavior, GlobalSettings, RootRisk } from './storage/settings'
export type { FlushItem } from './storage/flush'
export type { AttachRead } from './storage/attach'
export {
  CLOSE_BEHAVIORS,
  autoUpdate,
  closeBehavior,
  currentRoot,
  dataRootRiskOf,
  defaultRoot,
  isCloseBehavior,
  noticeSettings,
  setAutoUpdate,
  setCloseBehavior,
  setNoticeSettings,
  setUiLocale,
  setUpdateChannel,
  startupBackground,
  uiLocale,
  updateChannel,
} from './storage/settings'
export { markLocalOwnWrite, setLocalWatchList } from './storage/local'
export { registerStorageIpc } from './storage/ipc'
