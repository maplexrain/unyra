/**
 * Graph queries and connection constraints — **single truth of the topology**.
 *
 * There is one `edges` array; the index hangs on a WeakMap by array reference (arrays
 * are immutable: a changed reference means a new copy). The connection rule has one
 * topology constraint: **each node has at most one upstream, downstream unlimited**;
 * any type may connect. Three bottom lines are also held: no self-connection, no
 * cross-goal, no cycle.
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

/** Outgoing edges (who I point to) */
export function outEdgesOf(state: V4GraphCore, id: string): readonly NodeEdge[] {
  return indexOf(state.edges).out.get(id) ?? []
}

/** Incoming edges (who points to me) */
export function inEdgesOf(state: V4GraphCore, id: string): readonly NodeEdge[] {
  return indexOf(state.edges).in.get(id) ?? []
}

/** Direct parents (de-duplicated, in edge order) */
export function parentsOf(state: V4GraphCore, id: string): string[] {
  const seen = new Set<string>()
  for (const e of inEdgesOf(state, id)) seen.add(e.from)
  return [...seen]
}

/** Direct children (de-duplicated, in edge order) */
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

/** Free-floating = no upstream and not a goal root document (the goal entry is a projection, not an edge) */
export function isDetached(state: V4GraphCore, id: string): boolean {
  const node = state.nodes[id]
  if (!node) return false
  if (parentsOf(state, id).length > 0) return false
  const goal = state.goals.find((g) => g.id === node.goalId)
  return goal?.rootNodeId !== id
}

/** Can walking down from from get back to from (would adding from→to form a cycle) */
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
 * Connection legality: node exists, no self-connection, same goal, no cycle, no
 * duplicate; **downstream has at most one upstream, the upstream's downstream count is
 * unlimited**. There is no type whitelist.
 */
export function canConnect(state: V4GraphCore, from: string, to: string): ConnectCheck {
  const fromNode = state.nodes[from]
  const toNode = state.nodes[to]
  if (!fromNode) return fail(`Upstream node ${from} does not exist`)
  if (!toNode) return fail(`Downstream node ${to} does not exist`)
  if (from === to) return fail('A node cannot connect to itself')
  if (fromNode.goalId !== toNode.goalId) return fail('Cannot connect across goals')
  if (fromNode.kind === 'group') return fail('A group node can only be attached upstream, not connected downstream')
  if ((indexOf(state.edges).out.get(from) ?? []).some((e) => e.to === to)) {
    return fail('This edge already exists')
  }
  if (parentsOf(state, to).length > 0) {
    return fail(`"${toNode.title}" already has a parent: each node can have only one upstream`)
  }
  if (wouldCreateCycle(state, from, to)) return fail('This edge would create a cycle')
  return { ok: true }
}

