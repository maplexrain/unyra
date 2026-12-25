/**
 * Auto-update (main-process side).
 *
 * Distribution chain: source repo → build → pushed to the **public** release repo (see RELEASE_REPO in
 * update-core) → clients fetch version info and installers from GitHub Releases. Installers are public:
 * anyone can download and upgrade — updating is the app's own business, unrelated to any account or
 * key.
 *
 * When the update source is queried:
 * - once a few seconds after launch (yielding to first paint and data load);
 * - then **every 5 minutes** (POLL_INTERVAL_MS): this app stays open long-term (close can minimize to
 *   tray); checking once at launch means people leaving it running all day never get a new version;
 * - anytime the user clicks "check for latest version" in settings.
 * All three go through shouldCheck() — once "automatic update check" is off, the two automatic ones
 * do not even send a request.
 *
 * The update channel (stable / beta; see UPDATE_CHANNELS in update-core) decides **which tier to
 * accept**:
 * - stable: silently download formal releases only (vX.Y.Z). Switch is allowPrerelease=false — this
 *   version's GitHub provider goes through `/releases/latest`, and betas are marked prerelease at
 *   publish and do not occupy Latest (see scripts/release.mjs), so stable users get only stable;
 * - beta: silently download all updates (including vX.Y.Z-beta.N). Switch is allowPrerelease=true —
 *   the provider takes the first entry of releases.atom directly, the newest published version.
 * The stable channel has another independent backstop: on update-available it also passes
 * channelAllowsVersion, so even if the publish side mislabels a prerelease as Latest, stable users do
 * not get the beta (this single block only; criteria and tests live in update-core).
 * The channel can be switched anytime (setUpdateChannel): re-evaluate under the new channel at once; if a
 * download is running when switching, let it finish, then re-check under the new channel afterward
 * (staleDownload).
 *
 * State machine:
 *
 *   disabled     this build does not participate in auto-update (dev run, non-Windows)
 *   idle         not checked yet, or up to date
 *   checking     querying the update source
 *   available    a new version found, download not started yet (stops here only when auto-update is off)
 *   downloading  downloading in the background
 *   ready        download complete and verified; entry appears in the top bar, waiting for the user
 *   installing   user clicked "update now"; launching the installer
 *   error        something went wrong. Recorded only; current version keeps working; next polling retries automatically
 *
 * Three hard requirements, all reflected in the code below:
 * 1. **Do not block startup**: checks are scheduled after the window appears (startUpdateChecks), and
 *    async throughout;
 * 2. **Do not disturb the user**: state is only pushed to the renderer; what to show is the renderer's
 *    decision — it shows nothing until download completes;
 * 3. **Failures never hurt the current version**: all listeners change state only; no throw, no exit, no
 *    deletion. The new version installs into the install directory; if install fails, the old version is
 *    untouched.
 *
 * Cache: not managed here. electron-updater's pending directory is single-slot by design — it holds
 * one update-info.json, and clears and re-downloads wholesale on hash mismatch (see
 * DownloadedUpdateHelper). Adding another "which version to keep" layer would only create another place
 * that can go out of sync.
 */

import { rpcMain } from './rpc/main'
import { app, BrowserWindow, shell } from 'electron'
import { t } from './i18n'
import { autoUpdater } from 'electron-updater'
import fs from 'node:fs'
import path from 'node:path'
import {
  autoUpdate as autoUpdateSetting,
  currentRoot,
  dataRootRiskOf,
  setAutoUpdate as persistAutoUpdate,
  setUpdateChannel as persistChannel,
  updateChannel as channelSetting,
} from './storage'
import {
  FIRST_CHECK_DELAY_MS,
  POLL_INTERVAL_MS,
  channelAllowsVersion,
  failDetailOf,
  failReasonOf,
  notesText,
  releasePageUrl,
  shouldCheck,
  type CheckReason,
  type UpdateFail,
  type UpdatePhase,
} from './update-core'
import { rememberInstallLocation } from './update-install'
import { runUpdateSpeedTest } from './update-speedtest'

