/**
 * Memory (memory.* in the sandbox): belongs to the Agent entity only.
 *
 * Two scopes (constraints specified in requirements):
 * - `work`: working memory, belongs to one Agent and visible only within its current
 *   goal;
 * - `long`: long-term memory, belongs to one Agent but visible across all that Agent's
 *   goals.
 *
 * Memory is **never** stitched into the system prompt or any message. Keeping the
 * system prompt byte-unchanged is the precondition for prefix cache hits; more
 * fundamentally, the agent itself must decide when to reach for memory — it has to
 * first recall 'I have memory'. This file only provides read/write, and writes 'when
 * to glance at memory' into the prompt.
 *
 * Memory is isolated by Agent entity: roles use the role id (tutor / dispatcher …),
 * one copy per entity. There is no public memory, and work sessions no longer get
 * separate memory; work is dispatched by the role, memory lives at the role layer
 * only.
 */
import type { LearnStore, MemoryItem, MemoryStore, MemoryType, PersonalMemory } from './types'
import type { MemoryOps } from '../agent/sandbox/types'

/* ---------- Caps ---------- */

export const MEMORY_CONTENT_MAX = 4_000
export const MEMORY_TITLE_MAX = 120
export const MEMORY_KEYS_MAX = 12
export const MEMORY_KEY_MAX = 32
/** Working-memory cap for one agent in one goal */
export const MEMORY_WORK_MAX = 200
/** Long-term memory cap for one Agent entity */
export const MEMORY_LONG_MAX = 300

/** Legacy data has no Agent dimension: historical working memory first falls to the tutor, entries not lost */
export const LEGACY_MEMORY_AGENT = 'tutor'
/** Ownership for legacy public-memory migration: merged into the tutor's long-term memory, kept readable */
export const LEGACY_PUBLIC_MEMORY_AGENT = 'tutor'
/** Default agent when the UI creates a memory (the main speaker the user is facing now) */
export const DEFAULT_MEMORY_AGENT = 'tutor'

/* ---------- Read ---------- */

export const emptyPersonalMemory = (): PersonalMemory => ({ long: [], work: {} })
export const emptyMemoryStore = (): MemoryStore => ({ personal: {} })

export const memoryStoreOf = (store: LearnStore): MemoryStore => store.memory ?? emptyMemoryStore()

/** One Agent entity's memory; empty shell when none, not written back to store */
export const personalMemoryOf = (store: LearnStore, agentId: string): PersonalMemory =>
  memoryStoreOf(store).personal[agentId] ?? emptyPersonalMemory()

export const longMemories = (store: LearnStore, agentId: string = DEFAULT_MEMORY_AGENT): MemoryItem[] =>
  personalMemoryOf(store, agentId).long

export const workMemories = (
  store: LearnStore,
  goalId: string,
  agentId: string = DEFAULT_MEMORY_AGENT,
): MemoryItem[] => personalMemoryOf(store, agentId).work[goalId] ?? []

/** All entries of one scope (shared by list page and api.list) */
export function memoriesOf(
  store: LearnStore,
  type: MemoryType,
  goalId?: string | null,
  agentId: string = DEFAULT_MEMORY_AGENT,
): MemoryItem[] {
  if (type === 'long') return longMemories(store, agentId)
  return goalId ? workMemories(store, goalId, agentId) : []
}

/** Find one by uuid, along with its scope and ownership */
export function findMemory(
  store: LearnStore,
  uuid: string,
): { item: MemoryItem; agentId: string; goalId: string | null } | null {
  const m = memoryStoreOf(store)
  for (const [agentId, personal] of Object.entries(m.personal)) {
    const long = personal.long.find((x) => x.uuid === uuid)
    if (long) return { item: long, agentId, goalId: null }
    for (const [goalId, list] of Object.entries(personal.work)) {
      const hit = list.find((x) => x.uuid === uuid)
      if (hit) return { item: hit, agentId, goalId }
    }
  }
  return null
}

/* ---------- Normalize ---------- */

