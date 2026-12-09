/**
 * 响应式 VFS → LearnStore 同步（Phase 3B-2b：全部经 V4 selectors / storeOps）。
 *
 * 物理文件变化按「节点 uuid + 类型」反哺内存图：超级文档 / 笔记 / 试卷都各自是一等节点，
 * 不再写回任何嵌套数组。旧 `docs/...` 路径继续识别（迁移期磁盘仍是旧布局）。
 */
import type { LearnStore } from '../learn/types'
import { vfsBus } from './bus'
import type { FileChangeEvent } from './types'
import { normalizeRelativePath } from './registry'
import { getAllNodes, getChildren, getNodeOfKind, getParent } from '../learn/v4/selectors'
import {
  createNodeInStore,
  deleteNodeInStore,
  patchNodeDataInStore,
  updateNodeInStore,
} from '../learn/v4/storeOps'
import type { NodeRecord } from '../learn/v4/types'
import { applyGraph, graphOf } from '../learn/v4/storeGraph'
import { GOALS_DIR, nodeFileId } from '../learn/v4/paths'

export type StoreSyncListener = (updater: (prev: LearnStore) => LearnStore) => void

let activeStoreListener: StoreSyncListener | null = null

export function registerStoreSyncListener(listener: StoreSyncListener | null): () => void {
  activeStoreListener = listener
  return () => {
    if (activeStoreListener === listener) activeStoreListener = null
  }
}

export function dispatchStoreUpdate(updater: (prev: LearnStore) => LearnStore): void {
  activeStoreListener?.(updater)
}

const parse = <T>(raw: string): T | null => {
  try { return JSON.parse(raw) as T } catch { return null }
}

