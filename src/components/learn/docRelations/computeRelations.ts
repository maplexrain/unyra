/**
 * 计算文档区当前节点的关联节点（抹平大纲层）。
 *
 * Phase 3B-2a：唯一数据源切成 `v4/selectors`（nodes + edges），不再碰旧分池。
 * 大纲节点作为透明枢纽：附身大纲 `o:{文档 id}` 直接还原宿主文档；其余大纲沿边继续走。
 */

import type { LearnStore, TabRef } from '../../../learn/types'
import {
  getEdges,
  getExamsOfNode,
  getNode,
  getNodesByGoal,
  getNoteNodesOfDoc,
  getParents,
  getSuperdocsOfDoc,
} from '../../../learn/v4/selectors'
import type { NodeRecord } from '../../../learn/v4/types'

export type RelationKind = 'doc' | 'note' | 'super' | 'exam' | 'video' | 'file'

export interface RelationItem {
  id: string
  title: string
  kind: RelationKind
  tabRef: TabRef
  badgeLabel: string
  nodeId: string
  examId?: string
  attemptsCount?: number
}

export interface NodeRelations {
  parents: RelationItem[]
  children: RelationItem[]
  siblings: RelationItem[]
  totalCount: number
}

export function kindToBadgeLabel(kind: RelationKind): string {
  const label: Record<RelationKind, string> = {
    doc: '文档',
    note: '笔记',
    super: '超级文档',
    exam: '试卷',
    video: '视频',
    file: '文件',
  }
  return label[kind]
}

const isOutlineId = (store: LearnStore, id: string): boolean =>
  id.startsWith('o:') || getNode(store, id)?.kind === 'outline'

/** 大纲 id 若是附身形式且宿主文档还在，返回宿主文档 */
function attachedDocOf(store: LearnStore, id: string): NodeRecord<'doc'> | undefined {
  if (!id.startsWith('o:')) return undefined
  const host = getNode(store, id.slice(2)) as NodeRecord<'doc'> | undefined
  return host?.kind === 'doc' ? host : undefined
}

function resolveRealNode(store: LearnStore, id: string): RelationItem | null {
  const host = attachedDocOf(store, id)
  if (host) return docItem(host)
  const node = getNode(store, id)
  if (!node) return null
  if (node.kind === 'doc') return docItem(node as NodeRecord<'doc'>)
  if (node.kind === 'video') {
    const video = node as NodeRecord<'video'>
    return {
      id: video.id,
      title: video.title || '未命名视频',
      kind: 'video',
      tabRef: { kind: 'video', nodeId: video.id, ...(video.data.videoId ? { videoId: video.data.videoId } : {}) },
      badgeLabel: kindToBadgeLabel('video'),
      nodeId: video.id,
    }
  }
  if (node.kind === 'file') {
    const file = node as NodeRecord<'file'>
    return {
      id: file.id,
      title: file.title || '未命名文件',
      kind: 'file',
      tabRef: file.data.fileKind === 'local'
        ? { kind: 'local', path: file.data.url }
        : { kind: 'web', url: file.data.url, key: file.id },
      badgeLabel: kindToBadgeLabel('file'),
      nodeId: file.id,
    }
  }
  return null
}

function docItem(node: NodeRecord<'doc'>): RelationItem {
  return {
    id: node.id,
    title: node.title,
    kind: 'doc',
    tabRef: { kind: 'teach', nodeId: node.id },
    badgeLabel: kindToBadgeLabel('doc'),
    nodeId: node.id,
  }
}

/** 沿 edges 抹平大纲层，找直接真实邻居（遇真实节点即停） */
function findDirectRealRelatives(store: LearnStore, start: string, direction: 'up' | 'down'): RelationItem[] {
  const adj = new Map<string, string[]>()
  for (const e of getEdges(store)) {
    const from = direction === 'up' ? e.to : e.from
    const to = direction === 'up' ? e.from : e.to
    const list = adj.get(from)
    if (list) list.push(to)
    else adj.set(from, [to])
  }
  const seeds = new Set([start, 'o:' + start])
  const queue = [...seeds]
  const visited = new Set(seeds)
  const result: RelationItem[] = []
  const seen = new Set([start])
  while (queue.length) {
    const curr = queue.shift() as string
    for (const next of adj.get(curr) ?? []) {
      if (visited.has(next)) continue
      visited.add(next)
      const real = resolveRealNode(store, next)
      if (real) {
        if (!seen.has(real.nodeId)) {
          seen.add(real.nodeId)
          result.push(real)
        }
      } else if (isOutlineId(store, next)) {
        queue.push(next)
      }
    }
  }
  return result
}

