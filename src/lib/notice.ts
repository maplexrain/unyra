/**
 * Remote notice (renderer): fetch, validate, decide, and read/write 'local state'.
 *
 * One sentence on what this does: **fetch one JSON from an HTTPS address at startup,
 * and decide by rules whether to pop it to the user**. If it can't be fetched,
 * treat it as absent; never block the app's main features.
 *
 * Three layers, each boundary kept:
 * 1. **Pure functions** (parseNoticeFeed / parseNoticeItem / compareVersions /
 *    meetsMinVersion / shouldAutoShow) — inputs and outputs only, no network and no
 *    IPC; pinning each in Node probes (see tests/notice.test.ts). All decision rules
 *    live here; the UI and startup flow mustn't write their own copy.
 * 2. **IO** (refreshNotice) — asks the main process to fetch bytes via
 *    native().web.fetch (the renderer is bound by same-origin policy and can't grab
 *    arbitrary sites). Every failure converges to one displayable reason.
 * 3. **Local state** (store) — lands in appdata's global.yaml (follows the machine,
 *    see NoticeSettings in shared/ipc), read/written via native().notice. The
 *    renderer keeps no copy of its own, avoiding two out-of-sync places.
 *
 * Why 'force one popup after each update' uses version comparison instead of
 * resetting the user's choice: resetting the choice is 'trading a side effect for a
 * result' — the user would find their setting silently reverted. Version comparison
 * has no such problem: after installing a new version the number differs from the
 * saved one by necessity, so it forces one popup; after popping, the numbers catch
 * up, and afterward it follows the user's setting. The saved choice is never touched
 * throughout.
 *
 * Why 'several notices in one file' rather than 'one file per notice': the client
 * should make **one** request per startup (see the requirement 'don't force notice
 * refresh via high-frequency polling'), so several notices must arrive together; the
 * UI spreads them over tabs (see components/notice/NoticeDialog).
 */

import { useSyncExternalStore } from 'react'
import { native, type NoticeSettings, type WebFetchResult } from './native'
import { NOTICE_TIMEOUT_MS, noticeUrlForRequest } from './noticeConfig'
import { precacheNoticeImages } from './noticeImageCache'
import { localizeNotices, normalizeNoticeTranslations } from './noticeTranslate'
import { resolveTargetLang } from '../learn/web/translator'
import { subscribeLocale, t } from '../i18n'

/* ---------- Data shape ---------- */

/**
 * One notice.
 *
 * `enabled` is optional **per item** (default true): with several notices in one
 * file, the author shouldn't have to write `enabled: true` in every one just to
 * send this one. The whole-file switch is owned by NoticeFeed.
 */
export interface RemoteNotice {
  /** Whether this one shows. false = the client skips it outright */
  enabled: boolean
  /** Unique id. Used to record 'I've read this one'. **Use a new id when content changes** */
  id: string
  /** Title (this is what shows on the tab) */
  title: string
  /** Body (Markdown; must be sanitized at render, see renderNote in lib/markdown) */
  content: string
  /** Publish date (YYYY-MM-DD, display only) */
  publishedAt?: string
  /** Optional minimum app version: don't show if the current version is below it (see meetsMinVersion) */
  minVersion?: string
}

/**
 * One notice file: one master switch + a group of notices.
 *
 * Both spellings accepted (see parseNoticeFeed):
 * - **New**: `{ enabled, notices: [ {...}, {...} ] }` — several notices, spread over
 *   tabs in the UI;
 * - **Old**: `{ enabled, id, title, content, ... }` — single notice (the first
 *   release was this shape; some may still be live), read as a 'notices with one
 *   entry'.
 * Compatibility with the old shape isn't fastidiousness: client and live file
 * upgrade **separately**; being unable to read an old file produces 'updated the
 * client and can't see notices anymore'.
 */
export interface NoticeFeed {
  enabled: boolean
  notices: RemoteNotice[]
}

/** The notice's local state (same shape as the copy in the main-process global.yaml, see shared/ipc) */
export type NoticeStore = NoticeSettings