import type { UpdateChannel } from '../shared/ipc'

export type { UpdatePhase }

/**
 * Update state (this copy on the main process; the same shape also lives in shared/ipc.ts, which preload
 * and the renderer use — keep both in sync when changing).
 */
export interface UpdateState {
  phase: UpdatePhase
  /** Currently running version */
  current: string
  /** Discovered new version */
  version?: string
  /** Release title (GitHub Release heading) */
  releaseName?: string
  /** Release notes (HTML, from the Release body). **The renderer sanitizes**; the main process does not parse HTML */
  notes?: string
  /** Installer filename: the UI must make clear "which package was downloaded" */
  fileName?: string
  /** Installer size (bytes) */
  size?: number
  /** Bytes downloaded */
  transferred?: number
  /** Download speed (bytes/second) */
  bytesPerSecond?: number
  /** Download progress 0-100; meaningful only while downloading */
  percent?: number
  /** Failure category */
  reason?: UpdateFail
  /** Raw failure message: for logs and the settings page details */
  detail?: string
  /** Release-page URL for this update: open it to see the full notes */
  releaseUrl?: string
  /** Time the most recent check **finished** */
  checkedAt?: number
}

/**
 * Update URL for testing / source switching (generic provider).
 *
 * When set, GitHub is bypassed entirely: put latest.yml and installers in a local HTTP directory to run
 * the whole "check → download → verify → ready to install" chain on a dev machine (see
 * docs/packaging-and-release.md, "how to verify the update chain"). **Packaged builds can use it too**,
 * so a stable user who mistakenly sets this variable switches update sources — this is a debug switch,
 * not a user feature.
 */
const feedOverride = (): string => (process.env.MOJI_UPDATE_FEED ?? '').trim()

/**
 * Whether this build participates in auto-update.
 *
 * Non-Windows never participates: currently there is only the Windows NSIS installer chain, while
 * electron-updater swaps to AppImage / Mac updaters on other platforms — a different thing; update here
 * when installers for those platforms ship.
 *
 * Dev runs do not participate by default (app.isPackaged false): daily developers should not query
 * GitHub on every launch, and the dev directory has no app-update.yml. Participates only when
 * MOJI_UPDATE_FEED is set.
 */
function updaterEnabled(): boolean {
  if (process.platform !== 'win32') return false
  return app.isPackaged || Boolean(feedOverride())
}

/* ---------- State ---------- */

let state: UpdateState = { phase: 'idle', current: '0.0.0' }

/**
 * Mark "the current download is a version chosen by the old channel".
 *
 * The user switches channel mid-download: the download cannot be cancelled halfway, so finishing it is
 * simplest; but it represents the old channel's choice, so after completion it is not treated as ready
 * and re-checked under the new channel (see update-downloaded). Set by setUpdateChannel, cleared by
 * beginDownload — a new download belongs to the new channel by definition.
 */
let staleDownload = false

function setState(patch: Partial<UpdateState>): void {
  state = { ...state, ...patch }
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) continue
    win.webContents.send('update:state', state)
  }
}

/**
 * Clear all fields related to "the version found this time". Used in three places — no new version
 * found, ignored by channel, before re-check after switching channel — with the same semantics: whatever
 * the next check finds is what the UI says. (releaseUrl is cleared too: it belongs to the previous
 * version's release page; keeping it would leave a mismatched link in the UI.)
 */
function clearedInfo(): Partial<UpdateState> {
  return {
    version: undefined,
    releaseName: undefined,
    notes: undefined,
    fileName: undefined,
    size: undefined,
    percent: undefined,
    transferred: undefined,
    bytesPerSecond: undefined,
    reason: undefined,
    detail: undefined,
    releaseUrl: undefined,
  }
}

/* ---------- Config ---------- */

