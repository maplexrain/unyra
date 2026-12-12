/**
 * 图查询与连接约束——**拓扑的单一真相**。
 *
 * 只有一张 `edges` 数组，索引按数组引用挂在 WeakMap 上（数组不可变，引用一变就是新的一份）。
 * 这里不写任何业务规则：连得上连不上，只看两端类型的 `allowedChildren` / `maxParents` / `getSlots`。
 */

import type { NodeEdge, NodeKind, NodeRecord, V4GraphCore } from './types'
import { getKindSpec } from './registry'

interface AdjacencyIndex {
  out: Map<string, NodeEdge[]>
  in: Map<string, NodeEdge[]>
  /** `${from}\u0000${slot}` → to（槽位唯一占用） */
  slots: Map<string, string>
}

const INDEX = new WeakMap<NodeEdge[], AdjacencyIndex>()

function buildIndex(edges: NodeEdge[]): AdjacencyIndex {
  const out = new Map<string, NodeEdge[]>()
  const inn = new Map<string, NodeEdge[]>()
  const slots = new Map<string, string>()
  for (const e of edges) {
    const o = out.get(e.from)
    if (o) o.push(e)
    else out.set(e.from, [e])
    const i = inn.get(e.to)
    if (i) i.push(e)
    else inn.set(e.to, [e])
    if (e.slot) slots.set(`${e.from}\u0000${e.slot}`, e.to)
  }
  return { out, in: inn, slots }
}

export function indexOf(edges: NodeEdge[]): AdjacencyIndex {
  const cached = INDEX.get(edges)
  if (cached) return cached
  const built = buildIndex(edges)
  INDEX.set(edges, built)
  return built
}

const slotId = (from: string, slot: string): string => `${from}\u0000${slot}`

/** 出边（我指向谁） */
export function outEdgesOf(state: V4GraphCore, id: string): readonly NodeEdge[] {
  return indexOf(state.edges).out.get(id) ?? []
}

/** 入边（谁指向我） */
export function inEdgesOf(state: V4GraphCore, id: string): readonly NodeEdge[] {
  return indexOf(state.edges).in.get(id) ?? []
}

/** 直接上级（去重、按边序） */
export function parentsOf(state: V4GraphCore, id: string): string[] {
  const seen = new Set<string>()
  for (const e of inEdgesOf(state, id)) seen.add(e.from)
  return [...seen]
}

/** 直接下级（去重、按边序） */
export function childrenOf(state: V4GraphCore, id: string): string[] {
  const seen = new Set<string>()
  for (const e of outEdgesOf(state, id)) seen.add(e.to)
  return [...seen]
}

export function childCountOf(state: V4GraphCore, id: string): number {
  return childrenOf(state, id).length
}

/** 某个槽位已经被谁认领 */
export function slotOwnerOf(state: V4GraphCore, from: string, slot: string): string | undefined {
  return indexOf(state.edges).slots.get(slotId(from, slot))
}

export function nodeOf(state: V4GraphCore, id: string): NodeRecord | undefined {
  return state.nodes[id]
}

export function kindOf(state: V4GraphCore, id: string): NodeKind | null {
  return state.nodes[id]?.kind ?? null
}

/** 游离 = 没有上游且不是目标根文档（目标入口是投影，不是边） */
export function isDetached(state: V4GraphCore, id: string): boolean {
  const node = state.nodes[id]
  if (!node) return false
  if (parentsOf(state, id).length > 0) return false
  const goal = state.goals.find((g) => g.id === node.goalId)
  return goal?.rootNodeId !== id
}

/** 从 from 往下走能不能走回 from（新增 from→to 会不会成环） */
export function wouldCreateCycle(state: V4GraphCore, from: string, to: string): boolean {
  if (from === to) return true
  const seen = new Set<string>([from])
  const stack = [to]
  while (stack.length) {
    const cur = stack.pop() as string
    if (cur === from) return true
    if (seen.has(cur)) continue
    seen.add(cur)
    for (const next of childrenOf(state, cur)) {
      if (next === from) return true
      if (!seen.has(next)) stack.push(next)
    }
  }
  return false
}

export type ConnectCheck = { ok: true } | { ok: false; reason: string }

const fail = (reason: string): ConnectCheck => ({ ok: false, reason })

/**
 * 连接合法性：一处判完——节点存在、不连自己、同目标、父类型允许这种子、
 * 子类型的上游数没满、槽位存在且未被别人占用、不成环。
 */
export function canConnect(state: V4GraphCore, from: string, to: string, slot?: string): ConnectCheck {
  const fromNode = state.nodes[from]
  const toNode = state.nodes[to]
  if (!fromNode) return fail(`上游节点 ${from} 不存在`)
  if (!toNode) return fail(`下游节点 ${to} 不存在`)
  if (from === to) return fail('节点不能连自己')
  if (fromNode.goalId !== toNode.goalId) return fail('跨目标不能连线')
  const fromSpec = getKindSpec(fromNode.kind)
  // 归纳节点只做视觉中转，不承载任何数据连线：要接就接它内嵌的真实节点。
  if (fromNode.kind === 'group') {
    return fail('归纳节点只做视觉归纳，连线请直接接被归纳的节点')
  }
  if (toNode.kind === 'group') {
    // 归纳节点本身可以有父级（和被归纳节点同父），但不认领任何目标项接口。
    if (slot !== undefined) return fail('归纳节点没有可认领的接入点，连线请接到被归纳的节点上')
    if (indexOf(state.edges).out.get(from)?.some((e) => e.to === to)) {
      return fail('这条连线已经存在')
    }
    // 作为子级时不受父类型 allowedChildren 限制：它只是挂在同一父级下的兄弟卡，
    // 真正的收纳对象仍要走自己的父子规则（见 ops.addGroupMember）。
    if (parentsOf(state, to).length >= getKindSpec('group').maxParents) {
      return fail('归纳只能有一个上级')
    }
    if (wouldCreateCycle(state, from, to)) return fail('这条连线会成环')
    return { ok: true }
  }
  if (!fromSpec.allowedChildren.includes(toNode.kind)) {
    return fail(`${fromSpec.label}下面不能挂${getKindSpec(toNode.kind).label}`)
  }
  if (indexOf(state.edges).out.get(from)?.some((e) => e.to === to)) {
    return fail('这条连线已经存在')
  }
  const toSpec = getKindSpec(toNode.kind)
  if (parentsOf(state, to).length >= toSpec.maxParents) {
    return fail(
      toSpec.maxParents === 1 ? `${toSpec.label}只能有一个上级` : `${toSpec.label}的上级已达上限`,
    )
  }
  if (slot !== undefined) {
    const slots = fromSpec.getSlots?.(fromNode)
    if (!slots) return fail(`${fromSpec.label}没有可认领的接口（slot）`)
    if (!slots.some((s) => s.key === slot)) return fail(`上游没有 key 为「${slot}」的目标项`)
    const owner = slotOwnerOf(state, from, slot)
    if (owner && owner !== to) return fail(`目标项「${slot}」已经被别的节点认领`)
  }
  if (wouldCreateCycle(state, from, to)) return fail('这条连线会成环')
  return { ok: true }
}

