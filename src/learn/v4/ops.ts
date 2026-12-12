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
    const check = canConnect(withNode, input.parentId, id, input.slot)
    if (!check.ok) return { ok: false, error: check.reason }
  }

  let next: V4GraphSlice = withNode
  if (input.parentId) next = pushEdge(next, { from: input.parentId, to: id, slot: input.slot, createdAt: now })
  if (legacyAnnotations) next = replaceNodeAnnotations(next, id, legacyAnnotations)
  const hint = input.kind === 'doc' && !input.slot ? misplacedChapterHint(next, input.parentId, title, id) : undefined
  return { ok: true, state: next, node: next.nodes[id] ?? node, ...(hint ? { diagnostics: [hint] } : {}) }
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

type GroupOpResult = { ok: true; state: V4GraphSlice } | { ok: false; error: string }

/**
 * 把一张非大纲节点收进归纳卡。
 *
 * **只改 group.data.memberIds 和必要的「同父」结构，不碰节点的业务数据、连线与下游。**
 * 归纳节点与被内嵌节点必须是同一父级下的兄弟：
 * - 两边都游离：直接收；
 * - 一边已有父级 P、另一边游离：把游离的那个挂到 P 下（只补一条父子边）；
 * - 两边同父：直接收；
 * - 两边父级不同：拒绝（不偷偷搬家）。
 *
 * 连线仍然从被内嵌节点出发 / 落到被内嵌节点上；归纳卡只是渲染层的中转。
 */
export function addGroupMember(state: V4GraphSlice, groupId: string, memberId: string): GroupOpResult {
  const group = state.nodes[groupId]
  const member = state.nodes[memberId]
  if (!group || group.kind !== 'group') return { ok: false, error: '归纳节点不存在' }
  if (!member) return { ok: false, error: '要归纳的节点不存在' }
  if (group.goalId !== member.goalId) return { ok: false, error: '跨目标不能归纳' }
  if (member.kind === 'outline') return { ok: false, error: '大纲节点有自己的目标项接口，不能收进归纳节点' }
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
