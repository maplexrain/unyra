/**
 * 目标知识库中的「注解账本」。
 *
 * 所有了解 / 注解 / 标记的完整数据都写在 `store.knowledge[goalId]` 的条目的
 * `annotation` 字段里；节点只保存 `data.annotationIds` 这一组 id。
 * 这样删节点只会清掉 sourceNodeId，知识本身仍在（见 v4/ops.deleteNode）。
 *
 * 本模块是唯一允许「节点注解 ↔ 知识库」互相转换的地方：
 * - 读：按节点索引回填 Annotation[]；
 * - 写：整批替换知识条目，并同步节点索引。
 */

import type {
  Annotation,
  AnnotationAnchor,
  AnnotationStyle,
  AnnotationTurn,
  GoalKnowledgeItem,
  LearnStore,
} from './types'
import type { NodeRecord } from './v4/types'
import { newAnnotationId } from './annotationModel'

const MAX_ANNOTATIONS_PER_NODE = 600

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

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
  if (anchor.type === 'pdf') {
    if (typeof anchor.pageNum !== 'number' || !Array.isArray(anchor.rects)) return undefined
    return anchor
  }
  if (anchor.type === 'term') {
    return typeof anchor.term === 'string' ? anchor : undefined
  }
  return undefined
}

/** 来自磁盘 / 旧节点 / agent 的注解都从这里过一遍；坏条目丢弃，不拖垮整张图 */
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
      ...(createdAt !== undefined ? { createdAt } : {}),
    })
    if (out.length >= MAX_ANNOTATIONS_PER_NODE) break
  }
  return out
}

function annotationIdsOf(rec: { data: unknown } | undefined): string[] {
  const data = rec && isRecord(rec.data) ? rec.data : {}
  return Array.isArray(data.annotationIds)
    ? data.annotationIds.filter((id): id is string => typeof id === 'string' && !!id)
    : []
}

/** 知识库里带完整注解的条目（不含旧词条） */
export function knowledgeAnnotationItems(store: LearnStore, goalId: string): GoalKnowledgeItem[] {
  return (store.knowledge?.[goalId] ?? []).filter((item) => !!item.annotation)
}

/** 一条知识条目 → 渲染用的 Annotation（id 是节点索引的键） */
export function annotationOfKnowledgeItem(item: GoalKnowledgeItem): Annotation | undefined {
  if (!item.annotation) return undefined
  return { ...item.annotation, id: item.id }
}

/** 知识条目按 id 建一次索引，供整张拓扑图的所有节点复用（别每张卡扫一遍全库） */
export function knowledgeAnnotationIndex(
  items: readonly GoalKnowledgeItem[] | undefined,
): Map<string, GoalKnowledgeItem> {
  const byId = new Map<string, GoalKnowledgeItem>()
  for (const item of items ?? []) if (item.annotation) byId.set(item.id, item)
  return byId
}

/** 用已建好的知识索引回填一个节点的注解 */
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

/** 从知识条目数组里按 id 回填（图算子只有 slice，不拿整份 LearnStore） */
export function annotationsFromKnowledge(
  items: readonly GoalKnowledgeItem[] | undefined,
  ids: readonly string[],
): Annotation[] {
  if (!items?.length || !ids.length) return []
  return annotationsFromIndex(knowledgeAnnotationIndex(items), ids)
}

/** 单个节点的注解，按节点索引顺序回填 */
export function annotationsOfNode(store: LearnStore, nodeId: string): Annotation[] {
  const rec = store.nodes[nodeId]
  if (!rec) return []
  return annotationsFromKnowledge(store.knowledge?.[rec.goalId], annotationIdsOf(rec))
}

/** 能承载注解账本的最小状态：整份 LearnStore 与 V4 图切片都满足 */
interface AnnotationGraph {
  nodes: Record<string, NodeRecord>
  knowledge?: Record<string, GoalKnowledgeItem[]>
}

/**
 * 整批替换一个节点的注解索引与知识条目。
 *
 * - 旧条目中属于这个节点的「注解条目」全部撤掉，再按 next 重建；
 * - 无 annotation 的旧共享词条不动；
 * - 节点删除后 sourceNodeId 会为空，知识条目仍保留，不会被这里误删。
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
      summary:
        annotation.kind === 'note'
          ? annotation.body.trim() || '标记'
          : annotation.body,
      sourceNodeId: rec.id,
      sourceTitle: rec.title,
      createdAt: prev?.createdAt ?? annotation.createdAt ?? now,
      updatedAt: now,
      annotation,
    })
  }

  const kept = bucket.filter((item) => {
    // 这个节点自己的注解条目（含迁移前按 node:term 派生的词条）整体换新
    if (item.sourceNodeId === rec.id && (item.annotation || item.id.startsWith(`${rec.id}:`))) {
      return false
    }
    // 同一 id 的旧条目（可能是节点删除后留下的孤儿）用新条目覆盖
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

  return {
    ...store,
    nodes: { ...store.nodes, [nodeId]: node },
    ...(Object.keys(knowledge).length ? { knowledge } : { knowledge: undefined }),
  } as T
}

/** 新增或按 id 更新一条注解，返回新 store */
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
 * 从知识库直接删除一条注解：知识条目消失，源节点上的 annotationIds 同步摘掉，
 * 原文的标记 / 注解样式随之消失。来源节点已被删除时只清知识条目。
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
    ...(Object.keys(knowledge).length ? { knowledge } : { knowledge: undefined }),
  } as T
}
