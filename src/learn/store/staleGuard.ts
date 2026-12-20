/**
 * Stale-snapshot write guard for the single LearnStore.
 *
 * UI callbacks and async helpers often compute the next store from a render-time snapshot
 * (`set({ ...store, docArea })`, `set(result.store)` after an await ...). If the agent/work side
 * committed new nodes in between, writing that older snapshot wholesale silently rolls those
 * nodes back — the exact symptom reported as "write receipt ok but node vanished".
 *
 * Every store object gets an enumerable symbol revision. Object spread / rest keeps the symbol,
 * so a value derived from an old snapshot still carries the old revision. `set()` can then detect
 * the stale baseline and three-way merge (base snapshot, current store, incoming store) instead of
 * replacing current state:
 * - nodes / goals / conversations merge by id and field; untouched fields keep the current value,
 *   touched fields come from the incoming value;
 * - edges merge by "from→to" added/removed keys;
 * - other top-level fields: keep current when the incoming value did not change relative to base.
 *
 * The base snapshot itself is kept in a small history ring (see LearnStoreHistory).
 */
import type { Conversation, WorkSession, WorkBucket } from '../../agent/types'
import type { LearnStore } from '../types'
import type { GoalRecord, NodeEdge, NodeRecord } from '../v4/types'

export const STORE_REV: unique symbol = Symbol('unyra.learnStoreRev')

type Tagged = { [STORE_REV]?: number }

export function storeRevisionOf(store: LearnStore): number | undefined {
  return (store as unknown as Tagged)[STORE_REV]
}

export function stampStoreRevision(store: LearnStore, rev: number): void {
  Object.defineProperty(store, STORE_REV, {
    value: rev,
    enumerable: true,
    configurable: true,
    writable: true,
  })
}

export interface RebaseResult {
  store: LearnStore
  /** Debug counters: what was preserved from the current store */
  preserved: { nodes: string[]; edges: number; conversations: string[] }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

/** Field-level 3-way merge: untouched-in-incoming (`stale[k] === base[k]`) keeps current[k]. */
function mergeObjectFields<T extends object>(base: T, current: T, stale: T): T {
  const out: Record<string, unknown> = { ...(current as Record<string, unknown>) }
  const b = base as Record<string, unknown>
  const c = current as Record<string, unknown>
  const s = stale as Record<string, unknown>
  const keys = new Set([...Object.keys(b), ...Object.keys(c), ...Object.keys(s)])
  for (const key of keys) {
    if (key === 'data' && isRecord(b[key]) && isRecord(c[key]) && isRecord(s[key])) {
      // Content-level 3-way merge: an incoming snapshot that rebuilt data with identical values
      // (e.g. {...oldDoc, title: 'x'}) must not revert concurrent teaching edits.
      const mergedData = mergeRecord3Way(b[key], c[key], s[key])
      if (JSON.stringify(mergedData) !== JSON.stringify(c[key])) out[key] = mergedData
      continue
    }
    if (s[key] === b[key]) continue // incoming did not touch this field: current wins
    if (!(key in s)) delete out[key]
    else out[key] = s[key]
  }
  return out as T
}

function mergeRecord3Way(
  base: Record<string, unknown>,
  current: Record<string, unknown>,
  stale: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...current }
  const keys = new Set([...Object.keys(base), ...Object.keys(current), ...Object.keys(stale)])
  for (const key of keys) {
    if (stale[key] === base[key]) continue
    if (!(key in stale)) delete out[key]
    else out[key] = stale[key]
  }
  return out
}

function edgeKey(e: NodeEdge): string {
  return `${e.from}\u0000${e.to}`
}

function mergeEdges(base: NodeEdge[], current: NodeEdge[], stale: NodeEdge[]): { edges: NodeEdge[]; preserved: number } {
  if (stale === base) return { edges: current, preserved: 0 }
  const baseKeys = new Set(base.map(edgeKey))
  const staleKeys = new Set(stale.map(edgeKey))
  const removed = new Set([...baseKeys].filter((k) => !staleKeys.has(k)))
  const added = stale.filter((e) => !baseKeys.has(edgeKey(e)))
  const out = current.filter((e) => !removed.has(edgeKey(e)))
  const present = new Set(out.map(edgeKey))
  let preserved = 0
  for (const e of added) {
    const k = edgeKey(e)
    if (present.has(k)) continue
    out.push(e)
    present.add(k)
  }
  for (const k of removed) if (!present.has(k)) preserved += 1
  return { edges: out, preserved }
}

function mergeById<T extends { id: string }>(
  base: Record<string, T> | undefined,
  current: Record<string, T> | undefined,
  stale: Record<string, T> | undefined,
  mergeOne: (b: T | undefined, c: T | undefined, s: T) => T,
): { map: Record<string, T>; preserved: string[] } {
  const b = base ?? {}
  const c = current ?? {}
  const s = stale ?? {}
  const out: Record<string, T> = { ...c }
  const preserved: string[] = []
  const ids = new Set([...Object.keys(b), ...Object.keys(s)])
  for (const id of ids) {
    const bv = b[id]
    const sv = s[id]
    const cv = c[id]
    if (sv === bv) continue // untouched by incoming
    if (!sv) {
      // incoming deleted it; only delete if current did not change it since base
      if (cv && cv === bv) delete out[id]
      else if (cv) preserved.push(id)
      continue
    }
    if (cv && cv !== bv) preserved.push(id)
    out[id] = mergeOne(bv, cv, sv)
  }
  return { map: out, preserved }
}

