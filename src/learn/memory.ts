/**
 * 记忆（沙箱里的 memory.*）：只属于 Agent 实体。
 *
 * 两条作用域（需求明确的约束）：
 * - `work`：工作记忆，只属于某个 Agent，并且只在它当前目标里可见；
 * - `long`：长期记忆，只属于某个 Agent，但对这个 Agent 的所有目标可见。
 *
 * 记忆**绝不**被拼进系统提示词或任何消息。系统提示词一字不变是前缀缓存命中的前提；
 * 更根本的是，记忆该由 agent 自己决定何时取用——它得先想起「我有记忆」这件事。
 * 这里只提供读写，并把「什么时候该看一眼记忆」写进提示词。
 *
 * 记忆按 Agent 实体隔离：role 用 role id（tutor / dispatcher …），每个实体一份。
 * 没有公共记忆，也不再给 work 会话单独发记忆；work 由 role 派发，记忆只在 role 层。
 */
import type { LearnStore, MemoryItem, MemoryStore, MemoryType, PersonalMemory } from './types'
import type { MemoryOps } from '../agent/sandbox/types'

/* ---------- 上限 ---------- */

export const MEMORY_CONTENT_MAX = 4_000
export const MEMORY_TITLE_MAX = 120
export const MEMORY_KEYS_MAX = 12
export const MEMORY_KEY_MAX = 32
/** 一个 agent 在一个目标里的工作记忆上限 */
export const MEMORY_WORK_MAX = 200
/** 一个 Agent 实体的长期记忆上限 */
export const MEMORY_LONG_MAX = 300

/** 旧数据没有 Agent 维度：历史上的工作记忆先归到导师，不丢条目 */
export const LEGACY_MEMORY_AGENT = 'tutor'
/** 旧公共记忆迁移的归属：并进导师的长期记忆，保持可读 */
export const LEGACY_PUBLIC_MEMORY_AGENT = 'tutor'
/** UI 新建记忆时的缺省 agent（用户此刻面对的主讲） */
export const DEFAULT_MEMORY_AGENT = 'tutor'

/* ---------- 读 ---------- */

export const emptyPersonalMemory = (): PersonalMemory => ({ long: [], work: {} })
export const emptyMemoryStore = (): MemoryStore => ({ personal: {} })

export const memoryStoreOf = (store: LearnStore): MemoryStore => store.memory ?? emptyMemoryStore()

/** 某个 Agent 实体的记忆；没有就回空壳，不写回 store */
export const personalMemoryOf = (store: LearnStore, agentId: string): PersonalMemory =>
  memoryStoreOf(store).personal[agentId] ?? emptyPersonalMemory()

export const longMemories = (store: LearnStore, agentId: string = DEFAULT_MEMORY_AGENT): MemoryItem[] =>
  personalMemoryOf(store, agentId).long

export const workMemories = (
  store: LearnStore,
  goalId: string,
  agentId: string = DEFAULT_MEMORY_AGENT,
): MemoryItem[] => personalMemoryOf(store, agentId).work[goalId] ?? []

/** 某个作用域的全部条目（列表页与 api.list 共用） */
export function memoriesOf(
  store: LearnStore,
  type: MemoryType,
  goalId?: string | null,
  agentId: string = DEFAULT_MEMORY_AGENT,
): MemoryItem[] {
  if (type === 'long') return longMemories(store, agentId)
  return goalId ? workMemories(store, goalId, agentId) : []
}

/** 按 uuid 找一条，连同它的作用域与归属 */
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

/* ---------- 规整 ---------- */

export function normalizeKeys(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,，、;；\n]/) : []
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
  return firstLine.trim().slice(0, MEMORY_TITLE_MAX) || '未命名记忆'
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
 * 整库归一化：目标没了的工作记忆跟着丢。
 *
 * 兼容三种旧形状：
 * - `{ long, work }`（更早版本）：long → 导师的长期记忆，work → 导师的工作记忆；
 * - `{ public, personal }`（上一版）：`public` 并进导师的长期记忆（公共记忆已退役）；
 * - 上一版的 `minds`（目标 id → MindEntry[]）→ 导师的工作记忆。
 */
