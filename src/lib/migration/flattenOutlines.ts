/**
 * Migration 6: **flatten away the outline node layer**.
 *
 * Outline nodes used to be the relay layer of 'parent doc → outline → section doc':
 * section docs claimed target items in the outline via `edge.slot`. The topology no
 * longer needs this relay; the migration attaches each outline's child nodes directly
 * under its outline parent and deletes the outline node itself.
 *
 * ## Rules
 * 1. Top-level outlines (parent isn't an outline): parent = the new parent; nested
 *    outlines float up recursively, and all real children attach to this top-level
 *    parent;
 * 2. An outline with no parent: delete only the outline itself, keep children free
 *    standing, don't invent a parent edge;
 * 3. Child order replays in `outline.data.children` order; unregistered edges go
 *    after;
 * 4. Also tighten 'one node has at most one upstream': for nodes in old data with
 *    multiple incoming edges, keep the one just attached by the migration (or the
 *    first in the edge table if none), delete the rest;
 * 5. Deleted outline node originals are saved to `goals/{goalId}/legacy-outlines.json`,
 *    so target titles / summaries / guides aren't silently lost and can be manually
 *    recovered when needed.
 *
 * ## Idempotent
 * Skip outright when there are no `kind === 'outline'` nodes; re-running changes no
 * file.
 */

import type { MigrationContext, MigrationScript, MigrationStepResult } from './types'
import type { GoalRecord, NodeEdge, NodeRecord, V4GraphSlice } from '../../learn/v4/types'
import { diffPersistOps, hydrateV4Goals } from '../../learn/v4/persist'
import { goalDir } from '../../learn/v4/paths'

/** Outline node from old data (the type was removed from NodeKind; read with a local shape during migration). */
interface LegacyOutlineItem {
  key: string
  title: string
  summary: string
}

interface LegacyOutlineData {
  intro: string
  children: LegacyOutlineItem[]
  guide?: string
}

type LegacyOutlineNode = Omit<NodeRecord, 'kind' | 'data'> & {
  kind: 'outline'
  data: LegacyOutlineData
}

export interface FlattenOutlinesResult {
  state: V4GraphSlice
  /** Deleted outline node (saved by original node object, for the migration to write its backup) */
  removedOutlines: LegacyOutlineNode[]
  removedOutlineIds: string[]
  /** Among real children, the number of edges successfully attached to a parent */
  attached: number
  /** Number of real children with no parent to attach to, left free-standing */
  orphaned: number
  /** Number of incoming edges removed by the 'single upstream' tightening */
  droppedParentEdges: number
}

function isOutline(node: NodeRecord | undefined): boolean {
  return (node?.kind as string | undefined) === 'outline'
}

/**
 * Pure function: input a V4 graph, output the graph after outline flattening.
 *
 * Doesn't read/write disk, for direct unit-test assertions on edges and nodes; the
 * migration script only handles hydrate / persist.
 */
