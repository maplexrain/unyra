/**
 * This file owns the IPC contract for the **auto-update** channel group: policy, phase, failure
 * classification and state (see electron/update.ts).
 *
 * It was split out of shared/ipc.ts by channel group. Shapes are unchanged and everything is
 * re-exported verbatim through the shared/ipc.ts facade, so callers keep their import paths.
 */

/* ---------- Auto update ---------- */

/**
 * Update policy: which track this client follows.
 *
 * - stable: release builds only (vX.Y.Z), the slowest and safest track;
 * - beta: release and prerelease builds (vX.Y.Z-beta.N), newer features, possibly less stable.
 *
 * Stored in global settings (global.yaml under appdata; machine-scoped). What actually picks the
 * version is autoUpdater.allowPrerelease in the main process (see electron/update.ts); the renderer
 * only chooses and displays.
 *
 * Used by: electron/update.ts, electron/storage/settings.ts, preload's update.*, src/lib/update.ts
 * and src/components/settings/UpdatePanel.tsx.
 */
export type UpdateChannel = 'stable' | 'beta'

/** Result of the on-demand network speed test (speeds are bytes per second). */
export interface UpdateSpeedTestResult {
  /** Download throughput in bytes per second */
  downloadBps?: number
  /** Upload throughput in bytes per second */
  uploadBps?: number
  /** Failure reason when download could not be measured */
  downloadError?: string
  /** Failure reason when upload could not be measured */
  uploadError?: string
  /** Combined error when both directions failed */
  error?: string
}

/**
 * Which phase auto-update is in. Deciding, networking and downloading all happen in the main
 * process (see electron/update.ts); the renderer only draws the state it is handed and says
 * 'install' after the user clicks.
 *
 * Same reasoning as elsewhere: this is the renderer, where devtools can rewrite anything, so
 * 'is there a new version' and 'can it be installed' always come from the main process.
 *
 * Used by: electron/update.ts, preload's update.*, src/lib/update.ts and
 * src/components/settings/UpdatePanel.tsx.
 */
export type UpdatePhase =
  /** This build does not participate in auto-update (dev run, non-Windows) — the UI should show nothing */
  | 'disabled'
  /** Not checked yet, or already up to date */
  | 'idle'
  | 'checking'
  /** A new version was found but the download has not started (only when 'check automatically' is off) */
  | 'available'
  /** Downloading in the background: the top bar shows nothing, progress lives in Settings → Update */
  | 'downloading'
  /** Download finished, waiting for the user to click */
  | 'ready'
  | 'installing'
  /** Something failed. Only this update is affected; the current version keeps working */
  | 'error'

/** Failure classification; user-facing wording lives in updateFailText in lib/update.ts.
 *  Used by: electron/update.ts, preload's update.*, and src/lib/update.ts. */
export type UpdateFail =
  /** Cannot reach GitHub (DNS / timeout / connection dropped) */
  | 'network'
  /** The release repository has no release build yet */
  | 'no-release'
  /** A release exists but its update metadata (latest.yml) is missing */
  | 'not-found'
  /** The downloaded package hash does not match */
  | 'checksum'
  | 'download'
  | 'install'
  | 'http'
  | 'unknown'

/** One auto-update state snapshot: found, downloaded, installable.
 *  Used by: update:state in electron/update.ts, preload's update.*, src/lib/update.ts and
 *  src/components/settings/UpdatePanel.tsx. */
export interface UpdateState {
  phase: UpdatePhase
  /** Version currently running */
  current: string
  /** New version that was found */
  version?: string
  /** Release title */
  releaseName?: string
  /** Release notes (HTML from the GitHub Release body) — must be sanitized before rendering */
  notes?: string
  /** Installer filename (the UI shows which package is being downloaded) */
  fileName?: string
  /** Installer size in bytes */
  size?: number
  /** Bytes downloaded so far */
  transferred?: number
  /** Download speed in bytes per second */
  bytesPerSecond?: number
  /** Download progress 0-100 */
  percent?: number
  reason?: UpdateFail
  /** Raw failure message */
  detail?: string
  /** Release page URL */
  releaseUrl?: string
  /** When the last check finished */
  checkedAt?: number
}