function mergeNode3(base: NodeRecord | undefined, current: NodeRecord | undefined, stale: NodeRecord): NodeRecord {
  if (!current) return stale
  if (!base) return stale
  if (current === base) return stale
  return mergeObjectFields(base, current, stale)
}

function mergeGoal3(base: GoalRecord | undefined, current: GoalRecord | undefined, stale: GoalRecord): GoalRecord {
  if (!current) return stale
  if (!base) return stale
  if (current === base) return stale
  return mergeObjectFields(base, current, stale)
}

function sessionScore(w: WorkSession): number {
  return Math.max(w.lastActiveAt ?? 0, w.createdAt ?? 0) + w.messages.length * 0.001 + w.runs * 0.000001
}

/**
 * Monotonic write stamp per WorkSession object written by the work manager. Timestamps are
 * millisecond-granular: startLoop's running patch often lands in the same millisecond as the
 * preceding appendMessage, so the score alone cannot tell the newer object from the older one.
 * The stamp lets mergeWorks keep the newer patch even when scores tie, and reject stale role
 * snapshots that still point at an older work object.
 */
const workWriteSeq = new WeakMap<WorkSession, number>()
let workWriteCounter = 0
/** Work ids deleted from the authoritative ledger; a stale role snapshot must not resurrect them. */
const deletedWorkIds = new Set<string>()

export function markWorkWrite<T extends WorkSession>(work: T): T {
  workWriteSeq.set(work, ++workWriteCounter)
  deletedWorkIds.delete(work.id)
  return work
}

export function markWorkDeleted(id: string): void {
  deletedWorkIds.add(id)
  if (deletedWorkIds.size > 500) {
    const oldest = deletedWorkIds.values().next().value
    if (oldest !== undefined) deletedWorkIds.delete(oldest)
  }
}

/**
 * Stamp a work-manager ledger update: unchanged sessions keep their identity (and old stamp),
 * changed/new session objects receive a fresh monotonic stamp, and removed ids become tombstones.
 */
export function markWorksUpdate(prevSessions: WorkSession[], nextSessions: WorkSession[]): WorkSession[] {
  const prevById = new Map(prevSessions.map((w) => [w.id, w]))
  const marked = nextSessions.map((w) => (prevById.get(w.id) === w ? w : markWorkWrite(w)))
  if (prevSessions.length) {
    const nextIds = new Set(marked.map((w) => w.id))
    for (const prev of prevSessions) if (!nextIds.has(prev.id)) markWorkDeleted(prev.id)
  }
  return marked
}

export function mergeWorks(current: WorkBucket | undefined, incoming: WorkBucket | undefined, base: WorkBucket | undefined): WorkBucket | undefined {
  if (incoming === base) return current
  if (!current) return incoming
  if (!incoming) return current
  const map = new Map<string, WorkSession>()
  for (const w of current.sessions) map.set(w.id, w)
  for (const w of incoming.sessions) {
    const prev = map.get(w.id)
    if (!prev) {
      if (deletedWorkIds.has(w.id)) continue
      map.set(w.id, w)
      continue
    }
    const incomingSeq = workWriteSeq.get(w) ?? 0
    const prevSeq = workWriteSeq.get(prev) ?? 0
    if (incomingSeq !== prevSeq) {
      if (incomingSeq > prevSeq) map.set(w.id, w)
      continue
    }
    if (sessionScore(w) > sessionScore(prev)) map.set(w.id, w)
  }
  // Respect explicit deletions in incoming (present in base, absent in incoming, unchanged in current)
  const incomingIds = new Set(incoming.sessions.map((w) => w.id))
  for (const bw of base?.sessions ?? []) {
    if (incomingIds.has(bw.id)) continue
    const cw = current.sessions.find((w) => w.id === bw.id)
    if (cw && cw === bw) map.delete(bw.id)
  }
  const sessions = [...map.values()].sort((a, b) => a.createdAt - b.createdAt)
  return sessions.length ? { sessions } : undefined
}

function mergeConversation3(
  base: Conversation | undefined,
  current: Conversation | undefined,
  stale: Conversation,
): Conversation {
  if (!current) return stale
  if (!base) return stale
  if (current === base) return stale
  const out: Record<string, unknown> = { ...(current as unknown as Record<string, unknown>) }
  const b = base as unknown as Record<string, unknown>
  const c = current as unknown as Record<string, unknown>
  const s = stale as unknown as Record<string, unknown>
  const keys = new Set([...Object.keys(b), ...Object.keys(c), ...Object.keys(s)])
  for (const key of keys) {
    if (key === 'works') continue
    if (s[key] === b[key]) continue
    if (!(key in s)) delete out[key]
    else out[key] = s[key]
  }
  const works = mergeWorks(current.works, stale.works, base.works)
  if (works) out.works = works
  else delete out.works
  return out as unknown as Conversation
}

