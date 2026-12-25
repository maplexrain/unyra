/**
 * Adaptation layer between LearnStore and the V4GraphSlice: no entity translation — only flatten
 * / project UI ledgers.
 *
 * LearnStore itself is the V4 node table + edge table; here the goal-level coordinates / drafts
 * / scroll / favorites / knowledge base are flattened into the slice shape pure graph operators
 * need, and operator results are projected back onto the original fields.
 */
import type { LearnStore } from '../types'
import type { CardPos, LayoutMode, StructureMap } from '../structure'
import { tabIdNodeId } from '../tabs'
import type { FavoriteItem } from '../types/tabs'
import type { GoalKnowledgeItem } from '../types/knowledge'
import type { DraftEntry, GoalRecord, KnowledgeItem, NodeEdge, NodeRecord, V4GraphSlice } from './types'

const TAB_SUFFIXES = [':source', ':preview']

function nodeOfTab(tabId: string): string | null {
  const base = TAB_SUFFIXES.some((s) => tabId.endsWith(s))
    ? tabId.slice(0, tabId.lastIndexOf(':'))
    : tabId
  return tabIdNodeId(base)
}

export function graphOf(store: LearnStore): V4GraphSlice {
  const positions: Record<string, { x: number; y: number }> = {}
  const layoutModes: Record<string, LayoutMode> = {}
  for (const [goalId, map] of Object.entries(store.structure ?? {})) {
    if (map.layoutMode) layoutModes[goalId] = map.layoutMode
    for (const [id, pos] of Object.entries(map.positions)) positions[id] = { x: pos.x, y: pos.y }
  }
  const drafts: Record<string, DraftEntry> = {}
  for (const [id, text] of Object.entries(store.drafts ?? {})) {
    const nodeId = nodeOfTab(id)
    if (nodeId) drafts[id] = { nodeId, text, updatedAt: 0 }
  }
  const docScroll: Record<string, number> = {}
  for (const [id, at] of Object.entries(store.docScroll ?? {})) {
    const nodeId = nodeOfTab(id)
    if (nodeId) docScroll[nodeId] = at
  }
  return {
    goals: store.goals as GoalRecord[],
    nodes: store.nodes ?? {},
    edges: store.edges ?? [],
    positions,
    layoutModes,
    relay: (store.relay ?? {}) as V4GraphSlice['relay'],
    drafts,
    docScroll,
    favorites: [],
    knowledge: (store.knowledge ?? {}) as Record<string, KnowledgeItem[]>,
  }
}

function positionsByGoal(store: LearnStore, next: V4GraphSlice): Record<string, StructureMap> {
  const out: Record<string, StructureMap> = {}
  const current = store.structure ?? {}
  for (const goal of next.goals) {
    const old = current[goal.id]
    const positions: Record<string, CardPos> = {}
    for (const [id, pos] of Object.entries(next.positions)) {
      const node = next.nodes[id]
      if (!node || node.goalId !== goal.id) continue
      const prev = old?.positions[id]
      positions[id] = { x: pos.x, y: pos.y, ...(prev?.note ? { note: prev.note } : {}) }
    }
    const mode = next.layoutModes?.[goal.id] ?? old?.layoutMode
    if (old || Object.keys(positions).length || mode) {
      out[goal.id] = {
        ...(old ?? { version: 2 as const }),
        version: 2,
        positions,
        ...(mode ? { layoutMode: mode } : {}),
      }
    }
  }
  return out
}

function knowledgeBack(store: LearnStore, next: V4GraphSlice): Record<string, GoalKnowledgeItem[]> | undefined {
  const old = store.knowledge ?? {}
  const out: Record<string, GoalKnowledgeItem[]> = {}
  // `?? {}`: a slice built by hand (or by an older importer) may lack the table; that must degrade to "no knowledge", never throw
  for (const [goalId, items] of Object.entries(next.knowledge ?? {})) {
    out[goalId] = items.map((k) => {
      const prev = old[goalId]?.find((x) => x.id === k.id)
      return { ...k, ...(prev?.updatedAt !== undefined ? { updatedAt: prev.updatedAt } : {}) }
    })
  }
  return Object.keys(out).length ? out : undefined
}

function draftsBack(store: LearnStore, removed: Set<string>): LearnStore['drafts'] {
  const out: LearnStore['drafts'] = {}
  for (const [tabId, text] of Object.entries(store.drafts ?? {})) {
    const nodeId = nodeOfTab(tabId)
    if (!nodeId || removed.has(nodeId)) continue
    out[tabId] = text
  }
  return out
}

function storesFavorites(store: LearnStore, removed: Set<string>, goals: Set<string>): FavoriteItem[] | undefined {
  const old = store.favorites ?? []
  const list = old.filter((f) => {
    if ('goalId' in f && f.goalId && goals.has(f.goalId)) return false
    return !('nodeId' in f && f.nodeId && removed.has(f.nodeId))
  })
  return list.length ? list : old.length ? [] : undefined
}

export function applyGraph(store: LearnStore, next: V4GraphSlice): LearnStore {
  const removed = new Set(Object.keys(store.nodes).filter((id) => !next.nodes[id]))
  const goals = next.goals as LearnStore['goals']
  const goalIds = new Set(goals.map((g) => g.id))
  const activeNodeId =
    store.activeNodeId && removed.has(store.activeNodeId)
      ? (Object.values(next.nodes).find((n) => n.goalId === store.activeGoalId)?.id ?? null)
      : store.activeNodeId
  return {
    ...store,
    nodes: next.nodes,
    edges: next.edges,
    goals,
    structure: positionsByGoal(store, next),
    relay: next.relay as LearnStore['relay'],
    drafts: draftsBack(store, removed),
    favorites: storesFavorites(store, removed, goalIds),
    knowledge: knowledgeBack(store, next),
    activeNodeId,
  }
}

/** A new store assembles directly from the V4 slice; there is no old separate pool. */
export function storeFromSlice(base: LearnStore, slice: V4GraphSlice): LearnStore {
  const zero: LearnStore = { ...base, nodes: {}, edges: [], goals: [] }
  return applyGraph(zero, slice)
}

export function isNodeStore(value: unknown): value is Record<string, NodeRecord> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function sliceEdges(edges: readonly NodeEdge[]): NodeEdge[] {
  return edges as NodeEdge[]
}



