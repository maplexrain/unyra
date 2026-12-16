/**
 * Reactive VFS → LearnStore sync (Phase 3B-2b: all through V4 selectors / storeOps).
 *
 * Physical file changes feed back into the in-memory graph by 'node uuid + type': superdocs /
 * notes / exams are each first-class nodes, no longer written back to any nested array. Legacy
 * `docs/...` paths stay recognized (the disk is still on the old layout during migration).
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

/** Sync a file event into the graph; unrecognized events are returned unchanged. */
export function syncVfsEventToStore(event: FileChangeEvent, store: LearnStore): LearnStore {
  const norm = normalizeRelativePath(event.relativePath || event.path)
  if (!norm || norm.endsWith('chat.json')) return store

  // 1. Superdoc: docs/.../superdocs/:name.html
  const sdoc = norm.match(/(?:^|\/)docs\/(.+)\/superdocs\/([^/]+)\.html$/i)
  if (sdoc) {
    const host = findNodeByPathOrDir(store, sdoc[1])
    if (!host) return store
    const name = decodeURIComponent(sdoc[2]).replace(/\.sdoc$/i, '')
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

  // 2. Exam: docs/.../exams/:examId.json or exams/:id.json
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
    // Legacy on-disk exams may lack fields the new validation requires, such as options: VFS is
    // a data backfill and does not block historical formats; it lands in the V4 graph as-is and
    // the read side tolerates it.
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

  // 3. Note nodes are removed: legacy docs/.../:title.notes/ directories no longer sync as nodes.

  // 4. Teaching document: docs/.../:title.md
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

  // 5. Legacy outline files (docs/.../:title.outline.json): outline nodes are removed, ignored.
  //    Section documents sync by their own .md, no longer through the outline layer.

  // 6. Metadata: docs/.../:title.meta.json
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

/** Find a doc node by uuid, V4 path, or last title segment (for locating sync events). */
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

/** After the host is deleted, tells whether a superdoc still has somewhere to attach. */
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
