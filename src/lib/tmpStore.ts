/**
 * Temporary variable store: a key-value scratch area for the Agent.
 *
 * Why it exists: the Agent sometimes handles large intermediate data (a whole note, a batch of
 * prompts, a long derivation result) but does not itself need to read it back — actually reading it
 * in means shoving it into context every round, expensive and window-consuming. So the convention:
 * write it in, reference by key, do not read back.
 *
 * Three traits:
 * 1. Every value carries an expiry (ttl in ms; omitted means never expires);
 * 2. Expired data is not cleaned on a timer, but swept along on every read/write — the module is
 *    active anyway, so cleanup rides along; no timer, and no idle run when nobody uses it;
 * 3. Storage sits next to chat.json (see learn/files tmp.json), grouped by node.
 */
import type { LearnStore, TmpEntry, TmpStore } from '../learn/types'
import { isRecord } from './guards'

/** Max entries returned by one list: keys may be many too, do not blow up the context */
export const TMP_LIST_LIMIT = 100

/** Value size cap (chars); over it is rejected outright — prevents stuffing a whole corpus in */
export const TMP_VALUE_MAX_CHARS = 200_000

export interface TmpInfo {
  key: string
  /** Remaining lifetime in ms; null for never-expiring */
  remainingMs: number | null
  /** Value char length (after serialization), used to judge whether to read it */
  chars: number
}

/** Serialized char length; non-serializable values (functions, circular refs) return -1 */
function sizeOf(value: unknown): number {
  try {
    const json = JSON.stringify(value)
    return json === undefined ? 0 : json.length
  } catch {
    return -1
  }
}

/** Invalid once expired: expiresAt 0 means never expires */
const expired = (entry: TmpEntry, now: number): boolean => entry.expiresAt > 0 && entry.expiresAt <= now

/**
 * View of one node's temporary variables. Each operation first clears expired entries; changes bubble
 * out via onChange for persistence.
 */
export class TmpVars {
  /** Owning node; only for error messages and debugging, not relied on in logic */
  readonly nodeId: string
  private entries: Record<string, TmpEntry>
  /** Keys swept as expired in this view; lets lookup report "expired" instead of "never-set" */
  private readonly expiredKeys = new Set<string>()
  private readonly now: () => number
  private readonly onChange: ((next: Record<string, TmpEntry>) => void) | undefined

  constructor(opts: {
    nodeId?: string
    entries?: Record<string, TmpEntry>
    now?: () => number
    /** Callback on actual change (for persistence) */
    onChange?: (next: Record<string, TmpEntry>) => void
  }) {
    this.nodeId = opts.nodeId ?? ''
    // Copy the entries table: never mutate the store slice shared with persisted snapshots
    this.entries = { ...(opts.entries ?? {}) }
    this.now = opts.now ?? (() => Date.now())
    this.onChange = opts.onChange
  }

  /**
   * Sweep expired entries. Returns whether anything changed — every public method calls it first;
   * this is the landing point for 'clean up expired data while the module is active'.
   */
  prune(): boolean {
    const now = this.now()
    let dirty = false
    for (const [key, entry] of Object.entries(this.entries)) {
      if (expired(entry, now)) {
        this.expiredKeys.add(key)
        delete this.entries[key]
        dirty = true
      }
    }
    if (dirty) this.onChange?.({ ...this.entries })
    return dirty
  }

  keys(): string[] {
    this.prune()
    return Object.keys(this.entries)
  }

  /** Get one entry; nonexistent or expired both return undefined */
  get(key: string): unknown {
    this.prune()
    const entry = this.entries[key]
    if (!entry) return undefined
    return entry.value
  }

  /** Get with miss reason: distinguishes never stored from expired (avoids guessing why a key went missing) */
  lookup(key: string): { found: true; value: unknown } | { found: false; reason: 'never-set' | 'expired' } {
    const raw = this.entries[key]
    if (raw && expired(raw, this.now())) {
      this.prune()
      return { found: false, reason: 'expired' }
    }
    this.prune()
    const entry = this.entries[key]
    if (!entry) return { found: false, reason: this.expiredKeys.has(key) ? 'expired' : 'never-set' }
    return { found: true, value: entry.value }
  }

  has(key: string): boolean {
    this.prune()
    return key in this.entries
  }

