/**
 * 数据中转站（relay）：放"跨调用 / 跨 agent 交接"的中转数据。
 *
 * 为什么存在：agent 经常要处理很长、很大的中间结果（整篇笔记、一批搜索结果、一份长推导），
 * 自己却不需要把全文读回上下文——读回来就是每轮都塞进窗口，又贵又挤。约定是：写进去、按 name 引用。
 *
 * 与旧 tmp 的区别（这是一次语义重构，不是改名）：
 * 1. 作用域是**目标级**：同一目标下的角色、多个 work、不同 agent 共用一张台子，按 name 交接；
 * 2. **没有存活时间**：条目一直留到被覆盖或删除，不再有 TTL 与过期清扫；
 * 3. 每条数据是一个对象 `{ name, description, tags, data, logs }`：
 *    - description / tags 由 agent 写，用于"不读 data 也能挑对条目"；
 *    - logs 由本模块自动维护，每条含时间 / 操作 / 操作者，写入时额外带一条快照；
 * 4. 读也记日志，但同一操作者短时间内重复读同一批字段会合并计数，不反复落盘。
 *
 * 边界：本模块只认目标级 book（goalId → name → record），不关心节点；目标删除时由调用方剪枝。
 */
import type {
  LearnStore,
  RelayActor,
  RelayBook,
  RelayField,
  RelayLogEntry,
  RelayRecord,
  RelaySnapshot,
  RelayStore,
} from '../learn/types'
import { isRecord } from './guards'

/** 单条 data 的字符上限；超过请写 @files 并只在中转站放路径 */
export const RELAY_DATA_MAX_CHARS = 200_000
/** 单个目标的中转条目上限，防止把中转站当数据库 */
export const RELAY_RECORD_LIMIT = 200
/** 一次 list 返回的上限：条目可能很多，别把上下文打爆 */
export const RELAY_LIST_LIMIT = 100
/** 每条记录保留的日志条数（环形，最新在后） */
export const RELAY_LOG_LIMIT = 30
/** 快照序列化上限：写入大对象时只留长度，不留值 */
export const RELAY_SNAPSHOT_MAX_CHARS = 1_200
/** description 上限 */
export const RELAY_DESCRIPTION_MAX_CHARS = 2_000
/** tags 数量与单个长度上限 */
export const RELAY_TAG_LIMIT = 8
export const RELAY_TAG_MAX_CHARS = 32
/** name 长度上限 */
export const RELAY_NAME_MAX_CHARS = 64
/** 同一操作者连续读同一批字段的合并窗口 */
export const RELAY_READ_COALESCE_MS = 120_000

/** 带错误码的中转站错误：沙箱按 code 生成回执，模型能据此自我修正 */
export class RelayError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.code = code
    this.name = 'RelayError'
  }
}

/** 序列化字符数；不可序列化（函数 / symbol / 循环引用）返回 -1 */
export function relaySizeOf(value: unknown): number {
  try {
    const json = JSON.stringify(value)
    if (json === undefined) return value === undefined ? 0 : -1
    return json.length
  } catch {
    return -1
  }
}

/** 深度比较（只用于可 JSON 序列化的数据） */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

const sameActor = (a: RelayActor, b: RelayActor): boolean => a.kind === b.kind && a.id === b.id

const sameFields = (a: readonly RelayField[], b: readonly RelayField[]): boolean =>
  a.length === b.length && a.every((f, i) => f === b[i])

/** name：非空、≤64、不含换行与控制字符（它是 book 的键，也是日志里的引用） */
export function normalizeRelayName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (!name) throw new RelayError('RELAY_NAME_REQUIRED', 'Name must not be empty: it identifies this relay entry')
  if (name.length > RELAY_NAME_MAX_CHARS) {
    throw new RelayError('RELAY_NAME_TOO_LONG', `Name too long (${name.length} chars, limit ${RELAY_NAME_MAX_CHARS})`)
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(name)) throw new RelayError('RELAY_NAME_INVALID', 'Name must not contain line breaks or control characters')
  return name
}

/** description：可省略；给了就必须是字符串且不超长 */
export function normalizeRelayDescription(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'string') throw new RelayError('RELAY_DESCRIPTION_INVALID', 'description must be a string')
  const text = raw.trim()
  if (text.length > RELAY_DESCRIPTION_MAX_CHARS) {
    throw new RelayError(
      'RELAY_DESCRIPTION_TOO_LONG',
      `Description too long (${text.length} chars, limit ${RELAY_DESCRIPTION_MAX_CHARS}); keep it to bullet points, put the body in data`,
    )
  }
  return text
}

