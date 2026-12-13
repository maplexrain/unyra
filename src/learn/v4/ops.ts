/**
 * 纯状态算子：创建 / 更新 / 连线 / 删除。
 *
 * 全部是「旧 state 进、新 state 出」，不写盘、不读盘、不碰 React。
 * 落盘由 `persist.ts` 按引用比对算脏集；撤销由 `undo.ts` 出快照。
 */

import type { GroupData, KnowledgeItem, NodeEdge, NodeKind, NodePatch, NodeRecord, ValidateCtx, V4GraphSlice } from './types'
import { canConnect, parentsOf } from './graph'
import { captureDeleteUndo } from './undo'
import type { DeleteUndoSnapshot } from './types'
import { getKindSpec } from './registry'
import { isBareId } from './paths'
import { replaceNodeAnnotations, sanitizeAnnotationList } from '../knowledgeAnnotations'
import { normalizeTags } from './tags'
import type { Annotation } from '../types/node'

export interface CreateNodeInput {
  kind: NodeKind
  title: string
  goalId: string
  /** 可选语义标签列表，供 node.search 的 tags 过滤 */
  tags?: string[]
  data?: unknown
  /** 建完就挂到这个上级下（可选） */
  parentId?: string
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

/** 兼容旧写法：data.annotations 是注解正文，统一转进目标知识库 */
function legacyAnnotationsOf(data: unknown): Annotation[] | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined
  const raw = (data as { annotations?: unknown }).annotations
  return Array.isArray(raw) ? sanitizeAnnotationList(raw) : undefined
}

/** 建节点：先过类型自己的 createData，再（可选）建一条边 */
export function createNode(state: V4GraphSlice, input: CreateNodeInput): CreateResult {
  const goal = state.goals.find((g) => g.id === input.goalId)
  if (!goal) return { ok: false, error: `目标 ${input.goalId} 不存在` }
  const title = input.title.trim()
  if (!title) return { ok: false, error: '节点标题不能为空' }
  const legacyAnnotations = legacyAnnotationsOf(input.data)
  const spec = getKindSpec(input.kind)
  const created = spec.createData(input.data ?? {})
  if (!created.ok || created.data === undefined) return { ok: false, error: created.error ?? '数据不合法' }
  const id = input.id ?? crypto.randomUUID()
  // id 会直接变成 nodes/{id}.json：冒号、斜杠、反斜杠等在 Windows 上要么被当成盘符
  // 或路径分隔符，要么是 NTFS 非法字符，所以显式 id 也只收纯字母数字连字符。
  if (!isBareId(id)) return { ok: false, error: `节点 id「${id}」不是合法路径段` }
  if (state.nodes[id]) return { ok: false, error: `节点 id ${id} 已被占用` }
  const now = input.updatedAt ?? input.createdAt ?? Date.now()
  const tags = normalizeTags(input.tags)
  const node: NodeRecord = {
    id,
    goalId: input.goalId,
    kind: input.kind,
    title,
    ...(tags.length ? { tags } : {}),
    createdAt: input.createdAt ?? now,
    updatedAt: now,
    isNew: true,
    data: created.data,
  }
  const withNode: V4GraphSlice = { ...state, nodes: { ...state.nodes, [id]: node } }

  if (input.parentId) {
    const check = canConnect(withNode, input.parentId, id)
    if (!check.ok) return { ok: false, error: check.reason }
  }

  let next: V4GraphSlice = withNode
  if (input.parentId) next = pushEdge(next, { from: input.parentId, to: id, createdAt: now })
  if (legacyAnnotations) next = replaceNodeAnnotations(next, id, legacyAnnotations)
  return {
    ok: true,
    state: next,
    node: next.nodes[id] ?? node,
    ...(created.diagnostics?.length ? { diagnostics: created.diagnostics } : {}),
  }
}

/** 改节点：类型自己的校验 → 换 title/data → 类型自己的善后（如注解派生知识库） */
export function updateNode(state: V4GraphSlice, id: string, patch: NodePatch, ctx?: ValidateCtx): UpdateResult {
  const node = state.nodes[id]
  if (!node) return { ok: false, error: `节点 ${id} 不存在` }
  if (patch.title !== undefined && !patch.title.trim()) return { ok: false, error: '节点标题不能为空' }
  const legacyAnnotations = legacyAnnotationsOf(patch.data)
  const spec = getKindSpec(node.kind)
  const checked = spec.validateUpdate?.(node, patch, state, ctx)
  if (checked && !checked.ok) return { ok: false, error: checked.error ?? '更新被拒绝' }
  const now = Date.now()
  const nextTags = patch.tags === undefined ? node.tags : normalizeTags(patch.tags)
  const withoutTags: NodeRecord = { ...node }
  delete withoutTags.tags
  const nextNode: NodeRecord = {
    ...withoutTags,
    ...(nextTags?.length ? { tags: nextTags } : {}),
    ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
    ...(checked?.data !== undefined ? { data: checked.data } : {}),
    updatedAt: now,
  }
  let next: V4GraphSlice = { ...state, nodes: { ...state.nodes, [id]: nextNode } }
  if (legacyAnnotations) next = replaceNodeAnnotations(next, id, legacyAnnotations)
  if (spec.onAfterUpdate) next = spec.onAfterUpdate(next, node, nextNode)
  const diagnostics = checked?.diagnostics
  return { ok: true, state: next, node: next.nodes[id] ?? nextNode, ...(diagnostics ? { diagnostics } : {}) }
}

