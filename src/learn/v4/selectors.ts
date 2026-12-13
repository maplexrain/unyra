/**
 * V4 读取门面（永久模块）。
 *
 * UI 只从这里问「图里有什么」：返回的全是 V4 终态类型（NodeRecord / NodeEdge / NodeKind）。
 * 拓扑查询直接把 LearnStore 当作 V4GraphCore 传入，零投影、零拷贝；
 * 只有画布需要完整 V4GraphSlice 时才经 storeGraph 摊平坐标/草稿等界面账本。
 *
 * 纪律：不做模块级内容缓存；节点索引按 store 引用缓存（不可变 store 的安全前提）。
 */

import type { LearnStore } from '../types'
import { graphOf } from './storeGraph'
import { childrenOf, parentsOf } from './graph'
import type { NodeEdge, NodeKind, NodeRecord, V4GraphCore, V4GraphSlice } from './types'

function coreOf(store: LearnStore): V4GraphCore {
  return store
}

const recordsOf = <K extends NodeKind = NodeKind>(
  slice: V4GraphCore,
  ids: readonly string[],
  kind?: K,
): NodeRecord<K>[] =>
  ids
    .map((id) => slice.nodes[id])
    .filter((n): n is NodeRecord<K> => !!n && (!kind || n.kind === kind))

/** 结构画布这类整图推导需要一次拿到完整切片；UI 仍只经 selectors，不直接读 store。 */
export function getV4Graph(store: LearnStore): V4GraphSlice {
  return graphOf(store)
}

export function getNode(store: LearnStore, id: string | null | undefined): NodeRecord | undefined {
  return id ? coreOf(store).nodes[id] : undefined
}

export function getNodeOfKind<K extends NodeKind>(
  store: LearnStore,
  id: string | null | undefined,
  kind: K,
): NodeRecord<K> | undefined {
  const node = getNode(store, id)
  return node?.kind === kind ? (node as NodeRecord<K>) : undefined
}

const nodesCache = new WeakMap<LearnStore, { all: NodeRecord[]; byGoal: Map<string, NodeRecord[]> }>()

function nodesOf(store: LearnStore): { all: NodeRecord[]; byGoal: Map<string, NodeRecord[]> } {
  const hit = nodesCache.get(store)
  if (hit) return hit
  const all = Object.values(coreOf(store).nodes)
  const byGoal = new Map<string, NodeRecord[]>()
  for (const n of all) {
    const list = byGoal.get(n.goalId)
    if (list) list.push(n)
    else byGoal.set(n.goalId, [n])
  }
  const made = { all, byGoal }
  nodesCache.set(store, made)
  return made
}

export function getAllNodes(store: LearnStore): NodeRecord[] {
  return nodesOf(store).all
}

export function getNodesByKind<K extends NodeKind>(store: LearnStore, kind: K): NodeRecord<K>[] {
  return getAllNodes(store).filter((n): n is NodeRecord<K> => n.kind === kind)
}

export function getNodesByGoal<K extends NodeKind>(store: LearnStore, goalId: string, kind: K): NodeRecord<K>[]
export function getNodesByGoal(store: LearnStore, goalId: string): NodeRecord[]
export function getNodesByGoal<K extends NodeKind>(store: LearnStore, goalId: string, kind?: K): NodeRecord[] {
  const all = nodesOf(store).byGoal.get(goalId) ?? []
  return kind ? all.filter((n) => n.kind === kind) : all
}

/** 当前目标是否还有没被选中过的新节点（顶栏拓扑图按钮据此脉冲）。 */
export function hasNewNodes(store: LearnStore, goalId: string | null): boolean {
  return goalId ? getNodesByGoal(store, goalId).some((n) => n.isNew === true) : false
}

export function getGoalDocNodes(store: LearnStore, goalId: string): NodeRecord<'doc'>[] {
  return getNodesByGoal(store, goalId, 'doc')
}

export function getEdges(store: LearnStore): readonly NodeEdge[] {
  return coreOf(store).edges
}

export function getParents(store: LearnStore, id: string): NodeRecord[] {
  return recordsOf(coreOf(store), parentsOf(coreOf(store), id))
}

export function getParent(store: LearnStore, id: string): NodeRecord | undefined {
  return getParents(store, id)[0]
}