export function normalizeKeys(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,;\n]/) : []
  const out: string[] = []
  for (const item of list) {
    if (typeof item !== 'string') continue
    const key = item.trim().slice(0, MEMORY_KEY_MAX)
    if (!key || out.includes(key)) continue
    out.push(key)
    if (out.length >= MEMORY_KEYS_MAX) break
  }
  return out
}

export function normalizeTitle(raw: unknown, content: string): string {
  const title = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, MEMORY_TITLE_MAX) : ''
  if (title) return title
  const firstLine = content.split('\n').find((line) => line.trim()) ?? ''
  return firstLine.trim().slice(0, MEMORY_TITLE_MAX) || 'Untitled memo'
}

export const normalizeContent = (raw: unknown): string =>
  typeof raw === 'string' ? raw.trim().slice(0, MEMORY_CONTENT_MAX) : ''

export function normalizeMemoryItem(raw: unknown, fallbackType: MemoryType): MemoryItem | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const legacy = typeof r.text === 'string'
  const content = normalizeContent(legacy ? r.text : r.content)
  if (!content) return null
  const uuid = typeof r.uuid === 'string' && r.uuid ? r.uuid : typeof r.id === 'string' && r.id ? r.id : ''
  if (!uuid) return null
  const type = r.type === 'long' || r.type === 'work' ? r.type : fallbackType
  const keys = normalizeKeys(legacy && typeof r.key === 'string' ? [r.key] : r.keys)
  const createAt =
    typeof r.createAt === 'number' ? r.createAt : typeof r.createdAt === 'number' ? r.createdAt : Date.now()
  const updateAt =
    typeof r.updateAt === 'number' ? r.updateAt : typeof r.updatedAt === 'number' ? r.updatedAt : createAt
  return {
    uuid,
    keys,
    title: normalizeTitle(legacy ? r.key : r.title, content),
    content,
    createAt,
    updateAt,
    type,
  }
}

export function normalizeMemoryList(raw: unknown, fallbackType: MemoryType, limit: number): MemoryItem[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: MemoryItem[] = []
  for (const item of raw) {
    const one = normalizeMemoryItem(item, fallbackType)
    if (!one || seen.has(one.uuid)) continue
    seen.add(one.uuid)
    out.push(one)
  }
  out.sort((a, b) => b.updateAt - a.updateAt)
  return out.slice(0, limit)
}

/**
 * Whole-store normalization: working memory whose goal is gone goes along with it.
 *
 * Three legacy shapes are compatible:
 * - `{ long, work }` (earlier version): long -> tutor's long-term memory, work ->
 *   tutor's working memory;
 * - `{ public, personal }` (previous version): `public` merged into the tutor's
 *   long-term memory (public memory retired);
 * - previous version's `minds` (goal id -> MindEntry[]) -> tutor's working memory.
 */
export function normalizeMemoryStore(
  raw: unknown,
  legacyMinds: unknown,
  goalIds: Set<string>,
): MemoryStore {
  const out: MemoryStore = emptyMemoryStore()
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>

  // Public memory retired: legacy entries must not be lost; all merged into the tutor's long-term memory.
  const legacyPublic = normalizeMemoryList(src.public, 'long', MEMORY_LONG_MAX)
  if (!legacyPublic.length && Array.isArray(src.long)) {
    legacyPublic.push(...normalizeMemoryList(src.long, 'long', MEMORY_LONG_MAX))
  }

  const rawPersonal = (src.personal && typeof src.personal === 'object' ? src.personal : {}) as Record<string, unknown>
  for (const [agentId, value] of Object.entries(rawPersonal)) {
    if (!agentId || !value || typeof value !== 'object') continue
    const p = value as Record<string, unknown>
    const personal = emptyPersonalMemory()
    personal.long = normalizeMemoryList(p.long, 'long', MEMORY_LONG_MAX)
    const rawWork = (p.work && typeof p.work === 'object' ? p.work : {}) as Record<string, unknown>
    for (const [goalId, list] of Object.entries(rawWork)) {
      if (!goalIds.has(goalId)) continue
      const items = normalizeMemoryList(list, 'work', MEMORY_WORK_MAX)
      if (items.length) personal.work[goalId] = items
    }
    if (personal.long.length || Object.keys(personal.work).length) out.personal[agentId] = personal
  }

  // Legacy shape: work (goal -> entries) assigned under the tutor
  const legacyWork = (src.work && typeof src.work === 'object' ? src.work : {}) as Record<string, unknown>
  const legacy = (legacyMinds && typeof legacyMinds === 'object' ? legacyMinds : {}) as Record<string, unknown>
  const tutor = out.personal[LEGACY_MEMORY_AGENT] ?? emptyPersonalMemory()
  for (const [goalId, list] of Object.entries(legacyWork)) {
    if (!goalIds.has(goalId) || tutor.work[goalId]) continue
    const items = normalizeMemoryList(list, 'work', MEMORY_WORK_MAX)
    if (items.length) tutor.work[goalId] = items
  }
  for (const [goalId, list] of Object.entries(legacy)) {
    if (!goalIds.has(goalId) || tutor.work[goalId]) continue
    const items = normalizeMemoryList(list, 'work', MEMORY_WORK_MAX)
    if (items.length) tutor.work[goalId] = items
  }
  if (legacyPublic.length) {
    const byId = new Map(tutor.long.map((item) => [item.uuid, item]))
    for (const item of legacyPublic) byId.set(item.uuid, { ...item, type: 'long' })
    tutor.long = [...byId.values()].sort((a, b) => b.updateAt - a.updateAt).slice(0, MEMORY_LONG_MAX)
  }
  if (tutor.long.length || Object.keys(tutor.work).length) out.personal[LEGACY_MEMORY_AGENT] = tutor
  return out
}