export function pushEdge(state: V4GraphSlice, edge: NodeEdge): V4GraphSlice {
  return { ...state, edges: [...state.edges, edge] }
}

/** 连线：所有约束都归 `canConnect`，这里只落一条边 */
export function linkNodes(
  state: V4GraphSlice,
  from: string,
  to: string,
): { ok: true; state: V4GraphSlice } | { ok: false; error: string } {
  const check = canConnect(state, from, to)
  if (!check.ok) return { ok: false, error: check.reason }
  const createdAt = Date.now()
  let next = pushEdge(state, { from, to, createdAt })
  /*
   * 连到归纳卡 = 给归纳卡里**所有被内嵌节点**一起换父级。
   *
   * 归纳卡和成员在数据上是同级兄弟，画布上成员只在归纳卡里露一行；所以父节点
   * 连到归纳卡时，如果只落一条 `from → group` 的边，成员的真实父级还是旧的，
   * 读图的人会以为「父级只连了归纳卡、没连里面的人」。用户口径：
   * 归纳卡里所有成员都把这个父节点绑定为父级。
   *
   * 每个节点仍然只有一个上游：成员原来的入边先摘掉，再挂到新父级。任一成员
   * 会成环就整条连线拒绝，不做「挂一半」的半成品。
   */
  const group = state.nodes[to]
  if (group?.kind === 'group') {
    const memberIds = (group.data as GroupData).memberIds ?? []
    for (const memberId of memberIds) {
      if (memberId === to) continue
      const member = state.nodes[memberId]
      if (!member || member.kind === 'group') continue
      if (memberId === from) {
        return { ok: false, error: `归纳节点「${group.title}」里包含上游节点自己，不能这样连线` }
      }
      const withoutOldParent: V4GraphSlice = {
        ...next,
        edges: next.edges.filter((e) => e.to !== memberId),
      }
      const memberCheck = canConnect(withoutOldParent, from, memberId)
      if (!memberCheck.ok) {
        return {
          ok: false,
          error: `归纳成员「${member.title}」不能挂到「${state.nodes[from]?.title ?? from}」下：${memberCheck.reason}`,
        }
      }
      next = pushEdge(withoutOldParent, { from, to: memberId, createdAt })
    }
  }
  return { ok: true, state: next }
}

export function unlinkNodes(state: V4GraphSlice, from: string, to: string): V4GraphSlice {
  const group = state.nodes[to]
  const memberIds =
    group?.kind === 'group' ? new Set((group.data as GroupData).memberIds ?? []) : null
  const edges = state.edges.filter((e) => {
    if (e.from === from && e.to === to) return false
    // 连到归纳卡时会同步给成员挂父边；拆这条线也要把成员的同源父边一起摘掉，
    // 否则画布上看不见的成员会继续挂在旧父级下。
    if (memberIds && e.from === from && memberIds.has(e.to)) return false
    return true
  })
  return edges.length === state.edges.length ? state : { ...state, edges }
}

type GroupOpResult = { ok: true; state: V4GraphSlice } | { ok: false; error: string }

/**
 * 把一张真实节点收进归纳卡。
 *
 * **只改 group.data.memberIds 和必要的「同父」结构，不碰节点的业务数据、连线与下游。**
 * 归纳节点与被内嵌节点必须是同一父级下的兄弟：
 * - 两边都游离：直接收；
 * - 一边已有父级 P、另一边游离：把游离的那个挂到 P 下（只补一条父子边）；
 * - 两边同父：直接收；
 * - 两边父级不同：拒绝（不偷偷搬家）。
 *
 * 成员自己的连线仍然从真实节点出发 / 落到真实节点上；归纳关系本身不产生边，
 * 归纳卡自己也可以像普通节点一样有 1 个上游、任意下游。
 */
