/**
 * Unified delete undo: one snapshot shape, no longer 12 variants.
 *
 * The snapshot records only the deleted node + its edges + its coordinates + the affected goal root
 * anchors; children are not punished with it (they just become detached), so the whole subtree
 * need not be stuffed into the snapshot.
 */

import type { DeleteUndoSnapshot, NodeEdge, V4GraphSlice } from './types'

export function captureDeleteUndo(state: V4GraphSlice, id: string): DeleteUndoSnapshot {
  const node = state.nodes[id]
  const edges = state.edges.filter((e) => e.from === id || e.to === id)
  const pos = state.positions[id]
  const rootFallbacks = state.goals
    .filter((g) => g.rootNodeId === id)
    .map((g) => ({ goalId: g.id, prevRootId: g.rootNodeId }))
  return {
    nodes: node ? [node] : [],
    edges,
    positions: pos ? { [id]: pos } : {},
    rootFallbacks,
  }
}

const edgeKey = (e: NodeEdge): string => `${e.from}\u0000${e.to}\u0000${e.slot ?? ''}`

export function applyDeleteUndo(state: V4GraphSlice, snapshot: DeleteUndoSnapshot): V4GraphSlice {
  const restoredIds = new Set(snapshot.nodes.map((n) => n.id))
  const nodes = { ...state.nodes }
  for (const n of snapshot.nodes) if (!nodes[n.id]) nodes[n.id] = n

  const existing = new Set(state.edges.map(edgeKey))
  const edges = [...state.edges]
  for (const e of snapshot.edges) {
    if (existing.has(edgeKey(e))) continue
    if (!nodes[e.from] || !nodes[e.to]) continue
    existing.add(edgeKey(e))
    edges.push(e)
  }

  const positions = { ...state.positions }
  for (const [id, p] of Object.entries(snapshot.positions)) if (restoredIds.has(id)) positions[id] = p

  let goals = state.goals
  for (const fb of snapshot.rootFallbacks) {
    if (fb.prevRootId && !restoredIds.has(fb.prevRootId)) continue
    goals = goals.map((g) => (g.id === fb.goalId ? { ...g, rootNodeId: fb.prevRootId, updatedAt: Date.now() } : g))
  }

  return { ...state, nodes, edges, positions, goals }
}