/* ---------- Write ---------- */

export interface MemoryInput {
  type: MemoryType
  /** Agent entity id the memory belongs to */
  agentId?: string | null
  /** Owning goal of working memory; ignored for long-term memory */
  goalId?: string | null
  title?: string
  keys?: unknown
  content: string
}

export interface MemoryPatch {
  type?: MemoryType
  /** Owning Agent when changing to another memory; omit to keep original ownership */
  agentId?: string | null
  /** Owning goal when changing to working memory */
  goalId?: string | null
  title?: string
  keys?: unknown
  content?: string
}

function withPersonal(store: LearnStore, agentId: string, next: PersonalMemory): LearnStore {
  const m = memoryStoreOf(store)
  return { ...store, memory: { ...m, personal: { ...m.personal, [agentId]: next } } }
}

function withoutItem(store: LearnStore, uuid: string): LearnStore {
  const m = memoryStoreOf(store)
  const personal: Record<string, PersonalMemory> = {}
  for (const [agentId, p] of Object.entries(m.personal)) {
    const long = p.long.filter((x) => x.uuid !== uuid)
    const work: Record<string, MemoryItem[]> = {}
    for (const [goalId, list] of Object.entries(p.work)) {
      const kept = list.filter((x) => x.uuid !== uuid)
      if (kept.length) work[goalId] = kept
    }
    if (long.length || Object.keys(work).length) personal[agentId] = { long, work }
  }
  return { ...store, memory: { personal } }
}

function withItem(store: LearnStore, item: MemoryItem, agentId: string, goalId: string | null): LearnStore {
  const m = memoryStoreOf(store)
  const personal = m.personal[agentId] ?? emptyPersonalMemory()
  if (item.type === 'long') {
    const long = [item, ...personal.long.filter((x) => x.uuid !== item.uuid)].slice(0, MEMORY_LONG_MAX)
    return withPersonal(store, agentId, { ...personal, long })
  }
  if (!goalId) return store
  const list = [item, ...(personal.work[goalId] ?? []).filter((x) => x.uuid !== item.uuid)].slice(0, MEMORY_WORK_MAX)
  return withPersonal(store, agentId, { ...personal, work: { ...personal.work, [goalId]: list } })
}

export function createMemory(store: LearnStore, input: MemoryInput, uuid?: string): LearnStore {
  const content = normalizeContent(input.content)
  if (!content) return store
  const type = input.type
  const agentId = (input.agentId || '').trim()
  const goalId = input.goalId ?? null
  if (!agentId) return store
  if (type === 'work' && !goalId) return store
  const now = Date.now()
  const item: MemoryItem = {
    uuid: uuid || crypto.randomUUID(),
    keys: normalizeKeys(input.keys),
    title: normalizeTitle(input.title, content),
    content,
    createAt: now,
    updateAt: now,
    type,
  }
  return withItem(store, item, agentId, goalId)
}

