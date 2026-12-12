/**
 * V4 磁盘适配层——读写 `goals/{goalId}/`，不碰内存 Store 形状。
 *
 * 读：`hydrateV4Goals` 读节点与 manifest，再叠目标级附属文件（chat / mind / method /
 * workflow / static manifest / tmp），经 `applyV4SliceToStore` 落成现有 LearnStore。
 * 写：`storeToV4Slice` → `diffPersistOps`（一个节点一个文件、目标一份 manifest），
 * 附属文件按目标固定路径写；全局界面状态仍在用户根 `state.json`（不含标题目录）。
 */

import type { LearnStore } from '../types'
import { normalizeLearnStore } from '../store/normalize'
import { emptyLearnStore } from '../store/empty'
import { buildState } from '../store/stateFile'
import { listDir, readJson, removePath, scheduleCommit, userRel, writeJson, writeText } from '../../lib/storage'
import { applyGraph, graphOf } from './storeGraph'
import { hydrateV4Goals, diffPersistOps, type PersistOp } from './persist'
import { goalSidecarTexts, mergeGoalSidecars, readGoalSidecars } from './sidecars'
import { migrateLegacyNodeLinksInStore } from '../../lib/migration/legacyNodeLinks'

const STATE_FILE = 'state.json'

export interface V4DiskLoaded {
  store: LearnStore
  hasData: boolean
}

/** V4 读盘是否已经接过手（save 只看这一条，不再回落到 V3 摊平） */
let active = false
let prevSlice: ReturnType<typeof graphOf> | null = null
let prevSidecars = new Map<string, string>()
let pending: LearnStore | null = null

/** state.json 里的旧 id（o: 大纲等）按迁移留痕换成新 id */
export function remapState(raw: Record<string, unknown>, maps: Record<string, Record<string, string>>): Record<string, unknown> {
  const all = Object.assign({}, ...Object.values(maps)) as Record<string, string>
  if (!Object.keys(all).length) return raw
  const pairs = Object.entries(all).sort((a, b) => b[0].length - a[0].length)
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      let out = v
      for (const [oldId, newId] of pairs) out = out.split(oldId).join(newId)
      return out
    }
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') {
      const o: Record<string, unknown> = {}
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        const key = walk(k)
        o[typeof key === 'string' ? key : k] = walk(x)
      }
      return o
    }
    return v
  }
  return walk(raw) as Record<string, unknown>
}

/** 只取界面状态字段；节点 / 目标 / 分池由 V4 切片提供 */
function applyState(store: LearnStore, raw: Record<string, unknown>): LearnStore {
  const keys = [
    'activeGoalId',
    'activeNodeId',
    'activeConversationId',
    'docArea',
    'drafts',
    'docScroll',
    'localFiles',
    'favorites',
    'favGroups',
    'agentTabs',
    'agentActiveTab',
    'videos',
    'schedule',
  ] as const
  const next: Record<string, unknown> = { ...store }
  for (const k of keys) if (raw[k] !== undefined) next[k] = raw[k]
  if (raw.workflows && typeof raw.workflows === 'object') next.workflows = { ...(store.workflows ?? {}), ...(raw.workflows as object) }
  if (raw.memory && typeof raw.memory === 'object') {
    const long = (raw.memory as { long?: unknown[] }).long
    next.memory = { ...(store.memory ?? { long: [], work: {} }), ...(long?.length ? { long } : {}) }
  }
  return next as unknown as LearnStore
}

export async function hydrateV4Disk(uid: string): Promise<V4DiskLoaded | null> {
  const storage = {
    listDir: (rel: string) => listDir(userRel(uid, rel)),
    readJson: <T,>(rel: string) => readJson<T>(userRel(uid, rel)),
  }
  const slice = await hydrateV4Goals(storage)
  const state = (await readJson<Record<string, unknown>>(userRel(uid, STATE_FILE))) ?? {}
  const base = emptyLearnStore()
  let store = applyGraph(base, slice)
  store = applyState(store, remapState(state, slice.legacyIdMap ?? {}))
  for (const goal of slice.goals) {
    store = mergeGoalSidecars(store, goal.id, await readGoalSidecars(storage, goal.id))
  }
  const normalized = normalizeLearnStore(store) ?? store
  const migrated = migrateLegacyNodeLinksInStore(normalized)
  active = true
  prevSlice = slice
  prevSidecars = sidecarMap(migrated)
  pending = null
  return { store: migrated, hasData: true }
}

function sidecarMap(store: LearnStore): Map<string, string> {
  const map = new Map<string, string>()
  for (const goal of store.goals) for (const [rel, text] of goalSidecarTexts(store, goal.id)) map.set(rel, text)
  return map
}

interface Plan {
  nodeWrites: PersistOp[]
  removes: string[]
  sidecars: Map<string, string>
  state: Record<string, unknown>
}

function planOf(store: LearnStore): Plan {
  const next = graphOf(store)
  const { writes, removes } = diffPersistOps(prevSlice, next)
  return { nodeWrites: writes, removes, sidecars: sidecarMap(store), state: buildState(store) }
}

/** 写计划 → storage 的 commit 操作（同步版与异步版共用一份清单） */
function planOps(uid: string, plan: Plan): Array<{
  rel: string
  kind?: 'json'
  data?: unknown
  remove?: boolean
}> {
  const stale = [...prevSidecars.keys()].filter(
    (rel) => !plan.sidecars.has(rel) && !plan.removes.some((dir) => rel.startsWith(`${dir}/`)),
  )
  return [
    ...plan.nodeWrites.map((op) => ({ rel: userRel(uid, op.rel), kind: 'json' as const, data: op.json })),
    ...[...plan.sidecars].map(([rel, text]) => ({ rel: userRel(uid, rel), data: text })),
    ...stale.map((rel) => ({ rel: userRel(uid, rel), remove: true })),
    ...plan.removes.map((rel) => ({ rel: userRel(uid, rel), remove: true })),
    { rel: userRel(uid, STATE_FILE), kind: 'json' as const, data: plan.state },
  ]
}

function commitPlan(plan: Plan): void {
  prevSidecars = plan.sidecars
  prevSlice = pending ? graphOf(pending) : prevSlice
}

/** 排一次落盘；真正写盘时再从 pending 现摊（防抖期间多次 set 只写最后一份） */
export function saveV4Disk(uid: string, store: LearnStore): void {
  if (!active) return
  pending = store
  scheduleCommit(`v4:${uid}`, {
    run: async () => {
      const plan = planOf(pending ?? store)
      const ops = planOps(uid, plan)
      const writes = ops.filter((o) => !o.remove && 'data' in o)
      const removes = ops.filter((o) => o.remove)
      await Promise.all([
        ...writes.map((o) =>
          o.kind === 'json' ? writeJson(o.rel as string, o.data) : writeText(o.rel as string, o.data as string),
        ),
        ...removes.map((o) => removePath(o.rel as string)),
      ])
      commitPlan(plan)
    },
    runSync: () => planOps(uid, planOf(pending ?? store)),
  })
}

export function isV4DiskActive(): boolean {
  return active
}


