/**
 * Renderer-side entry for auto-update.
 *
 * This layer **makes no decisions** — whether a check found something, whether the
 * download finished, whether it can be installed, all up to the main process (see
 * electron/update.ts). It does three UI things:
 *
 * 1. Collect the state pushed from the main process into one snapshot for components to
 *    subscribe (the bridge subscribes once, usable in several places);
 * 2. Translate failure reasons into plain language — machine-readable reasons stay
 *    with the main process; whether to say 'check the network' or 'the author hasn't
 *    released yet' depends on what action the UI can offer;
 * 3. Sanitize the release notes (GitHub Release body, **HTML**) into something safe to
 *    stuff into the DOM.
 */

import DOMPurify from 'dompurify'
import { useSyncExternalStore } from 'react'
import { t } from '../i18n'
import { native, type UpdateChannel, type UpdateFail, type UpdateSpeedTestResult, type UpdateState } from './native'

export type { UpdateChannel, UpdateFail, UpdateSpeedTestResult, UpdateState }

/* ---------- Snapshot ---------- */

let snapshot: UpdateState | null = null
const listeners = new Set<() => void>()
let started = false
let mockActive = false

function publish(next: UpdateState): void {
  snapshot = next
  for (const notify of listeners) notify()
}

/** Whether currently in developer simulated-update state */
export function isMockUpdateActive(): boolean {
  return mockActive && snapshot?.phase === 'ready'
}

/**
 * Developer mode: simulate a new-version download-complete push (for testing the
 * top-bar button, tip, and update dialog UI).
 */
export function mockUpdatePush(custom?: Partial<UpdateState>): void {
  mockActive = true
  const mock: UpdateState = {
    phase: 'ready',
    current: snapshot?.current || '1.0.0',
    version: '1.2.0',
    releaseName: 'Unyra v1.2.0 major update',
    notes: `
      <h3>✨ Unyra v1.2.0 released</h3>
      <p>This release upgrades the study-rhythm system and the AI tutor interaction, with several visual interaction refinements:</p>
      <h4>🚀 New and improved</h4>
      <ul>
        <li><b>Rethought thinking-level switcher</b>: lightweight thinking and multi-level breakdown are better supported, with a smoother, more intuitive switch.</li>
        <li><b>Top-bar study rhythm overhaul</b>: focus timer, reading time, goal check-in calendar, and spaced-review card micro-interactions.</li>
        <li><b>Smart browser history autocomplete</b>: the address bar searches recent visits as you type, with up/down arrow navigation and quick delete.</li>
        <li><b>New fluid audio visualization in the explorer</b>: finer, more natural waveform and motion animation.</li>
      </ul>
      <h4>🐞 Fixes and refinements</h4>
      <ul>
        <li>Fixed the auto-update toggle knob overflow/offset in Settings - Updates.</li>
        <li>Fixed video elements collapsing to 150px after exiting fullscreen in the built-in browser.</li>
        <li>Greatly improved rendering performance and local cache response when switching tabs.</li>
      </ul>
    `,
    fileName: 'moji-notes-v1.2.0-setup.exe',
    size: 89_420_000,
    releaseUrl: 'https://github.com/maplexrain/unyra/releases',
    checkedAt: Date.now(),
    ...custom,
  }
  publish(mock)
}

/**
 * Clear the developer simulated-update state and reset to idle.
 */
export function clearMockUpdate(): void {
  mockActive = false
  const idle: UpdateState = {
    phase: 'idle',
    current: snapshot?.current || '1.0.0',
    checkedAt: Date.now(),
  }
  publish(idle)
}

/**
 * The bridge subscribes once.
 *
 * Both the top-bar entry and the confirmation dialog read this state; subscribing
 * separately would leave the main process with a pile of listeners (and they'd drift
 * out of sync sooner or later). Here it's collected into one module-level snapshot,
 * which components subscribe to via useSyncExternalStore — same scheme as
 * lib/closeBehavior and lib/staticView.
 */
function ensureStarted(): void {
  if (started) return
  started = true
  try {
    const bridge = native()
    void bridge.update
      .state()
      .then(publish)
      .catch((err: unknown) => console.warn('[update] Failed to read update state:', err))
    bridge.update.onState(publish)
  } catch (err) {
    // Not inside Electron (e.g. opening dist/index.html directly in a browser): there's no such thing as an update
    console.warn('[update] No native bridge; auto-update is unavailable:', err)
  }
}

function subscribe(notify: () => void): () => void {
  ensureStarted()
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
  }
}

const getSnapshot = (): UpdateState | null => snapshot

/** Current update state; null = not yet received from the main process (first frame) */
export function useUpdateState(): UpdateState | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/* ---------- Actions ---------- */

