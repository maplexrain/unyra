/**
 * The 'annotation ledger' in the goal knowledge base.
 *
 * The full data of every understand / note / mark lives in the `annotation` field of entries in
 * `store.knowledge[goalId]`; a node stores only the `data.annotationIds` id list. Deleting a node
 * then only clears sourceNodeId, while the knowledge itself remains (see v4/ops.deleteNode).
 *
 * This module is the only place allowed to convert between 'node annotations' and the knowledge
 * base:
 * - Read: backfill Annotation[] from the node index;
 * - Write: replace knowledge entries wholesale and sync the node index.
 */

import type {
  Annotation,
  AnnotationAnchor,
  AnnotationStyle,
  AnnotationTurn,
  Gloss,
  GoalKnowledgeItem,
  LearnStore,
} from './types'
import type { NodeRecord } from './v4/types'
import { glossBodyOf, newAnnotationId } from './annotationModel'
import { isRecord } from '../lib/guards'

const MAX_ANNOTATIONS_PER_NODE = 600


function text(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

function cleanAnchor(v: unknown): AnnotationAnchor | undefined {
  if (!isRecord(v) || typeof v.type !== 'string') return undefined
  const anchor = v as unknown as AnnotationAnchor
  if (anchor.type === 'doc' || anchor.type === 'web') {
    if (
      typeof anchor.start !== 'number' ||
      typeof anchor.end !== 'number' ||
      !Number.isFinite(anchor.start) ||
      !Number.isFinite(anchor.end) ||
      anchor.end <= anchor.start
    ) {
      return undefined
    }
    return anchor
  }
  if (anchor.type === 'browse') {
    if (
      typeof anchor.start !== 'number' ||
      typeof anchor.end !== 'number' ||
      !Number.isFinite(anchor.start) ||
      !Number.isFinite(anchor.end) ||
      anchor.end <= anchor.start ||
      typeof anchor.quote !== 'string'
    ) {
      return undefined
    }
    return anchor
  }
  if (anchor.type === 'pdf') {
    if (typeof anchor.pageNum !== 'number' || !Array.isArray(anchor.rects)) return undefined
    return anchor
  }
  if (anchor.type === 'term') {
    return typeof anchor.term === 'string' ? anchor : undefined
  }
  return undefined
}

/** Annotations from disk / legacy nodes / the agent all pass through here; bad entries are dropped so the graph does not break */
export function sanitizeAnnotationList(raw: unknown): Annotation[] {
  if (!Array.isArray(raw)) return []
  const out: Annotation[] = []
  for (const item of raw) {
    if (!isRecord(item)) continue
    const term = text(item.term).trim()
    if (!term) continue
    const id = text(item.id).trim()
    const kind = item.kind === 'note' ? 'note' : 'understand'
    const body = text(item.body)
    const occurrence = num(item.occurrence)
    const pageNum = num(item.pageNum)
    const createdAt = num(item.createdAt)
    const style = isRecord(item.style) ? (item.style as unknown as AnnotationStyle) : undefined
    const thread = Array.isArray(item.thread) ? (item.thread as AnnotationTurn[]) : undefined
    const rects = Array.isArray(item.rects) ? (item.rects as unknown as Annotation['rects']) : undefined
    const glosses = cleanGlosses(item.glosses)
    const primaryGlossId = text(item.primaryGlossId).trim()
    const firstGlossId = text(item.firstGlossId).trim()
    out.push({
      ...(id ? { id } : {}),
      term,
      body,
      ...(item.kind === 'note' ? { kind } : {}),
      ...(occurrence !== undefined ? { occurrence } : {}),
      ...(cleanAnchor(item.anchor) ? { anchor: cleanAnchor(item.anchor) } : {}),
      ...(pageNum !== undefined ? { pageNum } : {}),
      ...(rects ? { rects } : {}),
      ...(style ? { style } : {}),
      ...(thread ? { thread } : {}),
      ...(glosses.length ? { glosses } : {}),
      ...(primaryGlossId ? { primaryGlossId } : {}),
      ...(firstGlossId ? { firstGlossId } : {}),
      ...(item.global === true ? { global: true } : {}),
      ...(cleanAnchor(item.localAnchor) ? { localAnchor: cleanAnchor(item.localAnchor) } : {}),
      ...(createdAt !== undefined ? { createdAt } : {}),
    })
    if (out.length >= MAX_ANNOTATIONS_PER_NODE) break
  }
  return out
}

/** Clean the gloss list: entries with empty body are dropped; word/sentence and ai/manual take legal values */
function cleanGlosses(raw: unknown): Gloss[] {
  if (!Array.isArray(raw)) return []
  const out: Gloss[] = []
  for (const item of raw) {
    if (!isRecord(item)) continue
    const body = text(item.body)
    if (!body.trim()) continue
    const id = text(item.id).trim()
    const thread = Array.isArray(item.thread) ? (item.thread as AnnotationTurn[]) : undefined
    const createdAt = num(item.createdAt)
    out.push({
      ...(id ? { id } : {}),
      body,
      kind: item.kind === 'sentence' ? 'sentence' : 'word',
      source: item.source === 'manual' ? 'manual' : 'ai',
      ...(thread ? { thread } : {}),
      ...(createdAt !== undefined ? { createdAt } : {}),
    } as Gloss)
    if (out.length >= 40) break
  }
  return out
}

function annotationIdsOf(rec: { data: unknown } | undefined): string[] {
  const data = rec && isRecord(rec.data) ? rec.data : {}
  return Array.isArray(data.annotationIds)
    ? data.annotationIds.filter((id): id is string => typeof id === 'string' && !!id)
    : []
}

/** Knowledge-base entries carrying a full annotation (excluding legacy terms) */
export function knowledgeAnnotationItems(store: LearnStore, goalId: string): GoalKnowledgeItem[] {
  return (store.knowledge?.[goalId] ?? []).filter((item) => !!item.annotation)
}

/** One knowledge entry → render-ready Annotation (id is the node-index key) */
export function annotationOfKnowledgeItem(item: GoalKnowledgeItem): Annotation | undefined {
  if (!item.annotation) return undefined
  return { ...item.annotation, id: item.id }
}

/** Index knowledge entries by id once, reused by every node in the topology graph (do not scan the whole library per card) */
export function knowledgeAnnotationIndex(
  items: readonly GoalKnowledgeItem[] | undefined,
): Map<string, GoalKnowledgeItem> {
  const byId = new Map<string, GoalKnowledgeItem>()
  for (const item of items ?? []) if (item.annotation) byId.set(item.id, item)
  return byId
}

/** Backfill a node's annotations using the prebuilt knowledge index */
export function annotationsFromIndex(
  byId: ReadonlyMap<string, GoalKnowledgeItem>,
  ids: readonly string[],
): Annotation[] {
  if (!ids.length) return []
  const out: Annotation[] = []
  for (const id of ids) {
    const item = byId.get(id)
    if (!item) continue
    const annotation = annotationOfKnowledgeItem(item)
    if (annotation) out.push(annotation)
  }
  return out
}

/** Backfill by id from a knowledge entry array (graph operators hold a slice only, not the whole LearnStore) */
export function annotationsFromKnowledge(
  items: readonly GoalKnowledgeItem[] | undefined,
  ids: readonly string[],
): Annotation[] {
  if (!items?.length || !ids.length) return []
  return annotationsFromIndex(knowledgeAnnotationIndex(items), ids)
}

/** One node's annotations, backfilled in node-index order */
export function annotationsOfNode(store: LearnStore, nodeId: string): Annotation[] {
  const rec = store.nodes[nodeId]
  if (!rec) return []
  return annotationsFromKnowledge(store.knowledge?.[rec.goalId], annotationIdsOf(rec))
}

/** Minimal state that can hold the annotation ledger: both a full LearnStore and a V4 graph slice satisfy it */
interface AnnotationGraph {
  nodes: Record<string, NodeRecord>
  knowledge?: Record<string, GoalKnowledgeItem[]>
}

/**
 * Replace a node's annotation index and knowledge entries wholesale.
 *
 * - Legacy 'annotation entries' belonging to this node are all removed and rebuilt from next;
 * - Legacy shared terms without annotation are left alone;
 * - After a node is deleted sourceNodeId is empty, but the knowledge entry is kept and must not be deleted here.
 */
export function replaceNodeAnnotations<T extends AnnotationGraph>(
  store: T,
  nodeId: string,
  next: Annotation[],
): T {
  const rec = store.nodes[nodeId]
  if (!rec) return store
  const now = Date.now()
  const bucket = store.knowledge?.[rec.goalId] ?? []
  const input = sanitizeAnnotationList(next)
  const existingById = new Map(bucket.map((item) => [item.id, item] as const))
  const ids: string[] = []
  const created: GoalKnowledgeItem[] = []

  for (const raw of input) {
    const id = raw.id?.trim() || newAnnotationId()
    if (ids.includes(id)) continue
    const annotation: Annotation = { ...raw, id }
    const prev = existingById.get(id)
    ids.push(id)
    created.push({
      id,
      term: annotation.term,
      // Gloss-library summary uses the gloss actually displayed here (global → primary gloss, local → current gloss)
      summary: glossBodyOf(annotation).trim() || 'Highlight',
      sourceNodeId: rec.id,
      sourceTitle: rec.title,
      createdAt: prev?.createdAt ?? annotation.createdAt ?? now,
      updatedAt: now,
      annotation,
    })
  }

  const kept = bucket.filter((item) => {
    // This node's own annotation entries (including terms derived by node:term before migration) are replaced wholesale
    if (item.sourceNodeId === rec.id && (item.annotation || item.id.startsWith(`${rec.id}:`))) {
      return false
    }
    // Legacy entries with the same id (possibly orphans left after node deletion) are overwritten by the new entry
    return !ids.includes(item.id)
  })
  const nextBucket = [...kept, ...created]

  const knowledge = { ...(store.knowledge ?? {}) }
  if (nextBucket.length) knowledge[rec.goalId] = nextBucket
  else delete knowledge[rec.goalId]

  const node = {
    ...rec,
    data: { ...(isRecord(rec.data) ? rec.data : {}), annotationIds: ids },
    updatedAt: now,
  } as NodeRecord

  /*
   * `knowledge` is always an object, never undefined: a graph slice's knowledge table is read
   * unconditionally (`Object.entries(slice.knowledge)`, `slice.knowledge[goalId]`) all over v4, so
   * emitting `knowledge: undefined` here used to blow up the very next commit with "Cannot convert
   * undefined or null to object". An emptied table is `{}`; applyGraph projects it back to undefined.
   */
  return {
    ...store,
    nodes: { ...store.nodes, [nodeId]: node },
    knowledge,
  } as T
}

/** Add one annotation or update it by id; returns the new store */
export function upsertNodeAnnotation(
  store: LearnStore,
  nodeId: string,
  annotation: Annotation,
): LearnStore {
  const list = annotationsOfNode(store, nodeId)
  const id = annotation.id?.trim()
  if (id) {
    const index = list.findIndex((a) => a.id === id)
    if (index >= 0) {
      return replaceNodeAnnotations(
        store,
        nodeId,
        list.map((a, i) => (i === index ? { ...a, ...annotation, id } : a)),
      )
    }
  }
  return replaceNodeAnnotations(store, nodeId, [...list, annotation])
}

export function removeNodeAnnotation(store: LearnStore, nodeId: string, annotationId: string): LearnStore {
  const list = annotationsOfNode(store, nodeId)
  if (!list.some((a) => a.id === annotationId)) return store
  return replaceNodeAnnotations(
    store,
    nodeId,
    list.filter((a) => a.id !== annotationId),
  )
}

/**
 * Delete one annotation directly from the knowledge base: the knowledge entry disappears, the
 * annotationIds on the source node are removed in sync, and the mark / note style in the original
 * text goes away with it. If the source node was already deleted, only the knowledge entry is cleared.
 */
export function removeKnowledgeAnnotation<T extends AnnotationGraph>(
  store: T,
  goalId: string,
  itemId: string,
): T {
  const bucket = store.knowledge?.[goalId] ?? []
  const target = bucket.find((item) => item.id === itemId)
  if (!target) return store

  const nextBucket = bucket.filter((item) => item.id !== itemId)
  const knowledge = { ...(store.knowledge ?? {}) }
  if (nextBucket.length) knowledge[goalId] = nextBucket
  else delete knowledge[goalId]

  const nodes = { ...store.nodes }
  const sourceId = target.sourceNodeId
  const source = sourceId ? nodes[sourceId] : undefined
  if (sourceId && source) {
    const data = isRecord(source.data) ? source.data : {}
    const ids = annotationIdsOf(source).filter((id) => id !== itemId)
    nodes[sourceId] = {
      ...source,
      data: { ...data, annotationIds: ids },
    } as NodeRecord
  }

  return {
    ...store,
    nodes,
    knowledge,
  } as T
}