  /** Write one entry. value is deep-copied before storing, so later caller changes do not affect the saved copy */
  set(key: string, value: unknown, ttlMs?: number): { chars: number; remainingMs: number | null } {
    this.prune()
    if (!key.trim()) throw new Error('key 不能为空')
    const chars = sizeOf(value)
    if (chars < 0) throw new Error('value 必须是可 JSON 序列化的数据')
    if (chars > TMP_VALUE_MAX_CHARS) {
      throw new Error(`value 太大（${chars} 字符，上限 ${TMP_VALUE_MAX_CHARS}）；请用 api.files.write 写到 @workspace，并在 tmp 里只存路径`)
    }
    const ttl = typeof ttlMs === 'number' && Number.isFinite(ttlMs) ? Math.floor(ttlMs) : 0
    if (ttl < 0) throw new Error('ttlMs 不能为负数')
    const now = this.now()
    const remainingMs = ttl > 0 ? ttl : null
    this.expiredKeys.delete(key)
    this.entries[key] = {
      value: structuredClone(value),
      expiresAt: ttl > 0 ? now + ttl : 0,
      createdAt: now,
    }
    this.onChange?.({ ...this.entries })
    return { chars, remainingMs }
  }

  /** Delete one entry; returns whether it existed originally (expired counts as absent) */
  del(key: string): boolean {
    this.prune()
    this.expiredKeys.delete(key)
    if (!(key in this.entries)) return false
    delete this.entries[key]
    this.onChange?.({ ...this.entries })
    return true
  }

  /** Clear all temporary variables of this node */
  clear(): number {
    this.prune()
    const n = Object.keys(this.entries).length
    if (n) {
      this.entries = {}
      this.expiredKeys.clear()
      this.onChange?.({ ...this.entries })
    }
    return n
  }

  /** List keys and metadata only, no values — listing itself should not pull large content into context */
  list(): TmpInfo[] {
    this.prune()
    const now = this.now()
    return Object.entries(this.entries)
      .sort((a, b) => b[1].createdAt - a[1].createdAt)
      .slice(0, TMP_LIST_LIMIT)
      .map(([key, entry]) => ({
        key,
        remainingMs: entry.expiresAt > 0 ? Math.max(0, entry.expiresAt - now) : null,
        chars: sizeOf(entry.value),
      }))
  }
}

/** Take one node's temp variable table from the store; empty table if absent (not written back) */
export function tmpEntriesOf(store: LearnStore, nodeId: string): Record<string, TmpEntry> {
  return store.tmp?.[nodeId] ?? {}
}

/** Write one node's temp variable table back to the store (returns the new store, immutable-update convention) */
export function withTmpEntries(
  store: LearnStore,
  nodeId: string,
  entries: Record<string, TmpEntry>,
): LearnStore {
  const tmp: TmpStore = { ...(store.tmp ?? {}), [nodeId]: entries }
  return { ...store, tmp }
}

/** Drop the temporary variables of a given node (called when the node is deleted) */
export function withoutTmpNodes(tmp: TmpStore | undefined, nodeIds: Set<string>): TmpStore {
  const out: TmpStore = {}
  for (const [nodeId, bucket] of Object.entries(tmp ?? {})) {
    if (!nodeIds.has(nodeId)) out[nodeId] = bucket
  }
  return out
}

/** Drop temporary variables attached to nodes that no longer exist (called when imported data does not match) */
export function pruneTmpToNodes(tmp: TmpStore, nodeIds: Set<string>): TmpStore {
  const out: TmpStore = {}
  for (const [nodeId, bucket] of Object.entries(tmp)) {
    if (nodeIds.has(nodeId) && Object.keys(bucket).length) out[nodeId] = bucket
  }
  return out
}

/** Normalize data from any source into a temp variable table at read time: bad data is dropped wholesale, so it does not sink the whole dataset */
export function normalizeTmpStore(raw: unknown): TmpStore {
  if (!isRecord(raw)) return {}
  const out: TmpStore = {}
  for (const [nodeId, bucket] of Object.entries(raw)) {
    if (!isRecord(bucket)) continue
    const entries: Record<string, TmpEntry> = {}
    for (const [key, value] of Object.entries(bucket)) {
      if (!key.trim()) continue
      if (!isRecord(value)) continue
      const expiresAt = Number(value.expiresAt)
      const createdAt = Number(value.createdAt)
      entries[key] = {
        value: value.value,
        expiresAt: Number.isFinite(expiresAt) && expiresAt > 0 ? expiresAt : 0,
        createdAt: Number.isFinite(createdAt) ? createdAt : 0,
      }
    }
    if (Object.keys(entries).length) out[nodeId] = entries
  }
  return out
}