/** 把文件事件同步进图；识别不了的一律原样返回。 */
export function syncVfsEventToStore(event: FileChangeEvent, store: LearnStore): LearnStore {
  const norm = normalizeRelativePath(event.relativePath || event.path)
  if (!norm || norm.endsWith('chat.json')) return store

  // 1. 超级文档：docs/.../superdocs/:name.html
  const sdoc = norm.match(/(?:^|\/)docs\/(.+)\/superdocs\/([^/]+)\.html$/i)
  if (sdoc) {
    const host = findNodeByPathOrDir(store, sdoc[1])
    if (!host) return store
    const name = decodeURIComponent(sdoc[2])
    const existing = getChildren(store, host.id, 'superdoc').find((d) => d.title.toLowerCase() === name.toLowerCase())
    if (event.action === 'delete') {
      if (!existing) return store
      const r = deleteNodeInStore(store, existing.id)
      return r.ok ? r.store : store
    }
    const html = typeof event.content === 'string' ? event.content : ''
    if (existing) {
      const r = updateNodeInStore(store, existing.id, { data: { html } })
      return r.ok ? r.store : store
    }
    const made = createNodeInStore(store, { kind: 'superdoc', goalId: host.goalId, parentId: host.id, title: name, data: { html } })
    return made.ok ? made.store : store
  }

  // 2. 试卷：docs/.../exams/:examId.json 或 exams/:id.json
  const nodeExam = norm.match(/(?:^|\/)docs\/(.+)\/exams\/([^/]+)\.json$/i)
  const rootExam = !nodeExam ? norm.match(/^exams\/([^/]+)\.json$/i) : null
  if (nodeExam || rootExam) {
    const examId = (nodeExam ? nodeExam[2] : rootExam![1]).replace(/\.json$/i, '')
    if (event.action === 'delete') {
      const r = deleteNodeInStore(store, examId)
      return r.ok ? r.store : store
    }
    const parsed = parse<Record<string, unknown>>(typeof event.content === 'string' ? event.content : JSON.stringify(event.data))
    if (!parsed) return store
    const host = nodeExam ? findNodeByPathOrDir(store, nodeExam[1]) : undefined
    const data = {
      examKind: (parsed.kind as never) ?? 'quiz',
      level: (parsed.level as never) ?? 'easy',
      minutes: typeof parsed.minutes === 'number' ? parsed.minutes : 15,
      questions: Array.isArray(parsed.questions) ? parsed.questions : [],
      attempts: Array.isArray(parsed.attempts) ? parsed.attempts : [],
    }
    const existing = getNodeOfKind(store, (parsed.id as string) || examId, 'exam')
    if (existing) {
      const r = patchNodeDataInStore(store, existing.id, 'exam', { ...existing.data, ...data })
      return r.ok ? r.store : store
    }
    const made = createNodeInStore(store, {
      kind: 'exam',
      id: examId,
      goalId: (parsed.goalId as string) || host?.goalId || (store.activeGoalId ?? ''),
      title: (parsed.title as string) || '试卷',
      createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now(),
      ...(host ? { parentId: host.id } : {}),
      data,
    })
    if (made.ok) return made.store
    // 旧盘试卷可能缺 options 等新校验要求的字段：VFS 是数据回灌，不拦历史格式，
    // 直接按原样落进 V4 图，由读取侧容错。
    const base = graphOf(store)
    const goalId = (parsed.goalId as string) || host?.goalId || (store.activeGoalId ?? '')
    const at = typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now()
    const rec: NodeRecord<'exam'> = {
      id: examId,
      goalId,
      kind: 'exam',
      title: (parsed.title as string) || '试卷',
      createdAt: at,
      updatedAt: at,
      data,
    }
    return applyGraph(store, {
      ...base,
      nodes: { ...base.nodes, [examId]: rec },
      edges: host ? [...base.edges, { from: host.id, to: examId, createdAt: at }] : base.edges,
    })
  }

  // 3. 笔记：docs/.../:title.notes/:name.md
  const note = norm.match(/(?:^|\/)docs\/(.+)\.notes\/([^/]+)\.md$/i)
  if (note) {
    const host = findNodeByPathOrDir(store, note[1])
    if (!host) return store
    const name = decodeURIComponent(note[2])
    const existing = getChildren(store, host.id, 'note').find((n) => n.title.toLowerCase() === name.toLowerCase())
    if (event.action === 'delete') {
      if (!existing) return store
      const r = deleteNodeInStore(store, existing.id)
      return r.ok ? r.store : store
    }
    const content = typeof event.content === 'string' ? event.content : ''
    if (existing) {
      const r = updateNodeInStore(store, existing.id, { data: { ...existing.data, content } })
      return r.ok ? r.store : store
    }
    const made = createNodeInStore(store, { kind: 'note', goalId: host.goalId, parentId: host.id, title: name, data: { content } })
    return made.ok ? made.store : store
  }

  // 4. 教学文档：docs/.../:title.md
  const doc = norm.match(/(?:^|\/)docs\/(.+)\/([^/]+)\.md$/i) || norm.match(/^docs\/([^/]+)\.md$/i)
  if (doc) {
    const rel = norm.slice('docs/'.length, -3)
    if (!rel.endsWith('.outline') && !rel.includes('.notes')) {
      const target = findNodeByPathOrDir(store, rel)
      if (target?.kind === 'doc') {
        const content = typeof event.content === 'string' ? event.content : ''
        const r = updateNodeInStore(store, target.id, { data: { ...target.data, teaching: content } })
        return r.ok ? r.store : store
      }
    }
  }

  // 5. 大纲：docs/.../:title.outline.json
  const outlineMatch = norm.match(/(?:^|\/)docs\/(.+)\.outline\.json$/i)
  if (outlineMatch) {
    const target = findNodeByPathOrDir(store, outlineMatch[1])
    if (target?.kind === 'doc') {
      const raw = parse<Record<string, unknown>>(typeof event.content === 'string' ? event.content : JSON.stringify(event.data))
      if (raw) {
        const existing = getChildren(store, target.id, 'outline')[0]
        const data = { intro: raw.intro ?? '', children: Array.isArray(raw.children) ? raw.children : [], ...(typeof raw.guide === 'string' ? { guide: raw.guide } : {}) }
        if (existing) {
          const r = updateNodeInStore(store, existing.id, { data })
          return r.ok ? r.store : store
        }
        const made = createNodeInStore(store, { kind: 'outline', goalId: target.goalId, parentId: target.id, title: '大纲', data })
        return made.ok ? made.store : store
      }
    }
  }

  // 6. 元数据：docs/.../:title.meta.json
  const meta = norm.match(/(?:^|\/)docs\/(.+)\.meta\.json$/i)
  if (meta) {
    const target = findNodeByPathOrDir(store, meta[1])
    if (target?.kind === 'doc') {
      const parsed = parse<Record<string, unknown>>(typeof event.content === 'string' ? event.content : JSON.stringify(event.data))
      if (parsed) {
        const patch = {
          ...target.data,
          ...(typeof parsed.description === 'string' ? { description: parsed.description } : {}),
          ...(parsed.status === 'mastered' || parsed.status === 'learning' ? { status: parsed.status as 'mastered' | 'learning' } : {}),
        }
        const r = patchNodeDataInStore(store, target.id, 'doc', patch)
        return r.ok ? r.store : store
      }
    }
  }

  return store
}

