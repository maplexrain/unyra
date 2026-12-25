/**
 * Pure state operators: create / update / connect / delete.
 *
 * All take "old state in, new state out"; no disk write, no disk read, no React
 * touch. Persistence computes the dirty set by reference comparison in `persist.ts`;
 * undo snapshots come from `undo.ts`.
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
  /** Optional semantic tag list, for the tags filter in node.search */
  tags?: string[]
  data?: unknown
  /** Attach under this parent once created (optional) */
  parentId?: string
  /** Explicit id (used when migration reuses an old id; omitted generates a UUID) */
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

/** Legacy compatibility: data.annotations are annotation bodies, unified into the target knowledge base */
function legacyAnnotationsOf(data: unknown): Annotation[] | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined
  const raw = (data as { annotations?: unknown }).annotations
  return Array.isArray(raw) ? sanitizeAnnotationList(raw) : undefined
}

/** Create node: run the type's own createData first, then (optionally) create one edge */
export function createNode(state: V4GraphSlice, input: CreateNodeInput): CreateResult {
  const goal = state.goals.find((g) => g.id === input.goalId)
  if (!goal) return { ok: false, error: `Goal ${input.goalId} does not exist` }
  const title = input.title.trim()
  if (!title) return { ok: false, error: 'Node title cannot be empty' }
  const legacyAnnotations = legacyAnnotationsOf(input.data)
  const spec = getKindSpec(input.kind)
  const created = spec.createData(input.data ?? {})
  if (!created.ok || created.data === undefined) return { ok: false, error: created.error ?? 'Invalid data' }
  const id = input.id ?? crypto.randomUUID()
  // The id becomes nodes/{id}.json directly: colons, slashes, backslashes on Windows are either treated as drive letters
  // or path separators, or are NTFS illegal characters, so explicit ids accept only plain alphanumerics and hyphen.
  if (!isBareId(id)) return { ok: false, error: `Node id "${id}" is not a valid path segment` }
  if (state.nodes[id]) return { ok: false, error: `Node id ${id} is already taken` }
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

/** Update node: type's own validation → swap title/data → type's own cleanup (e.g. annotations deriving the knowledge base) */
export function updateNode(state: V4GraphSlice, id: string, patch: NodePatch, ctx?: ValidateCtx): UpdateResult {
  const node = state.nodes[id]
  if (!node) return { ok: false, error: `Node ${id} does not exist` }
  if (patch.title !== undefined && !patch.title.trim()) return { ok: false, error: 'Node title cannot be empty' }
  const legacyAnnotations = legacyAnnotationsOf(patch.data)
  const spec = getKindSpec(node.kind)
  const checked = spec.validateUpdate?.(node, patch, state, ctx)
  if (checked && !checked.ok) return { ok: false, error: checked.error ?? 'Update rejected' }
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

/** Connect: all constraints belong to `canConnect`; here only one edge lands */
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
   * Connecting to a group card means changing the parent of **all embedded nodes** in
   * the group card together.
   *
   * The group card and members are sibling nodes at the data level; on canvas members
   * show only one row inside the group card. So when a parent node connects to the group
   * card, landing only one `from → group` edge leaves members' real parent unchanged,
   * and readers think "the parent connected only to the group card, not to the people
   * inside". User line: all members in the group card bind this parent as their
   * parent.
   *
   * Each node still has one upstream: members' original incoming edges are detached
   * first, then attached to the new parent. If any member would form a cycle, the whole
   * connection is rejected — no half-finished job.
   */
  const group = state.nodes[to]
  if (group?.kind === 'group') {
    const memberIds = (group.data as GroupData).memberIds ?? []
    for (const memberId of memberIds) {
      if (memberId === to) continue
      const member = state.nodes[memberId]
      if (!member || member.kind === 'group') continue
      if (memberId === from) {
        return { ok: false, error: `Group "${group.title}" contains the upstream node itself; cannot connect this way` }
      }
      const withoutOldParent: V4GraphSlice = {
        ...next,
        edges: next.edges.filter((e) => e.to !== memberId),
      }
      const memberCheck = canConnect(withoutOldParent, from, memberId)
      if (!memberCheck.ok) {
        return {
          ok: false,
          error: `Group member "${member.title}" cannot attach under "${state.nodes[from]?.title ?? from}": ${memberCheck.reason}`,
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
    // Connecting to a group card attaches parent edges to members in sync; removing this line must detach members' same-source parent edges too,
    // otherwise members invisible on canvas keep hanging under the old parent.
    if (memberIds && e.from === from && memberIds.has(e.to)) return false
    return true
  })
  return edges.length === state.edges.length ? state : { ...state, edges }
}

type GroupOpResult = { ok: true; state: V4GraphSlice } | { ok: false; error: string }

/**
 * Collect a real node into a group card.
 *
 * **Only change group.data.memberIds and the necessary "same-parent" structure; do
 * not touch the node's business data, edges, or downstream.** The group node and
 * embedded node must be siblings under the same parent:
 * - Both detached: collect directly;
 * - One already has parent P, the other detached: hang the detached one under P (add
 *   one parent-child edge only);
 * - Both same parent: collect directly;
 * - Different parents: reject (no secret relocation).
 *
 * The member's own edges still originate from / land on real nodes; the grouping
 * itself produces no edges, and the group card itself can still have 1 upstream and
 * any number of downstream like a plain node.
 */
export function addGroupMember(state: V4GraphSlice, groupId: string, memberId: string): GroupOpResult {
  const group = state.nodes[groupId]
  const member = state.nodes[memberId]
  if (!group || group.kind !== 'group') return { ok: false, error: 'Group node does not exist' }
  if (!member) return { ok: false, error: 'Node to group does not exist' }
  if (group.goalId !== member.goalId) return { ok: false, error: 'Cannot group across different goals' }
  if (member.kind === 'group') return { ok: false, error: 'A group node cannot be nested inside another group node' }
  if (groupId === memberId) return { ok: false, error: 'A group node cannot group itself' }
  if (state.goals.some((g) => g.rootNodeId === memberId)) {
    return { ok: false, error: 'Goal root node cannot be added to a group' }
  }
  const data = group.data as GroupData
  if (data.memberIds.includes(memberId)) return { ok: true, state }

  // One node belongs to one group card: if it is found in another group card first, reject, to avoid referencing two copies.
  for (const n of Object.values(state.nodes)) {
    if (n.kind === 'group' && n.id !== groupId && (n.data as GroupData).memberIds.includes(memberId)) {
      return { ok: false, error: `"${member.title}" is already in another group card` }
    }
  }

  const groupParents = parentsOf(state, groupId)
  const memberParents = parentsOf(state, memberId)
  if (groupParents.length > 1) return { ok: false, error: 'The group node has multiple parents; straighten the hierarchy before grouping' }
  if (memberParents.length > 1) return { ok: false, error: 'This node has multiple parents; straighten the hierarchy before grouping' }
  if (groupParents.length && memberParents.length && groupParents[0] !== memberParents[0]) {
    return { ok: false, error: 'This node and the group node have different parents: grouping only collects siblings or parentless nodes' }
  }
  if (groupParents[0] === memberId) {
    return { ok: false, error: 'Cannot add the group node\'s own parent into it' }
  }

  let next = state
  const now = Date.now()
  if (!groupParents.length && memberParents.length) {
    // Node already has a parent, group card still detached: let the group card adopt this parent, the two become siblings.
    const check = canConnect(next, memberParents[0], groupId)
    if (!check.ok) return { ok: false, error: check.reason }
    next = pushEdge(next, { from: memberParents[0], to: groupId, createdAt: now })
  } else if (groupParents.length && !memberParents.length) {
    // Group card already has a parent, node still detached: hang the node under the same parent.
    const check = canConnect(next, groupParents[0], memberId)
    if (!check.ok) return { ok: false, error: check.reason }
    next = pushEdge(next, { from: groupParents[0], to: memberId, createdAt: now })
  }

  const current = next.nodes[groupId]
  if (!current || current.kind !== 'group') return { ok: false, error: 'Group node does not exist' }
  const currentGroup = current as NodeRecord<'group'>
  const currentData = currentGroup.data
  const updated: NodeRecord<'group'> = {
    ...currentGroup,
    data: { ...currentData, memberIds: [...currentData.memberIds, memberId] },
    updatedAt: now,
  }
  return { ok: true, state: { ...next, nodes: { ...next.nodes, [groupId]: updated } } }
}

/** Remove one reference from a group card; hierarchy and the removed node's edges are untouched. */
export function removeGroupMember(state: V4GraphSlice, groupId: string, memberId: string): GroupOpResult {
  const group = state.nodes[groupId]
  if (!group || group.kind !== 'group') return { ok: false, error: 'Group node does not exist' }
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
 * Manually sort references in a group card: only reorder `memberIds`; no node, edge,
 * or business data changes. `toIndex` is "the subscript this member should sit at
 * after dragging to the target position"; out-of-range clamps to the first / last
 * end automatically.
 */
export function reorderGroupMember(
  state: V4GraphSlice,
  groupId: string,
  memberId: string,
  toIndex: number,
): GroupOpResult {
  const group = state.nodes[groupId]
  if (!group || group.kind !== 'group') return { ok: false, error: 'Group node does not exist' }
  const groupNode = group as NodeRecord<'group'>
  const data = groupNode.data
  const from = data.memberIds.indexOf(memberId)
  if (from < 0) return { ok: false, error: 'This node is not in this group card' }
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
 * Delete node: no collateral on child nodes (they become detached), and clean the 4
 * legacy leaks that follow it **in one pass**.
 *
 * `knowledge` choice: **keep the term, only null sourceNodeId**. Reason: the term is
 * a glossary accumulated by the user while reading; deleting the document does not
 * mean "this term should not appear again"; conversely, deleting the term silently
 * loses user assets.
 */
export function deleteNode(state: V4GraphSlice, id: string): DeleteResult {
  const node = state.nodes[id]
  if (!node) return { ok: false, error: `Node ${id} does not exist` }
  const snapshot = captureDeleteUndo(state, id)

  const nodes = { ...state.nodes }
  delete nodes[id]
  // If the deleted node is referenced by a group card: detach only the reference (no collateral on the group card, other rows untouched).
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

  // Target no longer has a "root document": deleting any node only removes it from the graph; siblings are not auto-promoted;
  // Legacy data still pointing at the deleted node: clear only the residual pointer, no migration.
  const goals = state.goals.some((g) => g.rootNodeId === id)
    ? state.goals.map((g) => (g.rootNodeId === id ? { ...g, rootNodeId: null, updatedAt: Date.now() } : g))
    : state.goals

  const positions = { ...state.positions }
  delete positions[id]
  // 数据中转站是目标级的，删节点不动它（只有删目标才清空，见 goalOps）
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
        // Detach only the source node; the full annotation payload must stay in the knowledge base
        const { sourceNodeId: _source, ...rest } = k
        return rest
      })
    }
  }

  return {
    ok: true,
    state: { ...state, goals, nodes, edges, positions, drafts, docScroll, favorites, knowledge },
    snapshot,
  }
}
