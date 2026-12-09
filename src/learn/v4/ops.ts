/**
 * 纯状态算子：创建 / 更新 / 连线 / 删除。
 *
 * 全部是「旧 state 进、新 state 出」，不写盘、不读盘、不碰 React。
 * 落盘由 `persist.ts` 按引用比对算脏集；撤销由 `undo.ts` 出快照。
 */

import type { KnowledgeItem, NodeEdge, NodeKind, NodePatch, NodeRecord, ValidateCtx, V4GraphSlice } from './types'
import { canConnect } from './graph'
import { captureDeleteUndo } from './undo'
import type { DeleteUndoSnapshot } from './types'
import { getKindSpec } from './registry'
import { isBareId } from './paths'

export interface CreateNodeInput {
  kind: NodeKind
  title: string
  goalId: string
  data?: unknown
  /** 建完就挂到这个上级下（可选） */
  parentId?: string
  /** 认领上游的哪条目标项（仅大纲类上游有意义） */
  slot?: string
  /** 显式 id（迁移复用旧 id 时用；不传则现生成 UUID） */
  id?: string
  createdAt?: number
  updatedAt?: number
}

export type CreateResult =
  | { ok: true; state: V4GraphSlice; node: NodeRecord; diagnostics?: string[] }
  | { ok: false; error: string }

export type UpdateResult =
  | { ok: true; state: V4GraphSlice; node: NodeRecord; diagnostics?: string[] }
  | { ok: false; error: string }

export type DeleteResult = { ok: true; state: V4GraphSlice; snapshot: DeleteUndoSnapshot } | { ok: false; error: string }

/** 父文档下已有大纲、新章节标题又正好匹配一个未占用槽位：给出可执行的改挂提示，不做隐式搬家 */
function misplacedChapterHint(
  state: V4GraphSlice,
  parentId: string | undefined,
  title: string,
  nodeId: string,
): string | undefined {
  if (!parentId) return undefined
  const parent = state.nodes[parentId]
  if (!parent || parent.kind !== 'doc') return undefined
  const outlineEdge = state.edges.find((e) => e.from === parentId && state.nodes[e.to]?.kind === 'outline')
  const outline = outlineEdge ? state.nodes[outlineEdge.to] : undefined
  if (!outline || outline.kind !== 'outline') return undefined
  const taken = new Set(state.edges.filter((e) => e.from === outline.id && e.slot).map((e) => e.slot))
  const norm = (s: string) => s.trim().toLowerCase().replace(/[\s\u3000]+/g, '')
  const slot = (outline as NodeRecord<'outline'>).data.children.find((c) => !taken.has(c.key) && norm(c.title) === norm(title))
  if (!slot) return undefined
  return (
    `「${title}」已列在大纲「${outline.title}」的目标项「${slot.title}」里，却挂到了父文档「${parent.title}」下。` +
    `章节应改为 api.node.create({ kind: 'doc', title: '${title}', parentId: '${outline.id}', slot: '${slot.key}' })；` +
    `已建节点可 api.node.link('${outline.id}', '${nodeId}', '${slot.key}') 后 api.node.unlink('${parentId}', '${nodeId}')。`
  )
}

/** 建节点：先过类型自己的 createData，再（可选）建一条边 */
export function createNode(state: V4GraphSlice, input: CreateNodeInput): CreateResult {
  const goal = state.goals.find((g) => g.id === input.goalId)
  if (!goal) return { ok: false, error: `目标 ${input.goalId} 不存在` }
  const title = input.title.trim()
  if (!title) return { ok: false, error: '节点标题不能为空' }
  const spec = getKindSpec(input.kind)
  const created = spec.createData(input.data ?? {})
  if (!created.ok || created.data === undefined) return { ok: false, error: created.error ?? '数据不合法' }
  const id = input.id ?? crypto.randomUUID()
  // id 会直接变成 nodes/{id}.json：冒号、斜杠、反斜杠等在 Windows 上要么被当成盘符
  // 或路径分隔符，要么是 NTFS 非法字符，所以显式 id 也只收纯字母数字连字符。
  if (!isBareId(id)) return { ok: false, error: `节点 id「${id}」不是合法路径段` }
  if (state.nodes[id]) return { ok: false, error: `节点 id ${id} 已被占用` }
  const now = input.updatedAt ?? input.createdAt ?? Date.now()
  const node: NodeRecord = {
    id,
    goalId: input.goalId,
    kind: input.kind,
    title,
    createdAt: input.createdAt ?? now,
    updatedAt: now,
    isNew: true,
    data: created.data,
  }
  const withNode: V4GraphSlice = { ...state, nodes: { ...state.nodes, [id]: node } }

  if (input.parentId) {
    const check = canConnect(withNode, input.parentId, id, input.slot)
    if (!check.ok) return { ok: false, error: check.reason }
  }

  let next: V4GraphSlice = withNode
  if (input.parentId) next = pushEdge(next, { from: input.parentId, to: id, slot: input.slot, createdAt: now })
  const hint = input.kind === 'doc' && !input.slot ? misplacedChapterHint(next, input.parentId, title, id) : undefined
  return { ok: true, state: next, node, ...(hint ? { diagnostics: [hint] } : {}) }
}