/** 按 uuid、V4 路径或标题末段查找文档节点（同步事件定位用）。 */
export function findNodeByPathOrDir(store: LearnStore, pathOrDir: string): NodeRecord<'doc'> | undefined {
  const clean = pathOrDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim()
  if (!clean) return undefined
  const byId = getNodeOfKind(store, clean, 'doc')
  if (byId) return byId
  for (const n of getAllNodes(store)) {
    if (n.kind !== 'doc') continue
    const nodeRel = `${GOALS_DIR}/${n.goalId}/nodes/${nodeFileId(n.id)}`
    const wsRel = `${GOALS_DIR}/${n.goalId}/workspaces/${nodeFileId(n.id)}`
    if (clean.includes(nodeRel) || clean.includes(wsRel)) return n as NodeRecord<'doc'>
  }
  const last = clean.split('/').pop()?.trim().toLowerCase()
  return last ? getAllNodes(store).find((n): n is NodeRecord<'doc'> => n.kind === 'doc' && n.title.toLowerCase() === last) : undefined
}

/** 宿主被删后可判断一个超级文档是否仍挂得上。 */
export function hostOf(store: LearnStore, id: string): NodeRecord | undefined {
  return getParent(store, id)
}

let syncInitialized = false

export interface VfsSyncStats {
  totalEvents: number
  totalBatches: number
  coalescedCount: number
  lastBatchSize: number
  lastBatchMs: number
}

const vfsStats: VfsSyncStats = { totalEvents: 0, totalBatches: 0, coalescedCount: 0, lastBatchSize: 0, lastBatchMs: 0 }

export function getVfsSyncStats(): Readonly<VfsSyncStats> {
  return vfsStats
}

let pendingEvents: FileChangeEvent[] = []
let batchRafId: number | null = null
let batchTimerId: ReturnType<typeof setTimeout> | null = null

function flushPendingVfsEvents(): void {
  batchRafId = null
  batchTimerId = null
  if (!pendingEvents.length) return
  const events = pendingEvents
  pendingEvents = []
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
  vfsStats.totalEvents += events.length
  vfsStats.totalBatches += 1
  vfsStats.lastBatchSize = events.length
  if (events.length > 1) vfsStats.coalescedCount += events.length - 1
  dispatchStoreUpdate((prev) => {
    let curr = prev
    for (const evt of events) curr = syncVfsEventToStore(evt, curr)
    return curr
  })
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now()
  vfsStats.lastBatchMs = t1 - t0
}

export function flushVfsStoreSync(): void {
  if (batchRafId !== null && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(batchRafId)
  if (batchTimerId !== null) clearTimeout(batchTimerId)
  flushPendingVfsEvents()
}

export function queueVfsStoreEvent(event: FileChangeEvent): void {
  pendingEvents.push(event)
  if (batchRafId !== null || batchTimerId !== null) return
  if (typeof requestAnimationFrame !== 'undefined') batchRafId = requestAnimationFrame(flushPendingVfsEvents)
  else batchTimerId = setTimeout(flushPendingVfsEvents, 16)
}

export function initVfsStoreSync(): () => void {
  if (syncInitialized) return () => {}
  syncInitialized = true
  return vfsBus.subscribeAll((event) => queueVfsStoreEvent(event))
}