export function flattenOutlines(state: V4GraphSlice): FlattenOutlinesResult {
  const nodes = { ...state.nodes }
  const removedOutlines: LegacyOutlineNode[] = []
  const removedOutlineIds: string[] = []
  const outlineIds = new Set<string>()

  for (const node of Object.values(nodes)) {
    if (!isOutline(node)) continue
    const outline = node as unknown as LegacyOutlineNode
    outlineIds.add(outline.id)
    removedOutlines.push(outline)
    removedOutlineIds.push(outline.id)
  }

  if (!outlineIds.size) {
    return {
      state,
      removedOutlines,
      removedOutlineIds,
      attached: 0,
      orphaned: 0,
      droppedParentEdges: 0,
    }
  }

  const incoming = new Map<string, NodeEdge[]>()
  const outgoing = new Map<string, NodeEdge[]>()
  for (const edge of state.edges) {
    if (!nodes[edge.from] || !nodes[edge.to]) continue
    const ins = incoming.get(edge.to) ?? []
    ins.push(edge)
    incoming.set(edge.to, ins)
    const outs = outgoing.get(edge.from) ?? []
    outs.push(edge)
    outgoing.set(edge.from, outs)
  }

  const firstParent = (id: string): NodeEdge | undefined => incoming.get(id)?.[0]

  /** Top-level parent without an outline; walk the outline parent chain up as far as it goes. */
  const topParentOf = (outlineId: string): string | null => {
    const seen = new Set<string>([outlineId])
    let cur = outlineId
    for (;;) {
      const parent = firstParent(cur)?.from
      if (!parent || seen.has(parent)) return null
      if (!isOutline(nodes[parent])) return parent
      seen.add(parent)
      cur = parent
    }
  }

  const hasOutlineAncestor = (outlineId: string): boolean => {
    const seen = new Set<string>([outlineId])
    let cur = outlineId
    for (;;) {
      const parent = firstParent(cur)?.from
      if (!parent || seen.has(parent)) return false
      if (isOutline(nodes[parent])) return true
      seen.add(parent)
      cur = parent
    }
  }

  /**
   * All replacement edges replayed by one top-level outline.
   *
   * Nested outlines produce no edges of their own; their internal real nodes float up
   * recursively to `targetParent`.
   */
  const orderedChildEdges = (outline: LegacyOutlineNode): NodeEdge[] => {
    const outs = outgoing.get(outline.id) ?? []
    const data = outline.data
    const items = Array.isArray(data.children) ? data.children : []
    const bySlot = new Map<string, NodeEdge>()
    const byLegacyKey = new Map<string, NodeEdge>()
    for (const edge of outs) {
      if (edge.slot) bySlot.set(edge.slot, edge)
      const child = nodes[edge.to]
      if (child?.legacyKey) byLegacyKey.set(child.legacyKey, edge)
    }
    const used = new Set<NodeEdge>()
    const ordered: NodeEdge[] = []
    for (const item of items) {
      const edge = bySlot.get(item.key) ?? byLegacyKey.get(item.key)
      if (!edge || used.has(edge)) continue
      used.add(edge)
      ordered.push(edge)
    }
    for (const edge of outs) {
      if (used.has(edge)) continue
      used.add(edge)
      ordered.push(edge)
    }
    return ordered
  }

  const replacementEdgesOf = (outlineId: string, targetParent: string | null): NodeEdge[] => {
    const outline = nodes[outlineId] as unknown as LegacyOutlineNode
    const out: NodeEdge[] = []
    const seenChildren = new Set<string>()
    for (const edge of orderedChildEdges(outline)) {
      const child = nodes[edge.to]
      if (!child) continue
      if (isOutline(child)) {
        out.push(...replacementEdgesOf(child.id, targetParent))
        continue
      }
      if (!targetParent || targetParent === child.id) continue
      if (seenChildren.has(child.id)) continue
      seenChildren.add(child.id)
      out.push({ from: targetParent, to: child.id, createdAt: edge.createdAt })
    }
    return out
  }

  // Replay only from top-level outlines with no outline ancestor; nested outlines are covered by recursion.
  const replacements = new Map<string, NodeEdge[]>()
  for (const outline of removedOutlines) {
    if (hasOutlineAncestor(outline.id)) continue
    replacements.set(outline.id, replacementEdgesOf(outline.id, topParentOf(outline.id)))
  }

  const nextEdges: NodeEdge[] = []
  const inserted = new Set<string>()
  const pushReplacement = (outlineId: string): void => {
    if (inserted.has(outlineId)) return
    inserted.add(outlineId)
    nextEdges.push(...(replacements.get(outlineId) ?? []))
  }

  for (const edge of state.edges) {
    if (outlineIds.has(edge.from)) {
      pushReplacement(edge.from)
      continue
    }
    if (outlineIds.has(edge.to)) continue
    // The outline layer no longer exists; clear the historical slot field too; new connections carry no slot.
    nextEdges.push({ from: edge.from, to: edge.to, createdAt: edge.createdAt })
  }
  for (const outlineId of replacements.keys()) pushReplacement(outlineId)

  // Keep only one edge per from/to pair; replacement edges take priority over old edges (first to appear, so kept first).
  const byPair = new Set<string>()
  const deduped: NodeEdge[] = []
  for (const edge of nextEdges) {
    const key = `${edge.from}\u0000${edge.to}`
    if (byPair.has(key)) continue
    byPair.add(key)
    deduped.push(edge)
  }

  // Record the 'parent edge just attached by the migration'; keep it first when tightening multiple upstreams.
  const forcedParent = new Map<string, string>()
  for (const list of replacements.values()) {
    for (const edge of list) if (!forcedParent.has(edge.to)) forcedParent.set(edge.to, edge.from)
  }

  const incomingAfter = new Map<string, NodeEdge[]>()
  for (const edge of deduped) {
    const list = incomingAfter.get(edge.to) ?? []
    list.push(edge)
    incomingAfter.set(edge.to, list)
  }

  let droppedParentEdges = 0
  const keepEdge = new Set<NodeEdge>()
  for (const [nodeId, list] of incomingAfter) {
    if (list.length <= 1) {
      for (const edge of list) keepEdge.add(edge)
      continue
    }
    const preferredFrom = forcedParent.get(nodeId)
    const keep = (preferredFrom && list.find((e) => e.from === preferredFrom)) || list[0]
    keepEdge.add(keep)
    droppedParentEdges += list.length - 1
  }
  const finalEdges = deduped.filter((edge) => keepEdge.has(edge))

  for (const id of removedOutlineIds) delete nodes[id]
  const positions = { ...state.positions }
  for (const id of removedOutlineIds) delete positions[id]

  // Extreme case: the root doc itself is an outline — redirect to the first real child; null if none.
  const goals: GoalRecord[] = state.goals.map((goal) => {
    if (!goal.rootNodeId || !outlineIds.has(goal.rootNodeId)) return goal
    const fallback = finalEdges.find((e) => e.from === goal.rootNodeId)?.to ?? null
    return { ...goal, rootNodeId: fallback }
  })

  let attached = 0
  let orphaned = 0
  for (const list of replacements.values()) attached += list.length
  for (const outline of removedOutlines) {
    for (const edge of orderedChildEdges(outline)) {
      const child = nodes[edge.to]
      if (!child || isOutline(child)) continue
      if (!topParentOf(outline.id)) orphaned += 1
    }
  }

  return {
    state: {
      ...state,
      goals,
      nodes,
      edges: finalEdges,
      positions,
    },
    removedOutlines,
    removedOutlineIds,
    attached,
    orphaned,
    droppedParentEdges,
  }
}

