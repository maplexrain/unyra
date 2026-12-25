/**
 * Usage ledger: one entry per completed AI request (who, which model, what for, how many tokens,
 * how long).
 *
 * Instrumentation sits at ai/client's two exits (streamChatWith / chatCompleteWith) — the only
 * two doors every request must pass through; the 'usage' page in settings is its sole reader
 * (see settings/UsagePanel).
 *
 * Storage: users/{uid}/usage.json (follows the user, same prefix as setting.yaml). Writes are
 * **debounced** (trailing 1.5s); the in-memory copy is always authoritative. On user switch
 * (hydrateUsageLog), the pending write is flushed to the old directory first, then the cache
 * is cleared and the new one read — so switchRoot's 'leave the old directory's data untouched'
 * still holds.
 *
 * Only **completed** requests are recorded: network failures / explicit cancellations throw
 * in the client, so there is no usage to log; recording an empty entry would only muddy stats
 * such as hit rate. The ledger has a cap (CAP entries); the oldest are evicted past it — this
 * is statistics data, not a book that needs to be kept indefinitely.
 */

import { readJson, userRel, writeJson } from '../lib/storage'
import { isRecord as isPlainRecord } from '../lib/guards'
import { settingsUid } from '../lib/userSettings'
import type { UsagePurpose } from './types'

/** One request entry. All numeric values follow what the server reported; estimated token counts are local estimates */
export interface UsageRecord {
  /** Completion time of the request (epoch ms) */
  ts: number
  providerId: string
  /** Provider display name: old entries keep the old name after a rename (history is not rewritten retroactively) */
  provider: string
  model: string
  purpose: UsagePurpose
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  estimated?: boolean
  /** Total request duration (wall-clock, including network and queueing) */
  ms: number
}

interface UsageFile {
  version: 1
  records: UsageRecord[]
}

const FILE = 'usage.json'
/** Ledger cap: once entry count is reached, the oldest are evicted (an entry is ~150B; the cap stays under 1MB) */
const CAP = 6000
/** Debounce interval for disk writes: the stats page is not open every second, so 1.5s is enough to batch a session's scattered requests into one write */
const SAVE_DELAY_MS = 1500

let records: UsageRecord[] = []
/** Disk write pending before switching users: the uid recorded is the user at the time the write was owed — writing to the wrong directory after switching would be bad */
let pending: { uid: string; records: UsageRecord[] } | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()

const notify = (): void => {
  for (const l of listeners) l()
}

export function subscribeUsageLog(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

/** Current ledger (in-memory authoritative). The array reference is swapped only when something actually changed — useSyncExternalStore skips empty renders on this */
export function getUsageRecords(): UsageRecord[] {
  return records
}

/** What is on disk may have been hand-edited: an entry whose field shape does not match is rejected outright (same discipline as normalizeLearnStore) */
const isRecord = (v: unknown): v is UsageRecord => {
  if (!isPlainRecord(v)) return false
  const r = v
  return (
    typeof r.ts === 'number' &&
    typeof r.providerId === 'string' &&
    typeof r.provider === 'string' &&
    typeof r.model === 'string' &&
    typeof r.purpose === 'string' &&
    typeof r.input === 'number' &&
    typeof r.output === 'number' &&
    typeof r.ms === 'number'
  )
}

async function flushNow(): Promise<void> {
  if (!pending) return
  const { uid, records: list } = pending
  pending = null
  const file: UsageFile = { version: 1, records: list }
  const ok = await writeJson(userRel(uid, FILE), file)
  if (!ok) console.warn('[usageLog] Write failed:', FILE)
}

/** Load a user's ledger; clears it when uid is null (signed out). Before switching users, flush the pending write owed to the old user */
export async function hydrateUsageLog(uid: string | null): Promise<void> {
  if (saveTimer !== null) {
    clearTimeout(saveTimer)
    saveTimer = null
    await flushNow()
  }
  records = []
  notify()
  if (!uid) return
  const raw = await readJson<UsageFile>(userRel(uid, FILE))
  const list = Array.isArray(raw?.records) ? raw.records : []
  records = list.filter(isRecord).slice(-CAP)
  notify()
}

/**
 * Record one entry. The caller (ai/client) calls this when the request completes; entries are
 * dropped when there is no user scope — while signed out there is no directory to book into.
 */
export function recordUsage(entry: Omit<UsageRecord, 'ts'> & { ts?: number }): void {
  const uid = settingsUid()
  if (!uid) return
  records = [...records, { ...entry, ts: entry.ts ?? Date.now() }].slice(-CAP)
  pending = { uid, records }
  notify()
  // Trailing debounce: if the timer is already running, this entry rides along (pending is replaced with the latest full copy each time)
  if (saveTimer === null) {
    saveTimer = setTimeout(() => {
      saveTimer = null
      void flushNow()
    }, SAVE_DELAY_MS)
  }
}

/** Clear the current user's ledger (the 'clear' button on the settings page): write an empty file right away, so old entries do not grow back on the next launch */
export function clearUsageLog(): void {
  const uid = settingsUid()
  records = []
  notify()
  if (saveTimer !== null) {
    clearTimeout(saveTimer)
    saveTimer = null
    pending = null
  }
  if (uid) {
    const file: UsageFile = { version: 1, records: [] }
    void writeJson(userRel(uid, FILE), file)
  }
}