/** Check manually once. If an update is already downloading, the main process returns as-is; no duplicate download */
export async function checkForUpdates(): Promise<UpdateState | null> {
  try {
    const next = await native().update.check()
    publish(next)
    return next
  } catch (err) {
    console.warn('[update] Check for updates failed:', err)
    return null
  }
}

/**
 * Download the new version that was found.
 *
 * Only useful after turning off 'automatic check for updates': then a found new version
 * stops at 'downloadable' and the user clicks to download. With auto-update on it's
 * already downloading or done, so the call has no effect.
 */
export async function downloadUpdate(): Promise<UpdateState | null> {
  try {
    const next = await native().update.download()
    publish(next)
    return next
  } catch (err) {
    console.warn('[update] Download update failed:', err)
    return null
  }
}

/* ---------- Auto-update toggle (global setting, follows the machine) ---------- */

/**
 * Read 'automatic check for updates' once. **No local cache**: this toggle is used by
 * only one UI place, and the main process actually acts on it (startup check and
 * polling both live there); caching a copy only adds one more place that may drift
 * from the main process.
 */
export async function loadAutoUpdate(): Promise<boolean> {
  try {
    return await native().update.getAuto()
  } catch (err) {
    console.warn('[update] Failed to read auto-update toggle:', err)
    return true
  }
}

/** Change the toggle; the value returned after the main process persists wins */
export async function setAutoUpdate(value: boolean): Promise<boolean> {
  try {
    return await native().update.setAuto(value)
  } catch (err) {
    console.warn('[update] Failed to save auto-update toggle:', err)
    return value
  }
}

/* ---------- Update channel (stable / prerelease, global setting, follows the machine) ---------- */

/**
 * Read the 'update channel' once. Same scheme as the auto-update toggle: **no local
 * cache** — the main process actually acts on it (which channel to take, whether to
 * allow download); caching a copy only adds one more place that may drift from the
 * main process.
 */
export async function loadChannel(): Promise<UpdateChannel> {
  try {
    return await native().update.getChannel()
  } catch (err) {
    console.warn('[update] Failed to read update channel:', err)
    return 'stable'
  }
}

/**
 * Switch update channel; the value returned after the main process persists wins.
 * What the main process does along the way (clear old state, re-evaluate once under
 * the new channel) is in electron/update.ts.
 */
export async function setChannel(value: UpdateChannel): Promise<UpdateChannel> {
  try {
    return await native().update.setChannel(value)
  } catch (err) {
    console.warn('[update] Failed to save update channel:', err)
    return value
  }
}

/* ---------- Network speed test (download / upload) ---------- */