/** tags：可省略；去重、去空，数量与长度都设上限 */
export function normalizeRelayTags(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) return undefined
  if (!Array.isArray(raw)) throw new RelayError('RELAY_TAGS_INVALID', 'tags must be a string array')
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') throw new RelayError('RELAY_TAGS_INVALID', 'tags must be a string array')
    const tag = item.trim()
    if (!tag) continue
    if (tag.length > RELAY_TAG_MAX_CHARS) {
      throw new RelayError('RELAY_TAG_TOO_LONG', `Tag too long (${tag.length} chars, limit ${RELAY_TAG_MAX_CHARS})`)
    }
    if (!out.includes(tag)) out.push(tag)
  }
  if (out.length > RELAY_TAG_LIMIT) {
    throw new RelayError('RELAY_TAGS_TOO_MANY', `At most ${RELAY_TAG_LIMIT} tags (received ${out.length})`)
  }
  return out
}

/** data：必须可 JSON 序列化，且不超上限；返回字符数 */
export function normalizeRelayData(raw: unknown): number {
  const chars = relaySizeOf(raw)
  if (chars < 0) throw new RelayError('RELAY_DATA_NOT_SERIALIZABLE', 'data must be JSON-serializable (no functions / circular references)')
  if (chars > RELAY_DATA_MAX_CHARS) {
    throw new RelayError(
      'RELAY_DATA_TOO_LARGE',
      `data too large (${chars} chars, limit ${RELAY_DATA_MAX_CHARS}); write it to @files with api.files.write, keep only the path and summary in the relay`,
    )
  }
  return chars
}

/** 写入快照：字段值一起序列化，超过上限就只留长度 */
function snapshotOf(fields: RelayField[], values: Partial<Record<RelayField, unknown>>): RelaySnapshot {
  const chars = relaySizeOf(values)
  if (chars > RELAY_SNAPSHOT_MAX_CHARS || chars < 0) return { fields, values: {}, chars: Math.max(chars, 0), truncated: true }
  return { fields, values: structuredClone(values), chars }
}

export interface RelayListFilter {
  tag?: string
  q?: string
  limit?: number
}

export interface RelayListItem {
  name: string
  description: string
  tags: string[]
  /** data 的字符数，用来判断该不该整条读回来 */
  chars: number
  revision: number
  updatedAt: number
  logCount: number
}

/**
 * 一个目标的中转站视图。每条记录按不可变约定整体替换；任何真实变更都通过 onChange 冒泡出去持久化。
 *
 * 读也会写日志（用户要求 logs 覆盖 description/tags/data 的读写），所以读路径同样可能触发 onChange；
 * 为了不把每次 get 都变成一次落盘，同一操作者对同一批字段的连续读会被合并成计数。
 */
export class RelayBookVars {
  readonly goalId: string
  private records: RelayBook
  private readonly actor: RelayActor
  private readonly now: () => number
  private readonly newId: () => string
  private readonly onChange: ((next: RelayBook) => void) | undefined

  constructor(opts: {
    goalId?: string
    records?: RelayBook
    actor?: RelayActor
    now?: () => number
    newId?: () => string
    onChange?: (next: RelayBook) => void
  }) {
    this.goalId = opts.goalId ?? ''
    // 复制一层表：绝不原地改 store 里被快照共享的对象
    this.records = { ...(opts.records ?? {}) }
    this.actor = opts.actor ?? { kind: 'host', id: 'host' }
    this.now = opts.now ?? (() => Date.now())
    this.newId = opts.newId ?? (() => crypto.randomUUID())
    this.onChange = opts.onChange
  }

  names(): string[] {
    return Object.keys(this.records)
  }

  has(name: string): boolean {
    return !!this.records[name]
  }

  /** 只看不读：不记日志、不触发持久化（给 has / 回执校验用） */
  peek(rawName: unknown): RelayRecord | undefined {
    const name = typeof rawName === 'string' ? rawName.trim() : ''
    return name ? this.records[name] : undefined
  }

  /** 读整条记录（description / tags / data），并记一条读日志 */
  get(rawName: unknown): RelayRecord | undefined {
    const name = normalizeRelayName(rawName)
    return this.touchRead(name, ['description', 'tags', 'data'])
  }

  /** 只读一个字段：避免为了看一眼 description 把 200k 的 data 拖回上下文 */
  readField(rawName: unknown, field: RelayField): { record: RelayRecord; value: unknown } | undefined {
    const name = normalizeRelayName(rawName)
    const record = this.touchRead(name, [field])
    if (!record) return undefined
    return { record, value: field === 'description' ? record.description : field === 'tags' ? record.tags : record.data }
  }

