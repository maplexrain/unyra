/**
 * 统一的删除撤销：**一种快照，不再有 12 种变体**。
 *
 * 快照只记「被删的那一个节点 + 它的边 + 它的坐标 + 受影响的目标根锚点」，
 * 子节点不连坐（它们只是变成游离），所以不需要把整棵子树塞进快照。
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