let configured = false

/**
 * Translate the "update channel" into electron-updater's version-selection switch (full semantics for
 * both channels in the header). Called at configuration and on every channel switch.
 *
 * Do not set autoUpdater.channel: its setter also turns on allowDowngrade along the way (so allowDowngrade
 * is pinned back to false below).
 */
function applyChannel(): void {
  autoUpdater.allowPrerelease = channelSetting() === 'beta'
}

function configureUpdater(): void {
  if (configured) return
  configured = true

  state = { ...state, current: app.getVersion(), phase: updaterEnabled() ? 'idle' : 'disabled' }

  const feed = feedOverride()
  if (feed) {
    /*
     * Switch feed: write a minimal config to userData, then let the updater read it from there.
     * Why not autoUpdater.setFeedURL: that swaps only the provider; the cache directory name still comes
     * from app-update.yml, so test and production feeds compete for the same pending directory. Going
     * through the config file swaps updaterCacheDirName too, keeping the two sides apart. It also cannot
     * be written into the install directory: that app-update.yml lives in resources/ and must not change
     * after packaging.
     */
    const file = path.join(app.getPath('userData'), 'feed-override.yml')
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(
        file,
        'provider: generic\n' +
          'url: ' + JSON.stringify(feed) + '\n' +
          'updaterCacheDirName: unyra-updater-dev\n',
        'utf-8',
      )
      autoUpdater.updateConfigPath = file
    } catch (err) {
      console.error('[update] Failed to write test source config:', err)
    }
    // Dev runs can use this chain too (otherwise isUpdaterActive skips the check outright)
    autoUpdater.forceDevUpdateConfig = true
  }

  /*
   * **The library does not decide when to download.** The default is "download on finding", but settings
   * have an "automatic update check" toggle: when off, a found new version should stay "downloadable"
   * until the user clicks to download. So downloads are unified behind beginDownload(), giving the two
   * paths (auto / manual) a single entry.
   */
  autoUpdater.autoDownload = false
  /*
   * **Do not install on quit.** The default is true — that would swap the user to a new version on a
   * casual window close, conflicting with "when to install is the user's decision" (especially when
   * close behavior is "minimize to tray", where the user thinks they only hid it). The cost: users who do
   * not click update stay on the old version; if this ever seems to stall updates, change this line to
   * true, nothing else needed.
   */
  autoUpdater.autoInstallOnAppQuit = false
  /*
   * Stated explicitly: allowDowngrade is normally false, but the setter that sets channel also flips it
   * to true along the way. We do not set channel; pinning it again here prevents a future channel
   * addition from silently allowing downgrade to an older version. Beta users switching back to stable
   * stay on their current version until the stable version number surpasses it — this is also the intended
   * behavior.
   */
  autoUpdater.allowDowngrade = false
  applyChannel()
  // We ship full installers only, no web installer (that kind carries no signature verification itself)
  autoUpdater.disableWebInstaller = true
  // Not wiring a logger means fully silent: nothing visible in the terminal on a problem
  autoUpdater.logger = {
    info: (m?: unknown) => console.log('[update]', m),
    warn: (m?: unknown) => console.warn('[update]', m),
    error: (m?: unknown) => console.error('[update]', m),
  }

  autoUpdater.on('checking-for-update', () => setState({ phase: 'checking' }))
  autoUpdater.on('update-not-available', () =>
    setState({ ...clearedInfo(), phase: 'idle', checkedAt: Date.now() }),
  )
  autoUpdater.on('update-available', (info) => {
    /*
     * Independent backstop for the stable channel (the first is allowPrerelease; see applyChannel): if
     * the publish side marks a prerelease as Latest, stable users must stop here too — not enter
     * "downloadable", let alone auto-download; treat this as no version found (state back to idle). The
     * beta channel does no filtering: all updates accepted.
     */
    if (!channelAllowsVersion(channelSetting(), info.version)) {
      console.warn('[update] Ignoring version ' + info.version + ' under the current policy (stable channel does not accept prereleases)')
      setState({ ...clearedInfo(), phase: 'idle', checkedAt: Date.now() })
      return
    }
    // Installer info: filename for the UI, size as the progress bar's denominator (total arrives again in progress events)
    const fileInfo = info.files?.[0]
    const base: Partial<UpdateState> = {
      version: info.version,
      releaseName: info.releaseName ?? undefined,
      notes: notesText(info.releaseNotes),
      releaseUrl: releasePageUrl(info),
      fileName: typeof info.path === 'string' && info.path ? info.path : fileInfo?.url,
      size: typeof fileInfo?.size === 'number' ? fileInfo.size : undefined,
      reason: undefined,
      detail: undefined,
    }
    if (autoUpdateSetting()) beginDownload(base)
    else setState({ ...base, phase: 'available' })
  })
  autoUpdater.on('download-progress', (p) =>
    setState({
      phase: 'downloading',
      percent: Math.max(0, Math.min(100, Math.round(p.percent))),
      transferred: p.transferred,
      size: p.total > 0 ? p.total : state.size,
      bytesPerSecond: p.bytesPerSecond,
    }),
  )
  autoUpdater.on('update-downloaded', (info) => {
    /*
     * The finished download is a version chosen by the old channel (user switched channel mid-download;
     * see setUpdateChannel): do not treat as ready; re-check under the new channel — if the new channel
     * still accepts it, the same cache is reused at once (hash matches, no re-download by the library);
     * if not (e.g. switching to stable while a beta package was downloading), it stays in cache and is
     * not mentioned again (cleared by the library on the next download of another version).
     */
    if (staleDownload) {
      staleDownload = false
      setState({ ...clearedInfo(), phase: 'idle' })
      void checkNow('auto')
      return
    }
    setState({
      phase: 'ready',
      version: info.version,
      releaseName: info.releaseName ?? undefined,
      notes: notesText(info.releaseNotes),
      releaseUrl: releasePageUrl(info),
      fileName: typeof info.path === 'string' && info.path ? info.path : state.fileName,
      percent: 100,
      transferred: state.size,
      bytesPerSecond: undefined,
      reason: undefined,
      detail: undefined,
      checkedAt: Date.now(),
    })
  })
  /*
   * Any step's failure lands in state only. version is kept (if it failed at the download stage), so the
   * UI can still say "1.0.2 did not download" rather than a headless failure. The next polling retries
   * automatically — a network hiccup should not stall updates permanently.
   */
  autoUpdater.on('error', (err) => {
    const reason = failReasonOf(err)
    const detail = failDetailOf(err)
    console.error('[update] Update failed (' + reason + '):', detail)
    setState({
      phase: 'error',
      reason,
      detail,
      percent: undefined,
      transferred: undefined,
      bytesPerSecond: undefined,
      checkedAt: Date.now(),
    })
  })
}