/** 改节点：类型自己的校验 → 换 title/data → 类型自己的善后（如注解派生知识库） */
export function updateNode(state: V4GraphSlice, id: string, patch: NodePatch, ctx?: ValidateCtx): UpdateResult {
  const node = state.nodes[id]
  if (!node) return { ok: false, error: `节点 ${id} 不存在` }
  if (patch.title !== undefined && !patch.title.trim()) return { ok: false, error: '节点标题不能为空' }
  const spec = getKindSpec(node.kind)
  const checked = spec.validateUpdate?.(node, patch, state, ctx)
  if (checked && !checked.ok) return { ok: false, error: checked.error ?? '更新被拒绝' }
  const now = Date.now()
  const nextNode: NodeRecord = {
    ...node,
    ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
    ...(checked?.data !== undefined ? { data: checked.data } : {}),
    updatedAt: now,
  }
  let next: V4GraphSlice = { ...state, nodes: { ...state.nodes, [id]: nextNode } }
  if (spec.onAfterUpdate) next = spec.onAfterUpdate(next, node, nextNode)
  const diagnostics = checked?.diagnostics
  return { ok: true, state: next, node: nextNode, ...(diagnostics ? { diagnostics } : {}) }
}

export function pushEdge(state: V4GraphSlice, edge: NodeEdge): V4GraphSlice {
  return { ...state, edges: [...state.edges, edge] }
}

/** 连线：所有约束都归 `canConnect`，这里只落一条边 */
export function linkNodes(
  state: V4GraphSlice,
  from: string,
  to: string,
  slot?: string,
): { ok: true; state: V4GraphSlice } | { ok: false; error: string } {
  const check = canConnect(state, from, to, slot)
  if (!check.ok) return { ok: false, error: check.reason }
  return { ok: true, state: pushEdge(state, { from, to, ...(slot !== undefined ? { slot } : {}), createdAt: Date.now() }) }
}

export function unlinkNodes(state: V4GraphSlice, from: string, to: string): V4GraphSlice {
  const edges = state.edges.filter((e) => !(e.from === from && e.to === to))
  return edges.length === state.edges.length ? state : { ...state, edges }
}

/**
 * 删节点：不连坐子节点（它们变成游离），并**一次性**清理跟着它走的 4 处旧泄漏。
 *
 * `knowledge` 的选择：**保留词条、只置空 sourceNodeId**。理由：词条是用户在阅读时积累的
 * 术语表，文档删掉不代表「这个术语不该再出现」；反过来直接删词条会静默丢掉用户资产。
 */
export function deleteNode(state: V4GraphSlice, id: string): DeleteResult {
  const node = state.nodes[id]
  if (!node) return { ok: false, error: `节点 ${id} 不存在` }
  const snapshot = captureDeleteUndo(state, id)

  const nodes = { ...state.nodes }
  delete nodes[id]
  const edges = state.edges.filter((e) => e.from !== id && e.to !== id)

  // 目标不再有「根文档」：删掉任何节点都只从图里移除它，不自动扶正兄弟节点；
  // 旧数据若还指着被删节点，只把残留指针清空，不再迁移。
  const goals = state.goals.some((g) => g.rootNodeId === id)
    ? state.goals.map((g) => (g.rootNodeId === id ? { ...g, rootNodeId: null, updatedAt: Date.now() } : g))
    : state.goals

  const positions = { ...state.positions }
  delete positions[id]
  const tmp = { ...state.tmp }
  delete tmp[id]
  const docScroll = { ...state.docScroll }
  delete docScroll[id]

  const drafts = Object.fromEntries(Object.entries(state.drafts).filter(([, d]) => d.nodeId !== id))
  const favorites = state.favorites.filter((f) => f.nodeId !== id)

  let knowledge = state.knowledge
  const touched = Object.entries(state.knowledge).filter(([, items]) => items.some((k) => k.sourceNodeId === id))
  if (touched.length) {
    knowledge = { ...state.knowledge }
    for (const [goalId, items] of touched) {
      knowledge[goalId] = items.map((k): KnowledgeItem => {
        if (k.sourceNodeId !== id) return k
        return { id: k.id, term: k.term, summary: k.summary, createdAt: k.createdAt }
      })
    }
  }

  return {
    ok: true,
    state: { ...state, goals, nodes, edges, positions, tmp, drafts, docScroll, favorites, knowledge },
    snapshot,
  }
}
