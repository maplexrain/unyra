/**
 * 第 6 次迁移：**抹平大纲节点这一层**。
 *
 * 大纲节点原本是「父文档 → 大纲 → 章节文档」的中转层：章节文档通过
 * `edge.slot` 认领大纲里的目标项。现在拓扑不再需要这层中转，迁移把每个
 * 大纲的子节点直接挂到它的大纲父节点下，并删除大纲节点本身。
 *
 * ## 规则
 * 1. 顶层大纲（父节点不是大纲）的父节点 = 新父节点；嵌套大纲递归上浮，
 *    所有真实子节点都挂到这个顶层父节点；
 * 2. 没有父节点的大纲，只删除大纲本身，子节点保持游离，不凭空造父边；
 * 3. 子节点顺序按 `outline.data.children` 的顺序重放，没登记的边排后面；
 * 4. 顺带收敛「一个节点最多一个上游」：旧数据里有多条入边的节点，保留
 *    迁移刚挂上的那条（没有则保留边表里的第一条），其余删除；
 * 5. 被删除的大纲节点原文另存到 `goals/{goalId}/legacy-outlines.json`，
 *    目标项标题 / 摘要 / guide 不静默丢失，需要时还能人工找回。
 *
 * ## 幂等
 * 没有 `kind === 'outline'` 的节点就直接跳过，重跑不会改动任何文件。
 */

import type { MigrationContext, MigrationScript, MigrationStepResult } from './types'
import type { GoalRecord, NodeEdge, NodeRecord, V4GraphSlice } from '../../learn/v4/types'
import { diffPersistOps, hydrateV4Goals } from '../../learn/v4/persist'
import { goalDir } from '../../learn/v4/paths'

/** 旧数据里的大纲节点（类型已从 NodeKind 移除，迁移期用局部形状读取）。 */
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
  /** 被删除的大纲节点（按原节点对象保存，供迁移写备份） */
  removedOutlines: LegacyOutlineNode[]
  removedOutlineIds: string[]
  /** 真实子节点里，成功挂到父节点的边数 */
  attached: number
  /** 没有父节点可挂、只能保持游离的真实子节点数 */
  orphaned: number
  /** 因「单上游」被收敛掉的入边数 */
  droppedParentEdges: number
}

function isOutline(node: NodeRecord | undefined): boolean {
  return (node?.kind as string | undefined) === 'outline'
}

/**
 * 纯函数：输入一张 V4 图，输出抹平大纲后的图。
 *
 * 不读写磁盘，方便单测直接断言边与节点；迁移脚本只负责 hydrate / persist。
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

  /** 不含大纲的顶层父节点；沿着大纲父链一直向上找。 */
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
   * 一个顶层大纲重放出的全部替换边。
   *
   * 嵌套大纲不产生自己的边，直接把它内部的真实节点递归上浮到 `targetParent`。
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

  // 只从「没有大纲祖先」的顶层大纲开始重放；嵌套大纲由递归覆盖。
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
    // 大纲层已经不存在，历史 slot 字段一并清掉；新连线不再有槽位。
    nextEdges.push({ from: edge.from, to: edge.to, createdAt: edge.createdAt })
  }
  for (const outlineId of replacements.keys()) pushReplacement(outlineId)

  // 同一对 from/to 只留一条；替换边优先于旧边（先出现，所以先保留）。
  const byPair = new Set<string>()
  const deduped: NodeEdge[] = []
  for (const edge of nextEdges) {
    const key = `${edge.from}\u0000${edge.to}`
    if (byPair.has(key)) continue
    byPair.add(key)
    deduped.push(edge)
  }

  // 记录「迁移刚挂上的父边」，多上游收敛时优先保留它。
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

  // 极端情况下根文档本身是大纲：改指向第一个真实子节点；没有就置空。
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

    // 先备份大纲原文，再改图：即使后续写盘失败，目标项摘要也还在。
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