export function updateMemory(store: LearnStore, uuid: string, patch: MemoryPatch): LearnStore {
  const hit = findMemory(store, uuid)
  if (!hit) return store
  const prev = hit.item
  const type = patch.type ?? prev.type
  const content = patch.content === undefined ? prev.content : normalizeContent(patch.content)
  if (!content) return store
  const agentId = (patch.agentId || hit.agentId || '').trim()
  const goalId = type === 'work' ? (patch.goalId ?? hit.goalId) : null
  if (!agentId) return store
  if (type === 'work' && !goalId) return store
  const next: MemoryItem = {
    ...prev,
    type,
    title: patch.title === undefined ? (content === prev.content ? prev.title : normalizeTitle(prev.title, content)) : normalizeTitle(patch.title, content),
    keys: patch.keys === undefined ? prev.keys : normalizeKeys(patch.keys),
    content,
    updateAt: Date.now(),
  }
  return withItem(withoutItem(store, uuid), next, agentId, goalId)
}

export function deleteMemory(store: LearnStore, uuid: string): LearnStore {
  if (!findMemory(store, uuid)) return store
  return withoutItem(store, uuid)
}

/** Clear one goal's working memory; pass agentId to clear only that agent, omit to clear all agents */
export function clearWorkMemories(store: LearnStore, goalId: string, agentId?: string): LearnStore {
  const m = memoryStoreOf(store)
  const personal: Record<string, PersonalMemory> = {}
  let changed = false
  for (const [aid, p] of Object.entries(m.personal)) {
    if (agentId && aid !== agentId) {
      personal[aid] = p
      continue
    }
    if (!(p.work[goalId] ?? []).length) {
      personal[aid] = p
      continue
    }
    const work = { ...p.work }
    delete work[goalId]
    personal[aid] = { ...p, work }
    changed = true
  }
  return changed ? { ...store, memory: { ...m, personal } } : store
}

/* ---------- Shape shown to the model ---------- */

const stamp = (ts: number): string => new Date(ts).toISOString().slice(0, 16).replace('T', ' ')
const EXCERPT = 120

export function memoryView(m: MemoryItem, full: boolean): Record<string, unknown> {
  return {
    uuid: m.uuid,
    type: m.type,
    title: m.title,
    ...(m.keys.length ? { keys: m.keys } : {}),
    ...(full
      ? { content: m.content }
      : { excerpt: m.content.length > EXCERPT ? m.content.slice(0, EXCERPT) + '…' : m.content }),
    chars: m.content.length,
    createAt: stamp(m.createAt),
    updateAt: stamp(m.updateAt),
  }
}

/* ---------- The sandbox group ---------- */

export interface MemoryDeps {
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
  /** This turn's conversation goal: working-memory read/write is bounded by it */
  goalId: () => string
  /** Current Agent entity id: memory belongs to it only */
  agentId: () => string
}