/** Run the on-demand download + upload speed test in the main process (respects system proxy). */
export async function testNetworkSpeed(): Promise<UpdateSpeedTestResult> {
  try {
    return await native().update.speedTest()
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

/** Format bytes-per-second as a human-friendly bandwidth (Mbps / Kbps). */
export function formatBandwidth(bytesPerSecond?: number): string {
  if (
    typeof bytesPerSecond !== 'number' ||
    !Number.isFinite(bytesPerSecond) ||
    bytesPerSecond <= 0
  ) {
    return '—'
  }
  const bits = bytesPerSecond * 8
  if (bits >= 1_000_000) {
    const mbps = bits / 1_000_000
    return `${mbps >= 100 ? Math.round(mbps) : mbps.toFixed(1)} Mbps`
  }
  return `${Math.max(1, Math.round(bits / 1000))} Kbps`
}

/**
 * Whether this version is a prerelease. **Display only** — the main process decides
 * which channel version to accept and whether to allow download (see channelAllowsVersion
 * in electron/update-core.ts). The criterion is same-source as the release side: a
 * `-` in the version number means prerelease (vX.Y.Z-beta.N).
 */
export function isPrereleaseVersion(version?: string): boolean {
  return !!version && version.includes('-')
}

/** Update now: the main process closes the app, installs silently, and relaunches when done; after returning, the UI is usually gone */
export async function installUpdate(): Promise<{ ok: boolean }> {
  try {
    return await native().update.install()
  } catch (err) {
    console.warn('[update] Install update failed:', err)
    return { ok: false }
  }
}

/** Open this update's release page in the system browser */
export async function openReleasePage(): Promise<boolean> {
  try {
    return await native().update.openRelease()
  } catch (err) {
    console.warn('[update] Failed to open release page:', err)
    return false
  }
}

/* ---------- Copy ---------- */

/**
 * Update failure → one sentence for the user.
 *
 * These reasons correspond to **very different next actions**. 'Can't reach GitHub'
 * sends the user to check the network; 'no stable release in the repo yet' is the
 * author's side; 'checksum mismatch' must be taken seriously (the download was
 * tampered with, or the two files were out of sync at release). Calling it all 'update
 * failed' leaves the user asking, and the seller guessing.
 */
/*
 * Failure reason → plain language. Static branch keys are already registered in the
 * shell slice, and display sites (update panel and dialog) wrap t(); the http branch is
 * a dynamic 'prefix + detail' join the display side can't wrap, so it's parameterized
 * here and registered in the lib slice.
 */
export function updateFailText(reason: UpdateFail | undefined, detail?: string): string {
  switch (reason) {
    case 'network':
      return t('Cannot reach GitHub. Check the network (this feature needs github.com to be reachable); it will retry on next launch.')
    case 'no-release':
      return t('The release repository has no stable version yet. Normal if you got the installer from the author; otherwise contact the author.')
    case 'not-found':
      return t('A new version was found but the release is missing files needed for updating (likely latest.yml was not uploaded). Ask the author to re-publish.')
    case 'checksum':
      return t('The downloaded installer does not match the checksum recorded at publish time; it was discarded and will not be installed. The download was probably just corrupted — it will retry on next launch.')
    case 'download':
      return t('Download or disk write failed (disk space or antivirus interference are possible). The current version is unaffected; it will retry on next launch.')
    case 'install':
      return t('The installer could not be launched. The current version still works; you can download the new version and install it manually.')
    case 'http':
      return detail
        ? t('The download server returned an error: {0}. It will retry on next launch.', detail)
        : t('The download server returned an error. It will retry on next launch.')
    default:
      return t('This update check did not succeed. The current version is unaffected; it will retry on next launch.')
  }
}

/**
 * Bytes → plain language. Uses **decimal** units (1 MB = 1000 KB): that's the scheme
 * GitHub shows on the release page, so the two numbers match and the user won't think
 * the wrong package was downloaded.
 */
export function formatBytes(n?: number): string {
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return '—'
  if (n < 1000) return n + ' B'
  if (n < 1e6) return (n / 1000).toFixed(0) + ' KB'
  if (n < 1e9) return (n / 1e6).toFixed(1) + ' MB'
  return (n / 1e9).toFixed(2) + ' GB'
}

/** Download speed: same scheme as formatBytes, suffixed with /sec */
export function formatSpeed(n?: number): string {
  const text = formatBytes(n)
  return text === '—' ? text : text + '/s'
}

/** The small line shown in the About page and dialog: how long ago the check ran (key already registered in the shell slice) */
export function updateCheckedText(checkedAt?: number): string {
  if (!checkedAt) return t('Never checked')
  const diff = Date.now() - checkedAt
  if (diff < 60_000) return t('Checked just now')
  const min = Math.floor(diff / 60_000)
  if (min < 60) return t('Checked {0} min ago', min)
  const hour = Math.floor(min / 60)
  if (hour < 24) return t('Checked {0} h ago', hour)
  return t('Checked {0} d ago', Math.floor(hour / 24))
}

/* ---------- Release notes ---------- */

/**
 * Allowlist for release notes: keep only the few things that really appear in the
 * GitHub Release body.
 *
 * Why such a narrow table (instead of reusing the document's loose config): this HTML
 * comes back from the web, yet it's pasted into the app's own UI. The document config
 * allows style/svg because 'Agent-written content is trusted' — that content goes into
 * the user's own notes. Release notes have no such premise.
 */
const NOTES_TAGS = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'br', 'hr',
  'ul', 'ol', 'li',
  'strong', 'b', 'em', 'i', 'del', 's',
  'code', 'pre', 'blockquote',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'a', 'img',
]
/** href/title for links, src/alt for screenshots (release notes often carry comparison images). target/rel are deliberately **not** allowed */
const NOTES_ATTR = ['href', 'title', 'src', 'alt']

/**
 * Sanitized release notes; null when there's no content (the UI then leaves that area
 * out).
 *
 * Links always get target=_blank: the main process installed a setWindowOpenHandler on
 * the window (see electron/main.ts), so links with this attribute open in the system
 * browser; without it, a click makes the current page jump away — the app UI replaced
 * by a web page.
 */
export function notesHtml(notes?: string): string | null {
  const raw = notes?.trim()
  if (!raw) return null
  const purifier =
    typeof DOMPurify.sanitize === 'function'
      ? DOMPurify
      : typeof DOMPurify === 'function' && typeof window !== 'undefined'
        ? (DOMPurify as unknown as (w: unknown) => { sanitize: (html: string, config: unknown) => string })(window)
        : null

  const clean = purifier
    ? purifier.sanitize(raw, {
        ALLOWED_TAGS: NOTES_TAGS,
        ALLOWED_ATTR: NOTES_ATTR,
        FORBID_TAGS: ['style', 'script', 'iframe', 'form', 'input', 'button'],
      })
    : raw.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')

  if (!clean.trim()) return null
  return clean.replace(/<a\s/gi, '<a target="_blank" rel="noreferrer" ')
}
