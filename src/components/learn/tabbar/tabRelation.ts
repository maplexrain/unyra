/*
 * This file owns the **knowledge-graph relation** between tabs: along store.edges, compute
 * the shortest topological distance between two nodes, then classify a tab accordingly
 * (parent / child / same node / unrelated).
 *
 * Two consumers: the corner icon and hover note on the tab (TabItem in TabStrip), and the
 * context menu's 'close parent / child / unrelated' (TabBarMenu). Pure functions, no React;
 * the two BFS results are cached by edges + base node (WeakMap), shared by menu and bar.
 */

import type { LearnStore, LearnTab, TabRef } from '../../../learn/types'
import { tabNodeId } from '../../../learn/tabs'
import type { NodeEdge } from '../../../learn/v4/types'
import { getEdges } from '../../../learn/v4/selectors'

/**
 * Shortest topological distance from fromNodeId to toNodeId along the directed edges in
 * store.edges. edge.from is the parent (upstream node), edge.to the child (downstream node).
 * Adjacent parent-child is 1, grandparent-grandchild 2, great-grandparent 3, and so on; returns
 * null if unreachable.
 */
export function directedDistance(
  store: LearnStore,
  fromNodeId: string,
  toNodeId: string,
): number | null {
  if (fromNodeId === toNodeId) return 0
  const edges = getEdges(store)
  if (!edges.length) return null

  // Build an adjacency-list index to avoid a linear scan of the whole edge set on every BFS step
  const adj = new Map<string, string[]>()
  for (const edge of edges) {
    let list = adj.get(edge.from)
    if (!list) {
      list = []
      adj.set(edge.from, list)
    }
    list.push(edge.to)
  }

  const visited = new Set<string>([fromNodeId])
  const queue: Array<[string, number]> = [[fromNodeId, 0]]

  while (queue.length > 0) {
    const [current, dist] = queue.shift()!
    const neighbors = adj.get(current)
    if (!neighbors) continue
    for (const next of neighbors) {
      if (next === toNodeId) {
        return dist + 1
      }
      if (!visited.has(next)) {
        visited.add(next)
        queue.push([next, dist + 1])
      }
    }
  }

  return null
}

export type TabRelationKind = 'none' | 'parent' | 'child' | 'same-node'

export interface TabRelation {
  kind: TabRelationKind
  depth: number
}

export function isTeachDocTab(ref: TabRef): boolean {
  return ref.kind === 'teach' || (ref.kind as string) === 'doc'
}

/**
 * Compute the topological relation distance between the base node and every node in the
 * knowledge graph in one pass. Run one single-source BFS each over the forward and reverse
 * adjacency lists, O(V + E), avoiding 2*N full-graph traversals repeated for N tabs.
 */
const distanceMapsCache = new WeakMap<
  readonly NodeEdge[],
  Map<string, { ancestorDistMap: Map<string, number>; descendantDistMap: Map<string, number> }>
>()

export function buildDirectedDistanceMaps(
  edges: readonly NodeEdge[] | null | undefined,
  baseNodeId: string | null | undefined,
): { ancestorDistMap: Map<string, number>; descendantDistMap: Map<string, number> } {
  const empty = { ancestorDistMap: new Map<string, number>(), descendantDistMap: new Map<string, number>() }
  if (!baseNodeId || !edges || edges.length === 0) {
    return empty
  }

  let nodeCache = distanceMapsCache.get(edges)
  if (!nodeCache) {
    nodeCache = new Map()
    distanceMapsCache.set(edges, nodeCache)
  }
  const cached = nodeCache.get(baseNodeId)
  if (cached) return cached

  const ancestorDistMap = new Map<string, number>()
  const descendantDistMap = new Map<string, number>()

  const forwardAdj = new Map<string, string[]>()
  const reverseAdj = new Map<string, string[]>()
  for (const edge of edges) {
    let fList = forwardAdj.get(edge.from)
    if (!fList) {
      fList = []
      forwardAdj.set(edge.from, fList)
    }
    fList.push(edge.to)

    let rList = reverseAdj.get(edge.to)
    if (!rList) {
      rList = []
      reverseAdj.set(edge.to, rList)
    }
    rList.push(edge.from)
  }

  // 1. Forward BFS: descend from baseNodeId to find descendants
  const descQueue: Array<[string, number]> = [[baseNodeId, 0]]
  const descVisited = new Set<string>([baseNodeId])
  while (descQueue.length > 0) {
    const [curr, d] = descQueue.shift()!
    if (d > 0) descendantDistMap.set(curr, d)
    const nexts = forwardAdj.get(curr)
    if (nexts) {
      for (const next of nexts) {
        if (!descVisited.has(next)) {
          descVisited.add(next)
          descQueue.push([next, d + 1])
        }
      }
    }
  }

  // 2. Reverse BFS: ascend from baseNodeId to find ancestors
  const ancQueue: Array<[string, number]> = [[baseNodeId, 0]]
  const ancVisited = new Set<string>([baseNodeId])
  while (ancQueue.length > 0) {
    const [curr, d] = ancQueue.shift()!
    if (d > 0) ancestorDistMap.set(curr, d)
    const prevs = reverseAdj.get(curr)
    if (prevs) {
      for (const prev of prevs) {
        if (!ancVisited.has(prev)) {
          ancVisited.add(prev)
          ancQueue.push([prev, d + 1])
        }
      }
    }
  }

  const result = { ancestorDistMap, descendantDistMap }
  nodeCache.set(baseNodeId, result)
  return result
}