export function createMemoryOps(deps: MemoryDeps): MemoryOps {
  const goal = (): string => deps.goalId()
  const agent = (): string => deps.agentId()

  const visible = (uuid: string): { item: MemoryItem; goalId: string | null } | null => {
    const hit = findMemory(deps.getLatest(), uuid)
    if (!hit) return null
    if (hit.agentId !== agent()) return null
    if (hit.item.type === 'long') return { item: hit.item, goalId: null }
    return hit.goalId === goal() ? { item: hit.item, goalId: hit.goalId } : null
  }

  return {
    list: (query) => {
      const q = (query ?? {}) as Record<string, unknown>
      const type = q.type === 'long' || q.type === 'work' ? q.type : undefined
      const store = deps.getLatest()
      const long = type && type !== 'long' ? [] : longMemories(store, agent())
      const work = type && type !== 'work' ? [] : workMemories(store, goal(), agent())
      const items = [...long, ...work].sort((a, b) => b.updateAt - a.updateAt)
      return {
        count: items.length,
        long: long.length,
        work: work.length,
        agentId: agent(),
        note:
          items.length === 0
            ? 'No memories yet. This Agent\'s cross-goal memories use type:"long"; notes and to-dos for the current goal use type:"work".'
            : 'Memories do not appear in context automatically; use api.memory.get(uuid) to read the full entry when needed. Memories belong only to this Agent entity.',
        items: items.map((m) => memoryView(m, false)),
      }
    },

    get: (uuid) => {
      if (!uuid) return { error: 'Provide a uuid; see api.memory.list() for available memories' }
      const hit = visible(uuid)
      if (!hit) return { error: 'No such memory (uuid does not match, or it belongs to another Agent / goal): ' + uuid + '. Verify with api.memory.list().' }
      return memoryView(hit.item, true)
    },

    create: (payload) => {
      const p = (payload ?? {}) as Record<string, unknown>
      const content = normalizeContent(p.content)
      if (!content) {
        return {
          error:
            'api.memory.create needs content. Call api.memory.create({ type, title, keys?, content }). ' +
            'type must be "long" (this Agent, cross-goal) or "work" (this Agent, current goal).',
        }
      }
      const type: MemoryType = p.type === 'long' ? 'long' : 'work'
      const goalId = goal()
      if (type === 'work' && !goalId) return { error: 'The current session has no owning goal; there is nowhere to store a work memory. Use type:"long" for cross-goal memories' }
      const store = createMemory(
        deps.getLatest(),
        {
          type,
          agentId: agent(),
          goalId,
          title: typeof p.title === 'string' ? p.title : undefined,
          keys: p.keys,
          content,
        },
        typeof p.uuid === 'string' && p.uuid ? p.uuid : undefined,
      )
      deps.set(store)
      const m = memoryStoreOf(deps.getLatest())
      const count =
        type === 'long'
          ? (m.personal[agent()]?.long.length ?? 0)
          : (m.personal[agent()]?.work[goalId]?.length ?? 0)
      return {
        ok: true,
        type,
        agentId: agent(),
        count,
        note:
          type === 'long'
            ? 'Saved as this Agent\'s long-term memory (visible across all of this Agent\'s goals; deletion requires explicit confirmation). Total: ' + count + '.'
            : 'Saved as this Agent\'s work memory for the current goal (visible only to this Agent in the current goal). Total: ' + count + '.',
      }
    },

    update: (uuid, patch) => {
      if (!uuid) return { error: 'Provide the uuid of the memory to update' }
      if (!visible(uuid)) return { error: 'No such memory: ' + uuid + '. Verify with api.memory.list().' }
      const p = (patch ?? {}) as Record<string, unknown>
      const type = p.type === 'long' || p.type === 'work' ? p.type : undefined
      const next = updateMemory(deps.getLatest(), uuid, {
        ...(type ? { type } : {}),
        ...(typeof p.title === 'string' ? { title: p.title } : {}),
        ...(p.keys !== undefined ? { keys: p.keys } : {}),
        ...(typeof p.content === 'string' ? { content: p.content } : {}),
        agentId: agent(),
        goalId: goal(),
      })
      if (next === deps.getLatest()) return { error: 'Nothing to update (the body must not be empty)' }
      deps.set(next)
      return { ok: true, uuid, note: 'Updated.' }
    },

    remove: (uuid, opts) => {
      if (!uuid) return { error: 'Provide the uuid of the memory to delete' }
      const hit = findMemory(deps.getLatest(), uuid)
      const allowed = hit && hit.agentId === agent() && (hit.item.type === 'long' || hit.goalId === goal())
      if (!hit || !allowed) {
        return { error: 'No such memory: ' + uuid + '. Verify with api.memory.list().' }
      }
      if (hit.item.type === 'long' && !(opts && opts.confirm === true)) {
        return {
          error:
            'Long-term memory is the cross-goal ledger and must not be deleted casually. To confirm deletion, call again: ' +
            'api.memory.delete(' + JSON.stringify(uuid) + ', { confirm: true })',
        }
      }
      deps.set(deleteMemory(deps.getLatest(), uuid))
      return { ok: true, deleted: uuid, type: hit.item.type, agentId: hit.agentId }
    },
  }
}