function selfAttachments(store: LearnStore, node: NodeRecord): RelationItem[] {
  const notes = getNoteNodesOfDoc(store, node.id).map((n): RelationItem => ({
    id: n.id,
    title: n.title,
    kind: 'note',
    tabRef: { kind: 'note', nodeId: n.id },
    badgeLabel: kindToBadgeLabel('note'),
    nodeId: n.id,
  }))
  const supers = getSuperdocsOfDoc(store, node.id).map((s): RelationItem => ({
    id: s.id,
    title: s.title,
    kind: 'super',
    tabRef: { kind: 'super', nodeId: s.id },
    badgeLabel: kindToBadgeLabel('super'),
    nodeId: s.id,
  }))
  const examItems = getExamsOfNode(store, node.id).map((exam): RelationItem => ({
    id: exam.id,
    title: exam.title,
    kind: 'exam',
    tabRef: {
      kind: 'exam',
      nodeId: exam.id,
      ...(exam.data.attempts.length ? { attemptId: exam.data.attempts[exam.data.attempts.length - 1].id } : {}),
    },
    badgeLabel: kindToBadgeLabel('exam'),
    nodeId: exam.id,
    examId: exam.id,
    attemptsCount: exam.data.attempts.length,
  }))
  return [...notes, ...supers, ...examItems]
}

export function computeRelations(
  store: LearnStore | null | undefined,
  currentNodeId: string | null | undefined,
  currentTabRef?: TabRef | null,
): NodeRelations {
  const empty: NodeRelations = { parents: [], children: [], siblings: [], totalCount: 0 }
  if (!store || !currentNodeId) return empty
  const node = getNode(store, currentNodeId)
  if (!node) return empty

  const graphParents = findDirectRealRelatives(store, currentNodeId, 'up')
  const graphChildren = findDirectRealRelatives(store, currentNodeId, 'down')
  const attachments = selfAttachments(store, node)

  const siblingMap = new Map<string, RelationItem>()
  if (graphParents.length > 0) {
    for (const parent of graphParents) {
      for (const child of findDirectRealRelatives(store, parent.nodeId, 'down')) {
        if (child.nodeId !== currentNodeId) siblingMap.set(child.id, child)
      }
    }
  } else {
    for (const root of getNodesByGoal(store, node.goalId, 'doc')) {
      if (root.id === currentNodeId || getParents(store, root.id).length > 0) continue
      siblingMap.set(root.id, docItem(root))
    }
  }

  const teach = docItem(node as NodeRecord<'doc'>)
  const view = currentTabRef?.kind
  const siblings = [...siblingMap.values()]

  let parents = graphParents
  let children = [...graphChildren, ...attachments]
  let sibs = siblings

  if (view === 'note' || view === 'super' || view === 'exam') {
    const currentId = currentTabRef?.nodeId
    parents = [teach, ...graphParents]
    children = [...graphChildren]
    sibs = [
      ...attachments.filter((x) => x.id !== currentId),
      ...siblings,
    ]
  }

  const seen = new Set<string>()
  const dedupe = (items: RelationItem[]): RelationItem[] =>
    items.filter((x) => {
      if (seen.has(x.id)) return false
      seen.add(x.id)
      return true
    })
  const cleanParents = dedupe(parents)
  const cleanChildren = dedupe(children)
  const cleanSiblings = dedupe(sibs)
  return {
    parents: cleanParents,
    children: cleanChildren,
    siblings: cleanSiblings,
    totalCount: cleanParents.length + cleanChildren.length + cleanSiblings.length,
  }
}
