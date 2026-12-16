/**
 * The Electron-independent part of auto-update: failure-reason classification, release notes
 * assembly, release-page URL.
 *
 * Why a separate file: scripts/update.test.ts must be able to run it directly in plain Node. What
 * genuinely must happen in the main process — networking, download, state, IPC — lives in update.ts.
 *
 * One cross-file consistency must be kept here too: the release repository address appears in two
 * places at once — RELEASE_REPO in this file (the UI "view release notes" link points there) and the
 * publish config in electron-builder.yml (where the installer actually fetches updates). A mismatch
 * reports no error; it only shows up as "checking for updates always says up to date" or "details link
 * 404", so the test has a dedicated comparison of these two.
 */

// Type-only imports, erased at compile time: this file must still run directly in plain Node (see header)
import type { UpdateChannel } from '../shared/ipc'

/** Release repository (open source, this very repo). Installers and version metadata live in its Releases. */
export const RELEASE_REPO = 'maplexrain/unyra'

/* ---------- Update channel (stable / beta) ---------- */

/**
 * Update channel: which tier this client receives new versions at. Stored in global settings
 * (global.yaml, machine-bound).
 *
 * - stable: only formal releases (vX.Y.Z); longer update cycle, more stable;
 * - beta: both formal and beta releases (vX.Y.Z-beta.N); frequent updates, may be unstable.
 *
 * The type itself lives in shared/ipc.ts (it crosses the preload bridge); here is the pure logic tied
 * to update decisions: validation, version tiering, and "does this channel accept this version". The
 * actual switch that makes the updater fetch by tier is allowPrerelease in update.ts — its semantics
 * are spelled out there; this file only keeps the criteria consistent.
 */
export const UPDATE_CHANNELS: readonly UpdateChannel[] = ['stable', 'beta']

export const isUpdateChannel = (v: unknown): v is UpdateChannel =>
  typeof v === 'string' && (UPDATE_CHANNELS as readonly string[]).includes(v)

/**
 * Which tier a version number belongs to: whether it has a prerelease suffix.
 *
 * The criterion is that `-`, fully shared with the release flow (scripts/release.mjs marks the version
 * as GitHub prerelease and keeps it off Latest by the same rule), and consistent with electron-updater's
 * semver judgment. No semver parser is imported: only the single fact "is it a prerelease" is needed
 * here, and this file must run in plain Node (see header).
 */
export function channelOfVersion(version: string): UpdateChannel {
  return version.includes('-') ? 'beta' : 'stable'
}

/**
 * Whether this channel accepts the version.
 *
 * stable accepts formal releases only, and **this is an independent local backstop**: the stable policy
 * queries GitHub's `/releases/latest` (Latest is decided by whether prerelease was marked at publish);
 * if the publish side mislabels, this still blocks prereleases from download — stable users never get a
 * beta build. beta accepts everything: "beta channel silently downloads all updates".
 */
export function channelAllowsVersion(channel: UpdateChannel, version: string): boolean {
  return channel === 'beta' ? true : channelOfVersion(version) === 'stable'
}

/**
 * Phases of the update state machine. Placed here rather than update.ts: it is **pure description**
 * needed by renderer, preload, and main process alike, while importing update.ts would pull electron
 * in.
 *
 *   disabled     this build does not participate in auto-update (dev run, non-Windows)
 *   idle         not checked yet, or already up to date
 *   checking     querying the update source
 *   available    a new version found, download not started yet (stops here only when "no auto download")
 *   downloading  downloading in the background
 *   ready        download complete, verified, waiting for the user to install
 *   installing   launching the installer
 *   error        something went wrong (affects this update only; current version keeps working)
 */
export type UpdatePhase =
  | 'disabled'
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'error'

/** How long after launch before the first check. Yields to the window: first paint and data load happen within these seconds. */
export const FIRST_CHECK_DELAY_MS = 3000

/**
 * Then re-check every 5 minutes.
 *
 * Why polling: checking once at launch means people who leave the app open all day never get a new
 * version — and this app is precisely one that stays open long-term (close behavior can minimize to
 * tray, process stays alive). One check is a few HTTP requests; the cost is negligible.
 */
export const POLL_INTERVAL_MS = 5 * 60 * 1000

/** Who requested this check */
export type CheckReason = 'auto' | 'manual'

/**
 * Whether this check should actually run.
 *
 * - auto (the launch check + 5-minute polling): skip if the user turned off "automatic update check";
 *   "do not disturb" must include making no network request;
 * - manual ("check for latest version" in settings): check anytime — that is an explicit user request;
 * - busy (checking / downloading / installing): do not repeat; do not check when already downloaded,
 *   otherwise the same version would be reported again every 5 minutes, looking like something broke in
 *   the UI.
 */
export function shouldCheck(phase: UpdatePhase, reason: CheckReason, autoUpdate: boolean): boolean {
  if (phase === 'disabled') return false
  if (reason === 'auto' && !autoUpdate) return false
  return phase !== 'checking' && phase !== 'downloading' && phase !== 'installing' && phase !== 'ready'
}