  /** 列表只回元数据，不回 data */
  list(filter: RelayListFilter = {}): RelayListItem[] {
    const tag = filter.tag?.trim()
    const q = filter.q?.trim().toLowerCase()
    const limit = Math.min(Math.max(1, Math.floor(filter.limit ?? RELAY_LIST_LIMIT)), RELAY_LIST_LIMIT)
    return Object.values(this.records)
      .filter((record) => {
        if (tag && !record.tags.includes(tag)) return false
        if (!q) return true
        return (
          record.name.toLowerCase().includes(q) ||
          record.description.toLowerCase().includes(q) ||
          record.tags.some((t) => t.toLowerCase().includes(q))
        )
      })
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit)
      .map((record) => ({
        name: record.name,
        description: record.description,
        tags: record.tags,
        chars: relaySizeOf(record.data),
        revision: record.revision,
        updatedAt: record.updatedAt,
        logCount: record.logs.length,
      }))
  }

  logs(rawName: unknown, limit?: number): RelayLogEntry[] | undefined {
    const name = normalizeRelayName(rawName)
    const record = this.records[name]
    if (!record) return undefined
    const n = Math.min(Math.max(1, Math.floor(limit ?? RELAY_LOG_LIMIT)), RELAY_LOG_LIMIT)
    return record.logs.slice(-n)
  }

  /** 新建或整条覆盖：data 必填；description / tags 省略时沿用旧值（新建则空） */
  put(input: { name: unknown; description?: unknown; tags?: unknown; data: unknown }): {
    record: RelayRecord
    created: boolean
    chars: number
  } {
    const name = normalizeRelayName(input.name)
    const description = normalizeRelayDescription(input.description)
    const tags = normalizeRelayTags(input.tags)
    const chars = normalizeRelayData(input.data)
    const prev = this.records[name]
    if (!prev && Object.keys(this.records).length >= RELAY_RECORD_LIMIT) {
      throw new RelayError(
        'RELAY_FULL',
        `Relay is full (limit ${RELAY_RECORD_LIMIT}); remove entries you no longer need with api.relay.remove, or write large content into @files`,
      )
    }
    const now = this.now()
    const written: RelayField[] = ['data']
    const values: Partial<Record<RelayField, unknown>> = { data: input.data }
    if (description !== undefined) {
      written.push('description')
      values.description = description
    }
    if (tags !== undefined) {
      written.push('tags')
      values.tags = tags
    }
    const record: RelayRecord = {
      name,
      description: description ?? prev?.description ?? '',
      tags: tags ?? prev?.tags ?? [],
      data: structuredClone(input.data),
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
      revision: (prev?.revision ?? 0) + 1,
      logs: [],
    }
    const logged = this.withLog(record, prev ? 'update' : 'create', written, snapshotOf(written, values), prev?.logs)
    this.commit(name, logged)
    return { record: logged, created: !prev, chars }
  }

  /** 局部更新：只写给出且真的变了的字段；无变化不落盘、不记日志 */
  update(patch: { name: unknown; description?: unknown; tags?: unknown; data?: unknown }): {
    record: RelayRecord
    changed: RelayField[]
  } {
    const name = normalizeRelayName(patch.name)
    const prev = this.records[name]
    if (!prev) throw new RelayError('RELAY_NOT_FOUND', `No record "${name}" in the relay; use api.relay.put to create one`)
    const description = normalizeRelayDescription(patch.description)
    const tags = normalizeRelayTags(patch.tags)
    const hasData = patch.data !== undefined
    if (hasData) normalizeRelayData(patch.data)

    const changed: RelayField[] = []
    const values: Partial<Record<RelayField, unknown>> = {}
    if (hasData && !sameValue(prev.data, patch.data)) {
      changed.push('data')
      values.data = patch.data
    }
    if (description !== undefined && description !== prev.description) {
      changed.push('description')
      values.description = description
    }
    if (tags !== undefined && !sameValue(tags, prev.tags)) {
      changed.push('tags')
      values.tags = tags
    }
    if (!changed.length) return { record: prev, changed }

    const record: RelayRecord = {
      ...prev,
      description: description ?? prev.description,
      tags: tags ?? prev.tags,
      data: hasData ? structuredClone(patch.data) : prev.data,
      updatedAt: this.now(),
      revision: prev.revision + 1,
      logs: [],
    }
    const logged = this.withLog(record, 'update', changed, snapshotOf(changed, values), prev.logs)
    this.commit(name, logged)
    return { record: logged, changed }
  }

  remove(rawName: unknown): boolean {
    const name = normalizeRelayName(rawName)
    if (!this.records[name]) return false
    const next = { ...this.records }
    delete next[name]
    this.records = next
    this.onChange?.({ ...next })
    return true
  }

  /** 读日志入口：合并窗口内的重复读只计数，不追加、不落盘 */
  private touchRead(name: string, fields: RelayField[]): RelayRecord | undefined {
    const record = this.records[name]
    if (!record) return undefined
    const last = record.logs[record.logs.length - 1]
    if (
      last &&
      last.op === 'read' &&
      sameActor(last.actor, this.actor) &&
      sameFields(last.fields, fields) &&
      this.now() - last.at < RELAY_READ_COALESCE_MS
    ) {
      return record
    }
    const logged = this.withLog(record, 'read', fields)
    this.commit(name, logged)
    return logged
  }

  /** 新记录携带旧日志（写日志时把 prev.logs 传进来）；日志环形保留 */
  private withLog(
    record: RelayRecord,
    op: RelayLogEntry['op'],
    fields: RelayField[],
    snapshot?: RelaySnapshot,
    prevLogs?: RelayLogEntry[],
  ): RelayRecord {
    const entry: RelayLogEntry = { id: this.newId(), at: this.now(), op, actor: { ...this.actor }, fields: [...fields] }
    if (snapshot) entry.snapshot = snapshot
    const logs = [...(prevLogs ?? record.logs), entry].slice(-RELAY_LOG_LIMIT)
    return { ...record, logs }
  }

  private commit(name: string, record: RelayRecord): void {
    this.records = { ...this.records, [name]: record }
    this.onChange?.({ ...this.records })
  }
}