/* ---------- Actions ---------- */

/**
 * Actually start downloading. Both auto and manual paths go through here, so an inconsistency like
 * "auto download clears progress, manual does not" cannot grow silently.
 */
function beginDownload(patch: Partial<UpdateState> = {}): void {
  // A new download belongs to the current channel by definition: clear the mark left by the previous channel (see staleDownload)
  staleDownload = false
  setState({ ...patch, phase: 'downloading', percent: 0, transferred: 0, bytesPerSecond: undefined })
  void autoUpdater.downloadUpdate().catch((err) => {
    // Failures are usually already reported by the error event; this is the fallback, so state does not stay stuck on "downloading" forever
    setState({
      phase: 'error',
      reason: failReasonOf(err),
      detail: failDetailOf(err),
      checkedAt: Date.now(),
    })
  })
}

/**
 * Check once.
 *
 * reason decides whether this check counts as a disturbance: auto checks only if the user has not turned
 * off automatic updates; manual was clicked by the user, so it checks anytime. The criterion lives in
 * shouldCheck (pure logic, testable).
 */
export async function checkNow(reason: CheckReason = 'manual'): Promise<UpdateState> {
  configureUpdater()
  if (!shouldCheck(state.phase, reason, autoUpdateSetting())) return state
  try {
    await autoUpdater.checkForUpdates()
  } catch (err) {
    /*
     * Normally the failure is already reported by the error event; this is the fallback: if some version's
     * checkForUpdates rejects without emitting an event, state would stay stuck on "checking" forever and
     * the button would stop responding afterward.
     */
    setState({
      phase: 'error',
      reason: failReasonOf(err),
      detail: failDetailOf(err),
      checkedAt: Date.now(),
    })
  }
  return state
}