function storageOf(ctx: MigrationContext) {
  return {
    listDir: (rel: string) => ctx.storage.listDir(`${ctx.userDir}/${rel}`),
    readJson: <T>(rel: string) => ctx.storage.readJson<T>(`${ctx.userDir}/${rel}`),
  }
}

export const flattenOutlineLayer: MigrationScript = {
  step: 6,
  id: 'm6-flatten-outlines',
  title: '抹平大纲节点',
  summary: '把大纲节点的子节点直接挂到它的父节点下，删除大纲节点这一层；顺带收敛为单上游。',
  changes: [
    '父文档 → 大纲 → 章节文档 改为 父文档 → 章节文档',
    '嵌套大纲递归上浮，子节点顺序按大纲目标项重放',
    '大纲节点文件删除；原文备份到 goals/{goalId}/legacy-outlines.json',
    '历史多上游节点收敛为一条上游边',
    '边上的 slot 字段清除',
  ],
  async migrate(ctx: MigrationContext): Promise<MigrationStepResult> {
    const modifiedFiles: string[] = []
    const before = await hydrateV4Goals(storageOf(ctx))
    const result = flattenOutlines(before)
    if (!result.removedOutlineIds.length) {
      ctx.log('没有大纲节点，本步跳过')
      return { ok: true, step: 6, modifiedFiles, details: '没有大纲节点，跳过（幂等）' }
    }

    // Back up the outline original before changing the graph: even if the later disk write fails, target summaries are still there.
    const byGoal = new Map<string, LegacyOutlineNode[]>()
    for (const outline of result.removedOutlines) {
      const list = byGoal.get(outline.goalId) ?? []
      list.push(outline)
      byGoal.set(outline.goalId, list)
    }
    for (const [goalId, outlines] of byGoal) {
      const rel = `${goalDir(goalId)}/legacy-outlines.json`
      const ok = await ctx.storage.writeJson(`${ctx.userDir}/${rel}`, {
        version: 1,
        migratedAt: Date.now(),
        outlines,
      })
      if (!ok) {
        return { ok: false, step: 6, modifiedFiles, error: `备份大纲原文失败：${rel}` }
      }
      modifiedFiles.push(rel)
    }

    const plan = diffPersistOps(before, result.state)
    for (const op of plan.writes) {
      const ok = await ctx.storage.writeJson(`${ctx.userDir}/${op.rel}`, op.json)
      if (!ok) return { ok: false, step: 6, modifiedFiles, error: `写入 ${op.rel} 失败` }
      modifiedFiles.push(op.rel)
    }
    for (const rel of plan.removes) {
      const ok = await ctx.storage.removePath(`${ctx.userDir}/${rel}`)
      if (!ok) return { ok: false, step: 6, modifiedFiles, error: `删除 ${rel} 失败` }
      modifiedFiles.push(rel)
    }

    ctx.log(
      `抹平 ${result.removedOutlineIds.length} 个大纲节点，挂回 ${result.attached} 个真实子节点，` +
        `游离 ${result.orphaned} 个，收敛多上游 ${result.droppedParentEdges} 条`,
    )
    return {
      ok: true,
      step: 6,
      modifiedFiles,
      details:
        `删除大纲 ${result.removedOutlineIds.length} 个；挂回子节点 ${result.attached} 个；` +
        `无父可挂 ${result.orphaned} 个；收敛多上游 ${result.droppedParentEdges} 条`,
    }
  },
}