export function computeTabRelationWithMaps(
  targetTab: LearnTab,
  baseTab: LearnTab | null,
  ancestorDistMap: Map<string, number>,
  descendantDistMap: Map<string, number>,
): TabRelation {
  if (!baseTab || targetTab.id === baseTab.id) return { kind: 'none', depth: 0 }

  const bNodeId = tabNodeId(baseTab.ref)
  const tNodeId = tabNodeId(targetTab.ref)
  if (!bNodeId || !tNodeId) return { kind: 'none', depth: 0 }

  // Peripheral tabs of the same node (e.g. outline, notes, exam record, super doc)
  if (tNodeId === bNodeId) {
    return { kind: 'same-node', depth: 0 }
  }

  // Cross-node arrows and levels apply only to teaching docs (kind === 'teach' in TabRef)
  if (!isTeachDocTab(targetTab.ref)) {
    return { kind: 'none', depth: 0 }
  }

  const ancDist = ancestorDistMap.get(tNodeId)
  if (ancDist !== undefined && ancDist > 0) {
    return { kind: 'parent', depth: Math.min(ancDist, 4) }
  }

  const descDist = descendantDistMap.get(tNodeId)
  if (descDist !== undefined && descDist > 0) {
    return { kind: 'child', depth: Math.min(descDist, 4) }
  }

  return { kind: 'none', depth: 0 }
}

export function computeTabRelation(
  targetTab: LearnTab,
  baseTab: LearnTab | null,
  store: LearnStore | null | undefined,
): TabRelation {
  if (!baseTab || !store || targetTab.id === baseTab.id) return { kind: 'none', depth: 0 }

  const bNodeId = tabNodeId(baseTab.ref)
  const tNodeId = tabNodeId(targetTab.ref)
  if (!bNodeId || !tNodeId) return { kind: 'none', depth: 0 }

  // Peripheral tabs of the same node (e.g. outline, notes, exam record, super doc)
  if (tNodeId === bNodeId) {
    return { kind: 'same-node', depth: 0 }
  }

  // Cross-node arrows and levels apply only to teaching docs (kind === 'teach' in TabRef)
  if (!isTeachDocTab(targetTab.ref)) {
    return { kind: 'none', depth: 0 }
  }

  // Upstream node (parent, grandparent, great-grandparent, etc.): a path from tNodeId to bNodeId exists along edges
  const ancestorDist = directedDistance(store, tNodeId, bNodeId)
  if (ancestorDist !== null && ancestorDist > 0) {
    return { kind: 'parent', depth: Math.min(ancestorDist, 4) }
  }

  // Downstream node (child, grandchild, great-grandchild, etc.): a path from bNodeId to tNodeId exists along edges
  const descendantDist = directedDistance(store, bNodeId, tNodeId)
  if (descendantDist !== null && descendantDist > 0) {
    return { kind: 'child', depth: Math.min(descendantDist, 4) }
  }

  return { kind: 'none', depth: 0 }
}