export function normalizeMemoryStore(
  raw: unknown,
  legacyMinds: unknown,
  goalIds: Set<string>,
): MemoryStore {
  const out: MemoryStore = emptyMemoryStore()
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>

  // 公共记忆退役：旧条目不能丢，全部并进导师的长期记忆。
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

  // 旧形状：work（目标 → 条目）归到导师名下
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

/* ---------- 写 ---------- */

export interface MemoryInput {
  type: MemoryType
  /** 记忆归属的 Agent 实体 id */
  agentId?: string | null
  /** 工作记忆的归属目标；长期记忆忽略 */
  goalId?: string | null
  title?: string
  keys?: unknown
  content: string
}

export interface MemoryPatch {
  type?: MemoryType
  /** 改成另一条记忆时的归属 Agent；不写保留原归属 */
  agentId?: string | null
  /** 改成工作记忆时的归属目标 */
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

/** 清空一个目标的工作记忆；给 agentId 只清那一个 agent，不给清所有 agent */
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

/* ---------- 给模型看的形状 ---------- */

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

/* ---------- 沙箱那一组 ---------- */

export interface MemoryDeps {
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
  /** 这一轮会话的目标：工作记忆的读写都按它划界 */
  goalId: () => string
  /** 当前 Agent 实体 id：记忆只属于它 */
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
            ? '还没有记忆。这个 Agent 自己的跨目标记忆用 type:"long"；当前目标的过程与待办用 type:"work"。'
            : '记忆不会自动出现在上下文里；需要时用 api.memory.get(uuid) 读全文。记忆只属于当前 Agent 实体。',
        items: items.map((m) => memoryView(m, false)),
      }
    },

    get: (uuid) => {
      if (!uuid) return { error: '要给出 uuid；先用 api.memory.list() 看有哪些记忆' }
      const hit = visible(uuid)
      if (!hit) return { error: '没有这条记忆（uuid 对不上，或者它属于别的 Agent / 目标）：' + uuid + '。用 api.memory.list() 核对。' }
      return memoryView(hit.item, true)
    },

    create: (payload) => {
      const p = (payload ?? {}) as Record<string, unknown>
      const content = normalizeContent(p.content)
      if (!content) {
        return {
          error:
            'api.memory.create 需要 content。写成 api.memory.create({ type, title, keys?, content })。' +
            'type 只能是 "long"（本 Agent 跨目标）或 "work"（本 Agent 当前目标）。',
        }
      }
      const type: MemoryType = p.type === 'long' ? 'long' : 'work'
      const goalId = goal()
      if (type === 'work' && !goalId) return { error: '当前会话没有所属目标，工作记忆无处可放；跨目标请用 type:"long"' }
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
            ? '已记为本 Agent 的长期记忆（本 Agent 所有目标可见，删除要显式确认）。共 ' + count + ' 条。'
            : '已记为本 Agent 在当前目标的工作记忆（只有本 Agent 在当前目标读得到）。共 ' + count + ' 条。',
      }
    },

    update: (uuid, patch) => {
      if (!uuid) return { error: '要给出要更新的 uuid' }
      if (!visible(uuid)) return { error: '没有这条记忆：' + uuid + '。用 api.memory.list() 核对。' }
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
      if (next === deps.getLatest()) return { error: '没有可更新的内容（正文不能为空）' }
      deps.set(next)
      return { ok: true, uuid, note: '已更新。' }
    },

    remove: (uuid, opts) => {
      if (!uuid) return { error: '要给出要删除的 uuid' }
      const hit = findMemory(deps.getLatest(), uuid)
      const allowed = hit && hit.agentId === agent() && (hit.item.type === 'long' || hit.goalId === goal())
      if (!hit || !allowed) {
        return { error: '没有这条记忆：' + uuid + '。用 api.memory.list() 核对。' }
      }
      if (hit.item.type === 'long' && !(opts && opts.confirm === true)) {
        return {
          error:
            '长期记忆是跨目标的底账，不能随手删。确认要删就再调一次：' +
            'api.memory.delete(' + JSON.stringify(uuid) + ', { confirm: true })',
        }
      }
      deps.set(deleteMemory(deps.getLatest(), uuid))
      return { ok: true, deleted: uuid, type: hit.item.type, agentId: hit.agentId }
    },
  }
}