/**
 * Update failure reasons.
 *
 * This granularity exists because they map to **completely different next steps**: "cannot reach
 * GitHub" sends the user to check the network; "no formal release in the repo" is the author's side;
 * "hash mismatch" must be taken seriously (download swapped, or the two files were out of sync at
 * publish). Mashing them into one "update failed" leaves the user no choice but to ask.
 */
export type UpdateFail =
  /** DNS / connection / timeout: usually no external network, or GitHub unreachable at this time */
  | 'network'
  /** No formal release in the repository yet (never published, or all saved as drafts) */
  | 'no-release'
  /** There is a release, but update metadata is missing from it (latest.yml not uploaded) */
  | 'not-found'
  /** The downloaded package does not match the hash recorded at publish */
  | 'checksum'
  /** Download or write to disk failed: disk full, locked by antivirus, etc. */
  | 'download'
  /** Package downloaded, but the installer cannot be launched */
  | 'install'
  /** Other HTTP errors (5xx, etc.) */
  | 'http'
  | 'unknown'

/** Map what electron-updater throws into the categories above */
export function failReasonOf(err: unknown): UpdateFail {
  const code = codeOf(err)
  if (code === 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND') return 'no-release'
  if (code === 'ERR_UPDATER_NO_PUBLISHED_VERSIONS') return 'no-release'
  if (code === 'ERR_UPDATER_RELEASE_NOT_FOUND') return 'no-release'
  if (code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND') return 'not-found'
  if (code === 'ERR_UPDATER_ASSET_NOT_FOUND') return 'not-found'
  if (code === 'ERR_UPDATER_BLOCKMAP_FILE_NOT_FOUND') return 'not-found'
  if (code === 'ERR_CHECKSUM_MISMATCH') return 'checksum'
  if (code === 'ERR_UPDATER_INVALID_SIGNATURE') return 'checksum'
  if (code === 'ERR_UPDATER_NO_CHECKSUM') return 'checksum'
  if (code === 'ERR_UPDATER_INVALID_RELEASE_FEED') return 'network'
  if (code === 'ERR_UPDATER_INVALID_PROVIDER_CONFIGURATION') return 'unknown'
  if (NETWORK_CODES.has(code)) return 'network'
  if (code === 'ENOSPC' || code === 'EACCES' || code === 'EPERM' || code === 'EBUSY') return 'download'

  /*
   * There is also a failure with **no code**: when the release repo was just created and no formal
   * version has been published yet, electron-updater throws a bare Error (its XmlElement.element does
   * `throw new Error(...)` directly when "entry not found and a message was given"), one sentence only,
   * no code. This path is taken on every launch before the author's first release, so it must not fall
   * into "unrecognized".
   *
   * The criterion can only be the full message text — a fixed string in that library. If it really
   * changes, this just falls back to unknown rather than misreporting another class. This was worked out
   * against a real empty release repo (see docs/packaging-and-release.md, "how to verify the update
   * chain").
   */
  if (messageOf(err) === 'No published versions on GitHub') return 'no-release'

  const status = statusOf(err)
  if (status === 404 || status === 403 || status === 401) return 'not-found'
  if (status >= 400) return 'http'
  return 'unknown'
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : ''
}

/** Beyond classification, keep the original message for logs and the About page — far more useful than the category when diagnosing */
export function failDetailOf(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  try {
    return JSON.stringify(err)
  } catch {
    return String(err)
  }
}

const NETWORK_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ERR_SOCKET_TIMEOUT',
  'UND_ERR_CONNECT_TIMEOUT',
])

function codeOf(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return ''
}

function statusOf(err: unknown): number {
  if (err && typeof err === 'object' && 'statusCode' in err) {
    const status = (err as { statusCode?: unknown }).statusCode
    if (typeof status === 'number') return status
  }
  return 0
}

/**
 * Assemble release notes into one HTML block.
 *
 * Source is the GitHub Release body: electron-updater reads the repo's atom feed, whose content is
 * GitHub-rendered HTML (not raw Markdown). fullChangelog is off, so normally only one string arrives;
 * the array shape (cross-version changelog) is accepted too — the caller must not guess what came back.
 *
 * **No sanitization here**: sanitization is the renderer's job (DOMPurify there; see lib/markdown.ts);
 * the main process should not parse HTML just to display a note.
 */
export function notesText(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw.trim() || undefined
  if (Array.isArray(raw)) {
    const parts = raw
      .map((item) =>
        item && typeof item === 'object' && typeof (item as { note?: unknown }).note === 'string'
          ? ((item as { note: string }).note ?? '')
          : '',
      )
      .filter(Boolean)
    const text = parts.join('\n').trim()
    return text || undefined
  }
  return undefined
}

/**
 * Release-page URL for this update.
 *
 * The tag is the one electron-updater read from the atom feed (the GitHub tag need not be exactly
 * v + version, e.g. a hand-created v1.0.0-beta.1); if unavailable, compose one by this repo's
 * convention.
 */
export function releasePageUrl(info: { version: string; tag?: unknown }, repo = RELEASE_REPO): string {
  const tag = typeof info.tag === 'string' && info.tag.trim() ? info.tag.trim() : 'v' + info.version
  return 'https://github.com/' + repo + '/releases/tag/' + encodeURIComponent(tag)
}