/** Defaults: pop every open, never popped, none read */
export const DEFAULT_NOTICE_STORE: NoticeStore = { autoShow: true, shownVersion: '', readIds: [], translations: {} }

/* ---------- Validation (pure functions) ---------- */

/** Body length cap: a notice is 'one sentence', not a document. Over-long entries are invalid, so abnormal content can't blow up the dialog */
const MAX_CONTENT = 20_000
const MAX_TITLE = 200
const MAX_ID = 128
/** Max notices per file: enough to fit the tabs, and nobody really sends twenty at once */
const MAX_NOTICES = 20

/** Take a 'non-empty string' field; null if not a string or all whitespace */
function text(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (!s || s.length > max) return null
  return s
}

/** Take an 'optional string' field: undefined when absent or empty; invalid when given but not a string */
function optionalText(v: unknown, max: number): string | undefined | null {
  if (v === undefined || v === null || v === '') return undefined
  return text(v, max)
}

/**
 * Validate **one** notice; null if invalid.
 *
 * How strict: `id` / `title` / `content` must be non-empty strings; optional fields
 * when given must be strings; `enabled` when given must be a boolean. **No lenient
 * parsing that fills defaults for missing fields** — that would mix 'a typo at
 * publish time' with 'this is how it should be', and the user sees a half-broken
 * notice while the publisher never learns they got it wrong.
 *
 * defaultEnabled: what to assume when an item omits `enabled`. A single notice
 * (old shape) must write it; array entries may omit it (default true).
 */
export function parseNoticeItem(raw: unknown, defaultEnabled: boolean | null = null): RemoteNotice | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  let enabled: boolean
  if (o.enabled === undefined || o.enabled === null) {
    // Omitted: old single notices require it; array entries go by defaultEnabled
    if (defaultEnabled === null) return null
    enabled = defaultEnabled
  } else if (typeof o.enabled === 'boolean') {
    enabled = o.enabled
  } else {
    // **Given but not boolean**: this is a typo (e.g. the string "true"); can't quietly pass it through on the default
    return null
  }

  const id = text(o.id, MAX_ID)
  const title = text(o.title, MAX_TITLE)
  const content = text(o.content, MAX_CONTENT)
  if (id === null || title === null || content === null) return null
  const publishedAt = optionalText(o.publishedAt, 40)
  const minVersion = optionalText(o.minVersion, 40)
  if (publishedAt === null || minVersion === null) return null
  return { enabled, id, title, content, publishedAt, minVersion }
}

/**
 * Validate **one** notice file; null if invalid.
 *
 * Top-level shape wrong (not an object, `enabled` not a boolean, `notices` not an
 * array and not resembling an old single notice) → invalid outright. **A few broken
 * array entries drop only those**: the rest show as usual — one typo shouldn't make
 * all notices disappear. The workflow side validates strictly (see deploy.yml in
 * docs/notice-repo), so under normal conditions broken entries never appear here;
 * this layer's leniency is a 'just in case' fallback.
 */
export function parseNoticeFeed(raw: unknown): NoticeFeed | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  if (typeof o.enabled !== 'boolean') return null

  if (Array.isArray(o.notices)) {
    if (o.notices.length > MAX_NOTICES) return null
    const notices: RemoteNotice[] = []
    const seen = new Set<string>()
    for (const item of o.notices) {
      const parsed = parseNoticeItem(item, true)
      // Duplicate ids in the same file: a later item would overwrite the earlier one's read record; dropping it as invalid outright is safer
      if (parsed && !seen.has(parsed.id)) {
        seen.add(parsed.id)
        notices.push(parsed)
      }
    }
    return { enabled: o.enabled, notices }
  }

  // Old shape: the top level is a single notice directly
  const single = parseNoticeItem(o, null)
  return single ? { enabled: o.enabled, notices: [single] } : null
}

/**
 * Version comparison: a < b → -1, equal → 0, a > b → 1.
 *
 * Only a **numeric** compare on `.`-split segments (1.10.0 > 1.9.0): enough, and
 * no third-party semver. This app's own version is `X.Y.Z` (prerelease
 * `X.Y.Z-beta.N`, see lib/update); a non-numeric tail in a segment (`0-beta`) counts
 * as 0 — a notice's minVersion only needs the 'not below some stable release' check,
 * not prerelease ordering semantics.
 */