/** 取某个目标的中转表；没有就是空表（不写回） */
export function relayBookOf(store: LearnStore, goalId: string): RelayBook {
  return store.relay?.[goalId] ?? {}
}

/** 写回某个目标的中转表（空表时删掉该目标键，保持 store 干净） */
export function withRelayBook(store: LearnStore, goalId: string, book: RelayBook): LearnStore {
  const relay: RelayStore = { ...(store.relay ?? {}) }
  if (Object.keys(book).length) relay[goalId] = book
  else delete relay[goalId]
  return { ...store, relay }
}

/** 丢掉已不存在目标的中转表（导入 / 剪枝时用） */
export function pruneRelayToGoals(relay: RelayStore | undefined, goalIds: Set<string>): RelayStore {
  const out: RelayStore = {}
  for (const [goalId, book] of Object.entries(relay ?? {})) {
    if (goalIds.has(goalId) && Object.keys(book).length) out[goalId] = book
  }
  return out
}

/** 合并两个中转表：同目标同 name 时后到者覆盖（导入包时以包内为准） */
export function mergeRelayStores(
  base: RelayStore | undefined,
  incoming: RelayStore | undefined,
  goalIds: Set<string>,
): RelayStore {
  const out: RelayStore = { ...(base ?? {}) }
  for (const [goalId, book] of Object.entries(incoming ?? {})) {
    if (!goalIds.has(goalId)) continue
    out[goalId] = { ...(out[goalId] ?? {}), ...book }
  }
  return pruneRelayToGoals(out, goalIds)
}

/** 规范化持久化读回的 book：坏记录整条丢弃，不让一条脏数据沉掉整份 */
export function normalizeRelayBook(raw: unknown): RelayBook {
  if (!isRecord(raw)) return {}
  const out: RelayBook = {}
  for (const [name, value] of Object.entries(raw)) {
    if (!name.trim() || !isRecord(value)) continue
    const description = typeof value.description === 'string' ? value.description : ''
    const tags = Array.isArray(value.tags) ? value.tags.filter((t): t is string => typeof t === 'string') : []
    const logs = Array.isArray(value.logs) ? value.logs.filter(isRelayLog) : []
    const createdAt = Number(value.createdAt)
    const updatedAt = Number(value.updatedAt)
    const revision = Number(value.revision)
    out[name] = {
      name,
      description,
      tags,
      data: value.data,
      createdAt: Number.isFinite(createdAt) ? createdAt : 0,
      updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
      revision: Number.isFinite(revision) && revision > 0 ? revision : 0,
      logs: logs.slice(-RELAY_LOG_LIMIT),
    }
  }
  return out
}

function isRelayLog(raw: unknown): raw is RelayLogEntry {
  if (!isRecord(raw)) return false
  if (typeof raw.at !== 'number' || typeof raw.op !== 'string') return false
  const actor = raw.actor
  if (!isRecord(actor) || typeof actor.kind !== 'string' || typeof actor.id !== 'string') return false
  return Array.isArray(raw.fields)
}

/** 规范化整份 store 里的 relay 字段 */
export function normalizeRelayStore(raw: unknown): RelayStore {
  if (!isRecord(raw)) return {}
  const out: RelayStore = {}
  for (const [goalId, book] of Object.entries(raw)) {
    if (!goalId.trim()) continue
    const normalized = normalizeRelayBook(book)
    if (Object.keys(normalized).length) out[goalId] = normalized
  }
  return out
}

/** 记录里出现过的全部 tag（设置页 / 调试用，按出现次数排序） */
export function relayTagsOf(book: RelayBook): string[] {
  const counts = new Map<string, number>()
  for (const record of Object.values(book)) {
    for (const tag of record.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([tag]) => tag)
}