export function addGroupMember(state: V4GraphSlice, groupId: string, memberId: string): GroupOpResult {
  const group = state.nodes[groupId]
  const member = state.nodes[memberId]
  if (!group || group.kind !== 'group') return { ok: false, error: '归纳节点不存在' }
  if (!member) return { ok: false, error: '要归纳的节点不存在' }
  if (group.goalId !== member.goalId) return { ok: false, error: '跨目标不能归纳' }
  if (member.kind === 'group') return { ok: false, error: '归纳节点不能嵌套另一个归纳节点' }
  if (groupId === memberId) return { ok: false, error: '归纳节点不能归纳自己' }
  if (state.goals.some((g) => g.rootNodeId === memberId)) {
    return { ok: false, error: '目标根节点不能收进归纳节点' }
  }
  const data = group.data as GroupData
  if (data.memberIds.includes(memberId)) return { ok: true, state }

  // 一张节点只能属于一个归纳卡：先在别的归纳卡里找到它就拒绝，避免引用两份。
  for (const n of Object.values(state.nodes)) {
    if (n.kind === 'group' && n.id !== groupId && (n.data as GroupData).memberIds.includes(memberId)) {
      return { ok: false, error: `「${member.title}」已经在另一张归纳卡里了` }
    }
  }

  const groupParents = parentsOf(state, groupId)
  const memberParents = parentsOf(state, memberId)
  if (groupParents.length > 1) return { ok: false, error: '归纳节点有多个上级，先理顺层级再归纳' }
  if (memberParents.length > 1) return { ok: false, error: '这个节点有多个上级，先理顺层级再归纳' }
  if (groupParents.length && memberParents.length && groupParents[0] !== memberParents[0]) {
    return { ok: false, error: '这个节点和归纳节点的父级不同：归纳只收同父级或没有父级的节点' }
  }
  if (groupParents[0] === memberId) {
    return { ok: false, error: '不能把归纳节点的上级收进它自己里面' }
  }

  let next = state
  const now = Date.now()
  if (!groupParents.length && memberParents.length) {
    // 节点已有父级、归纳卡还游离：让归纳卡认这个父级，二者成为兄弟。
    const check = canConnect(next, memberParents[0], groupId)
    if (!check.ok) return { ok: false, error: check.reason }
    next = pushEdge(next, { from: memberParents[0], to: groupId, createdAt: now })
  } else if (groupParents.length && !memberParents.length) {
    // 归纳卡已有父级、节点还游离：把节点挂到同一个父级下。
    const check = canConnect(next, groupParents[0], memberId)
    if (!check.ok) return { ok: false, error: check.reason }
    next = pushEdge(next, { from: groupParents[0], to: memberId, createdAt: now })
  }

  const current = next.nodes[groupId]
  if (!current || current.kind !== 'group') return { ok: false, error: '归纳节点不存在' }
  const currentGroup = current as NodeRecord<'group'>
  const currentData = currentGroup.data
  const updated: NodeRecord<'group'> = {
    ...currentGroup,
    data: { ...currentData, memberIds: [...currentData.memberIds, memberId] },
    updatedAt: now,
  }
  return { ok: true, state: { ...next, nodes: { ...next.nodes, [groupId]: updated } } }
}

/** 从归纳卡里移除一个引用；不动层级、不动被移除节点的任何连线。 */
export function removeGroupMember(state: V4GraphSlice, groupId: string, memberId: string): GroupOpResult {
  const group = state.nodes[groupId]
  if (!group || group.kind !== 'group') return { ok: false, error: '归纳节点不存在' }
  const groupNode = group as NodeRecord<'group'>
  const data = groupNode.data
  if (!data.memberIds.includes(memberId)) return { ok: true, state }
  const updated: NodeRecord<'group'> = {
    ...groupNode,
    data: { ...data, memberIds: data.memberIds.filter((id) => id !== memberId) },
    updatedAt: Date.now(),
  }
  return { ok: true, state: { ...state, nodes: { ...state.nodes, [groupId]: updated } } }
}

/**
 * 手动排序归纳卡里的引用：只改 `memberIds` 的顺序，不动任何节点、边或业务数据。
 * `toIndex` 是「拖到目标位置后，这个成员应处的下标」；越界自动夹到首尾。
 */
export function reorderGroupMember(
  state: V4GraphSlice,
  groupId: string,
  memberId: string,
  toIndex: number,
): GroupOpResult {
  const group = state.nodes[groupId]
  if (!group || group.kind !== 'group') return { ok: false, error: '归纳节点不存在' }
  const groupNode = group as NodeRecord<'group'>
  const data = groupNode.data
  const from = data.memberIds.indexOf(memberId)
  if (from < 0) return { ok: false, error: '这个节点不在这张归纳卡里' }
  const next = data.memberIds.slice()
  next.splice(from, 1)
  const at = Math.max(0, Math.min(next.length, Math.round(toIndex)))
  next.splice(at, 0, memberId)
  if (next.every((id, i) => id === data.memberIds[i])) return { ok: true, state }
  const updated: NodeRecord<'group'> = {
    ...groupNode,
    data: { ...data, memberIds: next },
    updatedAt: Date.now(),
  }
  return { ok: true, state: { ...state, nodes: { ...state.nodes, [groupId]: updated } } }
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
  // 被删节点如果被归纳卡引用：只把引用摘掉（不连坐归纳卡，也不动别的行）。
  for (const [nid, n] of Object.entries(nodes)) {
    if (n.kind !== 'group') continue
    const data = n.data as GroupData
    if (!data.memberIds.includes(id)) continue
    nodes[nid] = {
      ...n,
      data: { ...data, memberIds: data.memberIds.filter((memberId) => memberId !== id) },
      updatedAt: Date.now(),
    }
  }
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
        // 只断开来源节点，完整注解载荷必须留在知识库里
        const { sourceNodeId: _source, ...rest } = k
        return rest
      })
    }
  }

  return {
    ok: true,
    state: { ...state, goals, nodes, edges, positions, tmp, drafts, docScroll, favorites, knowledge },
    snapshot,
  }
}