/** Download the discovered new version (the "download" button in settings). Valid only while in available */
export function downloadNow(): UpdateState {
  configureUpdater()
  if (state.phase !== 'available') return state
  beginDownload()
  return state
}

/* ---------- Update channel (stable / beta) ---------- */

/**
 * Switch update channel (one of two in Settings → Updates). Persist → let the library fetch by the
 * new tier → clear state left by the old channel → re-evaluate under the new channel once.
 *
 * Three special phases:
 * - installing: installer about to launch, app about to exit; do nothing;
 * - disabled: this build does not participate in updates at all (dev run, etc.); persist only, leave
 *   state alone — "not participating" must not be reset to idle, otherwise the UI starts showing a
 *   nonexistent update channel;
 * - downloading: the download cannot be cancelled halfway; let it finish (mark staleDownload; see
 *   update-downloaded).
 *
 * The re-check goes through the auto tier, so it respects the "automatic update check" toggle: off means
 * clear state only, no network (same rule as shouldCheck); when the user manually clicks "check latest
 * version", the new channel naturally applies.
 *
 * Note allowDowngrade stays false: beta users switching back to stable stay on the current version until
 * the stable version number truly surpasses it — users are not downgraded to an older version.
 */
export function setUpdateChannel(value: unknown): UpdateChannel {
  const next = persistChannel(value)
  applyChannel()
  if (state.phase === 'installing' || state.phase === 'disabled') return next
  if (state.phase === 'downloading') {
    staleDownload = true
    return next
  }
  // The version found under the old channel no longer counts; checkedAt is cleared too — the new channel has not checked yet,
  // the truthful UI state is "no update checked yet" (the immediate automatic check will fill it in)
  setState({ ...clearedInfo(), phase: 'idle', checkedAt: undefined })
  void checkNow('auto')
  return next
}

/**
 * Install. Allowed only after download completes (ready) — the button appears in that state only.
 *
 * quitAndInstall(true, true) = silent install + auto-launch after install: the user already confirmed;
 * showing the wizard again is pointless, and our package is a "wizard" NSIS (oneClick: false), which
 * would pop a full set of pages if not silent. The close interception does not block it: app.quit()
 * emits before-quit first, where quitting is set true.
 */
