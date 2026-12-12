/**
 * 图查询与连接约束——**拓扑的单一真相**。
 *
 * 只有一张 `edges` 数组，索引按数组引用挂在 WeakMap 上（数组不可变，引用一变就是新的一份）。
 * 连接规则只有一条拓扑约束：**每个节点最多一个上游，下游不限**；任何类型之间都能连。
 * 另外守住三条底线：不连自己、不跨目标、不成环。
 */

import type { NodeEdge, NodeKind, NodeRecord, V4GraphCore } from './types'

interface AdjacencyIndex {
  out: Map<string, NodeEdge[]>
  in: Map<string, NodeEdge[]>
}

const INDEX = new WeakMap<NodeEdge[], AdjacencyIndex>()

function buildIndex(edges: NodeEdge[]): AdjacencyIndex {
  const out = new Map<string, NodeEdge[]>()
  const inn = new Map<string, NodeEdge[]>()
  for (const e of edges) {
    const o = out.get(e.from)
    if (o) o.push(e)
    else out.set(e.from, [e])
    const i = inn.get(e.to)
    if (i) i.push(e)
    else inn.set(e.to, [e])
  }
  return { out, in: inn }
}

export function indexOf(edges: NodeEdge[]): AdjacencyIndex {
  const cached = INDEX.get(edges)
  if (cached) return cached
  const built = buildIndex(edges)
  INDEX.set(edges, built)
  return built
}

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
 * 连接合法性：节点存在、不连自己、同目标、不成环、不重复；
 * **下游最多一个上游，上游的下游数量不限**。类型之间没有白名单。
 */
export function canConnect(state: V4GraphCore, from: string, to: string): ConnectCheck {
  const fromNode = state.nodes[from]
  const toNode = state.nodes[to]
  if (!fromNode) return fail(`上游节点 ${from} 不存在`)
  if (!toNode) return fail(`下游节点 ${to} 不存在`)
  if (from === to) return fail('节点不能连自己')
  if (fromNode.goalId !== toNode.goalId) return fail('跨目标不能连线')
  if (fromNode.kind === 'group') return fail('归纳节点只能被上级挂载，不能再向下游连线')
  if ((indexOf(state.edges).out.get(from) ?? []).some((e) => e.to === to)) {
    return fail('这条连线已经存在')
  }
  if (parentsOf(state, to).length > 0) {
    return fail(`「${toNode.title}」已经有上级了：每个节点只能有一个上游`)
  }
  if (wouldCreateCycle(state, from, to)) return fail('这条连线会成环')
  return { ok: true }
}