export function compareVersions(a: string, b: string): number {
  const pa = versionParts(a)
  const pb = versionParts(b)
  const n = Math.max(pa.length, pb.length)
  for (let i = 0; i < n; i++) {
    const x = pa[i] ?? 0
    const y = pb[i] ?? 0
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

function versionParts(v: string): number[] {
  return String(v ?? '')
    .trim()
    .replace(/^v/i, '')
    .split('.')
    .map((s) => {
      const n = Number.parseInt(s, 10)
      return Number.isFinite(n) ? n : 0
    })
}

/**
 * Whether the current version qualifies to see this notice.
 * No minVersion = applies to any version; given, the current version must be
 * **not below** it.
 */
export function meetsMinVersion(current: string, minVersion?: string): boolean {
  if (!minVersion) return true
  return compareVersions(current, minVersion) >= 0
}

/**
 * Pick out the notices **really worth seeing this time** from one file: file
 * enabled, item enabled, and version qualifies. Tabs and decision both consume this
 * list — 'should it pop' and 'how many pages after popping' must share one source,
 * otherwise you get 'decision says pop, but it opens empty'.
 */
export function applicableNotices(feed: NoticeFeed | null, currentVersion: string): RemoteNotice[] {
  if (!feed || !feed.enabled) return []
  return feed.notices.filter((n) => n.enabled && meetsMinVersion(currentVersion, n.minVersion))
}

/**
 * Whether to **auto-popup** this startup. This is the one decision in the whole
 * feature; the UI and startup flow both call it.
 *
 * Two rules, order = priority:
 * 1. Version changed (just updated) → force one popup. User preference isn't
 *    consulted — 'one forced popup after update' is the one tier in the requirement
 *    that overrides user preference.
 * 2. The user turned off auto-popup → don't pop.
 * Neither blocks → pop (default: **pop every open**).
 *
 * ⚠️ Note: `readIds` is **not** consulted here. There was once a 'don't pop when
 * all notices read' rule, copied from the 'read once, don't repeat' saying; but
 * this project's explicit requirement is 'auto-popup every time the app opens', and
 * the two cancel each other — so follow the explicit requirement: read state only
 * affects the **red dot**, not whether it pops. The 'anything new?' signal goes to
 * the red dot (see unreadNotices); it needn't also grab the popup's job.
 *
 * Rule 1 compares the version number only; it **doesn't write** autoShow / readIds —
 * the user's choice is untouched throughout.
 */
export function shouldAutoShow(notices: RemoteNotice[], store: NoticeStore, currentVersion: string): boolean {
  const list = notices.filter((n) => n.enabled)
  if (!list.length) return false
  if (store.shownVersion !== currentVersion) return true
  if (!store.autoShow) return false
  return true
}

/**
 * Not-yet-read notices.
 *
 * The only basis for the top-bar red dot: unread present → light one red dot. It
 * covers both sources — fetched at startup, and **arriving during polling** (the
 * latter is precisely the point of polling).
 */
export function unreadNotices(notices: RemoteNotice[], store: NoticeStore): RemoteNotice[] {
  return notices.filter((n) => n.enabled && !store.readIds.includes(n.id))
}

/**
 * Which page to land on when opening the dialog: **the first unread one**; all read
 * → back to page one.
 *
 * Why not a fixed first page: with several notices, the newly sent one is often
 * last or in the middle; dumping the user back to page one every time makes them
 * find the new one themselves.
 */
export function firstUnreadIndex(notices: RemoteNotice[], store: NoticeStore): number {
  const i = notices.findIndex((n) => !store.readIds.includes(n.id))
  return i >= 0 ? i : 0
}

/* ---------- Fetch notice (IO) ---------- */

/** Reason this fetch got no notice. Turned into plain language on the UI (see noticeFailText) */
export type NoticeFailReason = 'no-bridge' | 'not-configured' | 'timeout' | 'network' | 'parse' | 'invalid'

export type NoticeFetchResult =
  /** ok with an empty notices list = no notice to show this time (disabled / not applicable to the current version), **not an error** */
  | { ok: true; notices: RemoteNotice[] }
  | { ok: false; reason: NoticeFailReason; detail?: string }

/** Timeout sentinel: distinct from web:fetch's return value, so the race result is readable at a glance */
const TIMED_OUT = Symbol('notice-timeout')

/**
 * Fetch the notice once. **Any failure is just 'no notice this time'**; the caller
 * falls back on that — no exception thrown, no UI interruption.
 */
export async function fetchNotice(): Promise<NoticeFetchResult> {
  if (typeof window === 'undefined') return { ok: false, reason: 'no-bridge' }
  const url = noticeUrlForRequest()
  if (!url) return { ok: false, reason: 'not-configured' }

  let res: WebFetchResult | typeof TIMED_OUT
  try {
    res = await Promise.race<WebFetchResult | typeof TIMED_OUT>([
      native().web.fetch(url),
      new Promise<typeof TIMED_OUT>((resolve) => {
        globalThis.setTimeout(() => resolve(TIMED_OUT), NOTICE_TIMEOUT_MS)
      }),
    ])
  } catch (err) {
    return { ok: false, reason: 'network', detail: err instanceof Error ? err.message : String(err) }
  }
  if (res === TIMED_OUT) return { ok: false, reason: 'timeout' }
  // Non-2xx (404 / 403 / 5xx) has already converged on the web:fetch side to ok:false + one plain-language reason
  if (!res.ok) return { ok: false, reason: 'network', detail: res.error }

  let raw: unknown
  try {
    raw = JSON.parse(res.text)
  } catch {
    return { ok: false, reason: 'parse' }
  }
  const feed = parseNoticeFeed(raw)
  if (!feed) return { ok: false, reason: 'invalid' }
  return { ok: true, notices: applicableNotices(feed, appVersion()) }
}

/** Failure reason → one sentence for the user. Displayed only; not part of any decision */
export function noticeFailText(reason: NoticeFailReason | null, detail?: string): string {
  switch (reason) {
    case 'no-bridge':
      return t('Announcements are only available in the desktop app.')
    case 'not-configured':
      return t('No announcement URL configured (see src/lib/noticeConfig.ts).')
    case 'timeout':
      return t('Announcement request timed out. Usage is unaffected; will retry on next launch.')
    case 'network':
      return detail ? t('Could not fetch the announcement: {0}', detail) : t('Could not fetch the announcement (network or URL problem).')
    case 'parse':
      return t('The announcement is not valid JSON and was ignored.')
    case 'invalid':
      return t('Announcement missing required fields or invalid types; ignored.')
    default:
      return ''
  }
}

/** Currently running version number; a neutral value when unavailable (no define in the Node probe) */
function appVersion(): string {
  try {
    return typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

/* ---------- Local state + snapshot (for components to subscribe) ---------- */

export interface NoticeSnapshot {
  /** Notices fetched this time (already filtered by enabled / version); empty array = nothing to show */
  notices: RemoteNotice[]
  /** Local state (whether to auto-popup, version at last popup, which ids read) */
  store: NoticeStore
  /** Fetch in progress */
  loading: boolean
  /** Reason the last fetch failed; null on success */
  fail: NoticeFailReason | null
  failDetail?: string
}

let store: NoticeStore = { ...DEFAULT_NOTICE_STORE }
let notices: RemoteNotice[] = []
let rawNotices: RemoteNotice[] = []
let localizeSeq = 0
let localeWired = false
let loading = false
let fail: NoticeFailReason | null = null
let failDetail: string | undefined

let snapshot: NoticeSnapshot = { notices, store, loading: false, fail: null }
const listeners = new Set<() => void>()

function publish(): void {
  snapshot = { notices, store, loading, fail, failDetail }
  for (const cb of listeners) cb()
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

const getSnapshot = (): NoticeSnapshot => snapshot

/** Read notice state in a component (notices / store / loading / fail) */
export function useNotice(): NoticeSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** Read the current snapshot synchronously (for non-component contexts) */
export function noticeSnapshot(): NoticeSnapshot {
  return snapshot
}

/** Read local state once and load it into the snapshot. **Idempotent**: one call in the startup flow is enough */
export async function loadNoticeStore(): Promise<NoticeStore> {
  ensureLocaleWatch()
  try {
    store = normalizeStore(await native().notice.get())
  } catch (err) {
    console.warn('[notice] Failed to read notice state:', err)
  }
  publish()
  return store
}

function ensureLocaleWatch(): void {
  if (localeWired) return
  localeWired = true
  subscribeLocale(() => {
    localizeSeq += 1
    if (rawNotices.length) void applyLocalizedNotices(rawNotices)
  })
}

async function applyLocalizedNotices(raw: RemoteNotice[]): Promise<void> {
  const seq = ++localizeSeq
  try {
    let localized = await localizeNotices(raw, store.translations)
    while (seq === localizeSeq && localized.lang !== resolveTargetLang()) {
      localized = await localizeNotices(raw, localized.translations)
    }
    if (seq !== localizeSeq) return
    notices = localized.notices
    if (localized.changed) {
      await persistStore({ translations: localized.translations })
    } else {
      publish()
    }
    void precacheNoticeImages(notices)
  } catch (err) {
    if (seq !== localizeSeq) return
    notices = raw
    publish()
    console.warn('[notice] Notice localization failed, falling back to original:', err)
  }
}

/** Converge the shape read from the main process once more: things across the process boundary can't be trusted directly */
function normalizeStore(raw: NoticeStore | null | undefined): NoticeStore {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_NOTICE_STORE }
  return {
    autoShow: typeof raw.autoShow === 'boolean' ? raw.autoShow : true,
    shownVersion: typeof raw.shownVersion === 'string' ? raw.shownVersion : '',
    readIds: Array.isArray(raw.readIds) ? raw.readIds.filter((id): id is string => typeof id === 'string') : [],
    translations: normalizeNoticeTranslations(raw.translations),
  }
}

/** Persist local state (merge by field; main-process semantics in setNoticeSettings) */
async function persistStore(patch: Partial<NoticeStore>): Promise<void> {
  try {
    store = normalizeStore(await native().notice.set(patch))
  } catch (err) {
    console.warn('[notice] Failed to save notice state:', err)
    // If it can't be persisted, it still takes effect this session; the UI won't show a switch that didn't actually move
    store = normalizeStore({ ...store, ...patch })
  }
  publish()
}

/** Record the version when the 'auto-popup decision' took effect — **this is the accounting action for 'force one popup after update'** */
export function markNoticeShown(version: string): Promise<void> {
  return persistStore({ shownVersion: version })
}

/**
 * Retained count of read ids.
 *
 * readIds only grow (a notice read once is read), but notices themselves get deleted,
 * so the set slowly accumulates ids that will never appear again. Keeping the latest
 * 200 covers 'notices live at the same time + recently deleted'; older ones drop, so
 * global.yaml doesn't grow without bound.
 */
const MAX_READ_IDS = 200

/** Mark a batch of notices read (the red dot clears from this). Repeated calls and an empty array are safe no-ops */
export function markNoticesRead(ids: string[]): Promise<void> {
  const next = [...store.readIds]
  const seen = new Set(next)
  for (const id of ids) {
    if (id && !seen.has(id)) {
      seen.add(id)
      next.push(id)
    }
  }
  if (next.length === store.readIds.length) return Promise.resolve()
  return persistStore({ readIds: next.slice(-MAX_READ_IDS) })
}

/**
 * User clicked 'don't auto-popup again': turn off the master switch, and mark
 * **these seen ones** read.
 *
 * Recording ids rather than only turning off the switch, so if the master switch
 * is turned back on later, the already-read ones don't immediately relight the red
 * dot (see unreadNotices).
 */
export function optOutOfNotices(ids: string[]): Promise<void> {
  const next = new Set(store.readIds)
  for (const id of ids) if (id) next.add(id)
  return persistStore({ autoShow: false, readIds: [...next].slice(-MAX_READ_IDS) })
}

/** Change only the 'auto-popup at startup' switch (read records untouched) */
export function setNoticeAutoShow(autoShow: boolean): Promise<void> {
  return persistStore({ autoShow })
}

let inflight: Promise<NoticeFetchResult> | null = null
/** Time of the last notice fetch **actually sent**; both polling and the 're-fetch when the window becomes visible again' check it */
let lastFetchAt = 0

/**
 * Fetch the notice once and update the snapshot.
 *
 * Concurrent dedup: only one in flight at a time (startup flow and a manual click
 * may collide); the second call reuses the first's Promise directly, no double
 * network. Failures are recorded in the snapshot only, not thrown.
 */
export function refreshNotice(): Promise<NoticeFetchResult> {
  if (inflight) return inflight
  inflight = runRefresh().finally(() => {
    inflight = null
  })
  return inflight
}

async function runRefresh(): Promise<NoticeFetchResult> {
  loading = true
  fail = null
  failDetail = undefined
  lastFetchAt = Date.now()
  publish()
  let result: NoticeFetchResult
  try {
    result = await fetchNotice()
  } catch (err) {
    result = { ok: false, reason: 'network', detail: err instanceof Error ? err.message : String(err) }
  }
  ensureLocaleWatch()
  const wasLoading = loading
  loading = false
  if (result.ok) {
    rawNotices = result.notices
    fail = null
    failDetail = undefined
    await applyLocalizedNotices(rawNotices)
  } else {
    fail = result.reason
    failDetail = result.detail
    // If it can't be fetched, keep using the previous notices (the manual entry still shows those), but record the failure reason as-is
    if (wasLoading) publish()
  }
  return result
}

/**
 * One complete startup flow: read local state → fetch notice.
 * Returns the 'should auto-popup' decision; the caller decides how to pop (see
 * App.tsx).
 */
export async function bootstrapNotice(): Promise<{ show: boolean }> {
  await loadNoticeStore()
  await refreshNotice()
  const version = appVersion()
  const show = shouldAutoShow(notices, store, version)
  if (show) await markNoticeShown(version)
  return { show }
}

/* ---------- Polling ---------- */

/**
 * Polling interval: **5 minutes**.
 *
 * Why poll: notices can change outside 'one fetch at startup' — the user may leave
 * the app open all day, and a new notice goes out midway. Without polling, only a
 * restart would see it, and the new one never gets a chance to light the red dot.
 *
 * Why 5 minutes and not shorter: a notice isn't a message stream, at most a few a
 * day. 5 minutes lets new notices show within a few minutes while producing only
 * 288 requests a day, a few hundred bytes each — negligible against Pages' free
 * bandwidth. (The client mounts a different query string each time to bypass cache,
 * see noticeConfig.)
 *
 * No special failure handling: refreshNotice converges every failure to a fail in
 * the snapshot; the UI stays put, retry next round.
 */
export const NOTICE_POLL_MS = 5 * 60 * 1000

let pollTimer: ReturnType<typeof setInterval> | null = null
let onVisibility: (() => void) | null = null

/**
 * Start polling. Returns a stop function (called on component unmount).
 *
 * Besides the timer, it also attaches a 'window visible again' re-fetch: when the
 * app is minimized / in the tray / switched to background, the timer keeps running
 * (Electron's renderer isn't throttled to a halt), but a notice fetched while the
 * user can't see it is pointless. Back in the foreground, if **more than one cycle
 * has passed without a fetch**, re-fetch immediately — so 'switch back and the red
 * dot is already lit' rather than waiting a few more minutes.
 */
export function startNoticePolling(intervalMs: number = NOTICE_POLL_MS): () => void {
  stopNoticePolling()

  pollTimer = setInterval(() => {
    void refreshNotice()
  }, intervalMs)

  if (typeof document !== 'undefined') {
    onVisibility = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastFetchAt >= intervalMs) {
        void refreshNotice()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
  }

  return stopNoticePolling
}

/** Stop polling (safe to call repeatedly) */
export function stopNoticePolling(): void {
  if (pollTimer !== null) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  if (onVisibility && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onVisibility)
    onVisibility = null
  }
}