export function installNow(): { ok: boolean } {
  configureUpdater()
  if (state.phase !== 'ready') return { ok: false }
  /*
   * When the data root is inside the install directory, an update (the NSIS silent uninstall clears the
   * whole install directory) deletes it too. This install must be blocked — losing all data is far worse
   * than staying on the old version; prompt the user to migrate first, then come back to update after
   * migration (the settings page keeps a warning up meanwhile).
   */
  const rootRisk = dataRootRiskOf(currentRoot())
  if (rootRisk) {
    setState({
      phase: 'error',
      reason: 'install',
      detail: t('Your data directory is inside the installation folder and an update would delete it. Move it out (Settings → Storage) first, then update.'),
      checkedAt: Date.now(),
    })
    return { ok: false }
  }
  setState({ phase: 'installing' })
  try {
    /*
     * NSIS by default installs back to the old directory recorded in
     * HKCU\Software\<APP_GUID>\InstallLocation; if the install entry is lost (or the user moved the
     * program), it falls back to the LocalAppData default path. First look up the uninstaller GUID from
     * the current exe and rewrite the install entry, ensuring the upgrade overwrites the copy the user is
     * actually using.
     */
    const exe = app.getPath('exe')
    const installDir = path.dirname(exe)
    if (!rememberInstallLocation(exe, app.getName())) {
      // Portable build / cleaned registry: no install entry to fall back to; use electron-updater's /D as fallback.
      ;(autoUpdater as typeof autoUpdater & { installDirectory?: string }).installDirectory = installDir
    }
    autoUpdater.quitAndInstall(true, true)
    return { ok: true }
  } catch (err) {
    setState({
      phase: 'error',
      reason: 'install',
      detail: failDetailOf(err),
      checkedAt: Date.now(),
    })
    return { ok: false }
  }
}

/** Open this update's release page (URL supplied by the main process; a renderer-supplied URL is not accepted) */
async function openReleasePage(): Promise<boolean> {
  const url = state.releaseUrl
  if (!url || !url.startsWith('https://github.com/')) return false
  try {
    await shell.openExternal(url)
    return true
  } catch (err) {
    console.error('[update] Failed to open the release page:', err)
    return false
  }
}

/* ---------- Scheduling ---------- */

let pollTimer: ReturnType<typeof setInterval> | null = null

/**
 * Schedule the post-launch check and start a 5-minute polling loop. Called after the window is created —
 * **not awaited, non-blocking**; failure only adds two log lines, invisible to the user.
 */
export function startUpdateChecks(delayMs: number = FIRST_CHECK_DELAY_MS): void {
  configureUpdater()
  if (state.phase === 'disabled') return
  setTimeout(() => void checkNow('auto'), delayMs)
  if (pollTimer) return
  /*
   * The interval can be changed via an environment variable, for one purpose only: verifying the
   * "running all day" chain without really waiting 5 minutes (same class as MOJI_UPDATE_FEED; debug
   * switches, not user features).
   */
  const override = Number(process.env.MOJI_UPDATE_POLL_MS)
  const interval = Number.isFinite(override) && override >= 1000 ? override : POLL_INTERVAL_MS
  pollTimer = setInterval(() => void checkNow('auto'), interval)
}

/* ---------- IPC ---------- */

export function registerUpdateIpc(): void {
  rpcMain.handle('update:state', () => {
    configureUpdater()
    return state
  })
  rpcMain.handle('update:check', () => checkNow('manual'))
  rpcMain.handle('update:download', () => downloadNow())
  rpcMain.handle('update:install', () => installNow())
  rpcMain.handle('update:openRelease', () => openReleasePage())

  // "Automatic update check" is a global setting (global.yaml in appdata; see storage.ts)
  rpcMain.handle('update:getAuto', () => autoUpdateSetting())
  rpcMain.handle('update:setAuto', (_e, value: unknown) => {
    const next = persistAutoUpdate(value)
    /*
     * Just toggled from off to on, and there happens to be a found-but-undownloaded version: start
     * downloading it per the new meaning. Otherwise it waits for the next poll (up to 5 minutes) and the
     * user thinks the toggle did not take effect.
     */
    if (next && state.phase === 'available') beginDownload()
    return next
  })

  /*
   * "Update channel" is also a global setting (global.yaml in appdata, same place as the auto-update
   * toggle). setChannel does more than persist: it also makes the library fetch by the new tier, clear
   * old-channel state, and re-check once when needed (see setUpdateChannel), so this cannot be written
   * as a straight pass-through to the storage setter.
   */
  rpcMain.handle('update:getChannel', () => channelSetting())
  rpcMain.handle('update:setChannel', (_e, value: unknown) => setUpdateChannel(value))
  rpcMain.handle('update:speedTest', () => runUpdateSpeedTest())
}