function mergeConversations(
  base: Conversation[],
  current: Conversation[],
  stale: Conversation[],
): { conversations: Conversation[]; preserved: string[] } {
  if (stale === base) return { conversations: current, preserved: [] }
  const bMap = new Map(base.map((c) => [c.id, c]))
  const cMap = new Map(current.map((c) => [c.id, c]))
  const sMap = new Map(stale.map((c) => [c.id, c]))
  const preserved: string[] = []
  let changed = false
  const merged = current.map((c) => {
    const b = bMap.get(c.id)
    const s = sMap.get(c.id)
    if (!s) {
      // incoming lost a conversation that existed in base: delete only when current did not change it
      if (b && c === b) {
        changed = true
        return null
      }
      preserved.push(c.id)
      return c
    }
    if (s === b) return c
    if (c !== b) preserved.push(c.id)
    changed = true
    return mergeConversation3(b, c, s)
  }).filter((c): c is Conversation => c !== null)
  // Conversations added by incoming (not in base)
  for (const [id, s] of sMap) {
    if (!bMap.has(id) && !cMap.has(id)) {
      merged.push(s)
      changed = true
    }
  }
  // Keep original order where possible: incoming order may have moved a conversation; current order wins.
  return { conversations: changed ? merged : current, preserved }
}

/**
 * Merge an incoming store computed from an older base snapshot onto the current store.
 * Intentional changes (relative to base) are applied; everything concurrently changed in
 * current is preserved.
 */
export function rebaseStaleWrite(base: LearnStore, current: LearnStore, stale: LearnStore): RebaseResult {
  const out: Record<string, unknown> = { ...current }
  const b = base as unknown as Record<string, unknown>
  const c = current as unknown as Record<string, unknown>
  const s = stale as unknown as Record<string, unknown>
  const keys = new Set([...Object.keys(b), ...Object.keys(c), ...Object.keys(s)])

  const preservedNodes: string[] = []
  const preservedConvs: string[] = []
  let preservedEdges = 0

  for (const key of keys) {
    if (key === 'nodes') continue
    if (key === 'edges') continue
    if (key === 'conversations') continue
    if (s[key] === b[key]) continue // incoming untouched: keep current
    if (!(key in s)) delete out[key]
    else out[key] = s[key]
  }

  const nodeRes = mergeById(
    base.nodes as Record<string, NodeRecord>,
    current.nodes as Record<string, NodeRecord>,
    stale.nodes as Record<string, NodeRecord>,
    (bn, cn, sn) => mergeNode3(bn, cn, sn),
  )
  out.nodes = nodeRes.map
  preservedNodes.push(...nodeRes.preserved)

  const goalRes = mergeById(
    Object.fromEntries(base.goals.map((g) => [g.id, g])),
    Object.fromEntries(current.goals.map((g) => [g.id, g])),
    Object.fromEntries(stale.goals.map((g) => [g.id, g])),
    (bg, cg, sg) => mergeGoal3(bg, cg, sg),
  )
  if (stale.goals !== base.goals) {
    // Preserve current goal order, then append goals added by incoming.
    const seen = new Set(current.goals.map((g) => g.id))
    const goals = current.goals.map((g) => goalRes.map[g.id] ?? g)
    for (const g of Object.values(goalRes.map)) {
      if (!seen.has(g.id)) goals.push(g)
    }
    out.goals = goals
  }

  if (stale.edges !== base.edges) {
    const r = mergeEdges(base.edges, current.edges, stale.edges)
    out.edges = r.edges
    preservedEdges = r.preserved
  }

  if (stale.conversations !== base.conversations) {
    const r = mergeConversations(base.conversations, current.conversations, stale.conversations)
    out.conversations = r.conversations
    preservedConvs.push(...r.preserved)
  }

  return {
    store: out as unknown as LearnStore,
    preserved: { nodes: preservedNodes, edges: preservedEdges, conversations: preservedConvs },
  }
}

/** Per-hook revision ring: maps revision → snapshot to serve as the 3-way base. */
export class LearnStoreHistory {
  private seq = 0
  private map = new Map<number, LearnStore>()
  private readonly limit: number

  constructor(limit = 80) {
    this.limit = limit
  }

  /** Ensure the object has a revision; returns its current revision. */
  ensure(store: LearnStore): number {
    const existing = storeRevisionOf(store)
    if (existing !== undefined) return existing
    return this.next(store)
  }

  next(store: LearnStore): number {
    const rev = ++this.seq
    stampStoreRevision(store, rev)
    this.map.set(rev, store)
    if (this.map.size > this.limit) {
      const oldest = this.map.keys().next().value
      if (oldest !== undefined) this.map.delete(oldest)
    }
    return rev
  }

  get(rev: number | undefined): LearnStore | undefined {
    return rev === undefined ? undefined : this.map.get(rev)
  }

  currentRevision(): number {
    return this.seq
  }
}