/**
 * 沿入边向上找最近的真文档宿主。
 *
 * 卡片可能直连文档，也可能先挂大纲、再挂文档（`doc → outline → exam/classroom`）；
 * 只取一跳的 `getParent` 会把大纲当成宿主，导致下游把大纲 id 当文档 id 用。
 * 碰到环也有 visited 兜底，不会死循环。
 */
export function findUpstreamDoc(store: LearnStore, id: string): NodeRecord<'doc'> | undefined {
  const core = coreOf(store)
  const seen = new Set<string>([id])
  const queue = [id]
  while (queue.length) {
    const current = queue.shift()!
    for (const parentId of parentsOf(core, current)) {
      if (seen.has(parentId)) continue
      seen.add(parentId)
      const parent = core.nodes[parentId]
      if (!parent) continue
      if (parent.kind === 'doc') return parent as NodeRecord<'doc'>
      queue.push(parentId)
    }
  }
  return undefined
}

export function getChildren<K extends NodeKind>(store: LearnStore, id: string, kind: K): NodeRecord<K>[]
export function getChildren(store: LearnStore, id: string): NodeRecord[]
export function getChildren<K extends NodeKind>(store: LearnStore, id: string, kind?: K): NodeRecord[] {
  return recordsOf(coreOf(store), childrenOf(coreOf(store), id), kind)
}

export function getSiblingNodes(store: LearnStore, id: string): NodeRecord[] {
  const parent = getParent(store, id)
  return parent ? getChildren(store, parent.id).filter((n) => n.id !== id) : []
}

export function isNodeDetached(store: LearnStore, id: string): boolean {
  const slice = coreOf(store)
  const node = slice.nodes[id]
  if (!node || parentsOf(slice, id).length > 0) return false
  return slice.goals.find((g) => g.id === node.goalId)?.rootNodeId !== id
}

export function isRootNode(store: LearnStore, id: string): boolean {
  const node = getNode(store, id)
  return !!node && coreOf(store).goals.some((g) => g.id === node.goalId && g.rootNodeId === id)
}

/** 视频节点与视频库资源的绑定是实时派生，不再维护 `boundTo[]` 镜像 */
export function getBoundVideoNodes(store: LearnStore, videoId: string): NodeRecord<'video'>[] {
  return getNodesByKind(store, 'video').filter((n) => n.data.videoId === videoId)
}

/** 笔记节点已删除：旧调用恒为空，笔记内容在 file 节点（@files/… 的 .md）里。 */
export function getNoteNodesOfDoc(_store: LearnStore, _docId: string): NodeRecord<'file'>[] {
  return []
}

/** 超级文档已经改为 files 里的 .html + 带 viewer 的文件节点；旧 superdoc 节点在迁移前仍兼容展示。 */
export type SuperdocRef = NodeRecord<'file'> | NodeRecord<'superdoc'>

export function getSuperdocsOfDoc(store: LearnStore, docId: string): SuperdocRef[] {
  return getChildren(store, docId).filter(
    (n): n is SuperdocRef =>
      (n.kind === 'file' && 'viewer' in n.data && n.data.viewer === 'superdoc') || n.kind === 'superdoc',
  )
}

/** 超级文档正文长度：新文件看 viewerMeta.chars，旧节点看 html。0 表示还是空壳。 */
export function superdocCharsOf(node: SuperdocRef): number {
  return node.kind === 'file' ? (node.data.viewerMeta?.chars ?? 0) : node.data.html.trim().length
}

/**
 * 某节点的全部试卷：旧 `kind:'exam'` 与 m9 之后的 `file + viewer:'exam'` 都算。
 * 返回统一投影成旧 ExamData 形状，资源管理器 / 关系面板 / 画布继续按同一个口径读。
 */
export function getExamsOfNode(store: LearnStore, nodeId: string): NodeRecord<'exam'>[] {
  const legacy = getChildren<'exam'>(store, nodeId, 'exam')
  const files = getChildren<'file'>(store, nodeId, 'file')
    .filter((n) => n.data.viewer === 'exam' || /\.exam\.xml$/i.test(n.data.url ?? ''))
    .map((n): NodeRecord<'exam'> => ({
      ...(n as unknown as NodeRecord<'exam'>),
      kind: 'exam',
      data: n.data.exam ?? { examKind: 'quiz', level: 'medium', minutes: 0, questions: [], attempts: [] },
    }))
  return [...legacy, ...files].sort((a, b) => a.createdAt - b.createdAt)
}






