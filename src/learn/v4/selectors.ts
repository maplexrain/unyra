/**
 * V4 read facade (permanent module).
 *
 * The UI only asks this layer "what is on the graph": everything returned is a V4
 * terminal type (NodeRecord / NodeEdge / NodeKind). Topology queries pass LearnStore
 * straight in as V4GraphCore — zero projection, zero copy; only when the canvas needs a
 * full V4GraphSlice are coordinates / drafts and other UI ledgers flattened via
 * storeGraph.
 *
 * Discipline: no module-level content cache; the node index is cached by store reference
 * (a safe premise for the immutable store).
 */

import type { LearnStore } from '../types'
import { graphOf } from './storeGraph'
import { childrenOf, parentsOf } from './graph'
import type { NodeEdge, NodeKind, NodeRecord, V4GraphCore, V4GraphSlice } from './types'

function coreOf(store: LearnStore): V4GraphCore {
  return store
}

const recordsOf = <K extends NodeKind = NodeKind>(
  slice: V4GraphCore,
  ids: readonly string[],
  kind?: K,
): NodeRecord<K>[] =>
  ids
    .map((id) => slice.nodes[id])
    .filter((n): n is NodeRecord<K> => !!n && (!kind || n.kind === kind))

/** Whole-graph derivation such as the structure canvas needs the full slice in one pass; the UI still reads only through selectors, not the store directly. */
export function getV4Graph(store: LearnStore): V4GraphSlice {
  return graphOf(store)
}

export function getNode(store: LearnStore, id: string | null | undefined): NodeRecord | undefined {
  return id ? coreOf(store).nodes[id] : undefined
}

export function getNodeOfKind<K extends NodeKind>(
  store: LearnStore,
  id: string | null | undefined,
  kind: K,
): NodeRecord<K> | undefined {
  const node = getNode(store, id)
  return node?.kind === kind ? (node as NodeRecord<K>) : undefined
}

const nodesCache = new WeakMap<LearnStore, { all: NodeRecord[]; byGoal: Map<string, NodeRecord[]> }>()

function nodesOf(store: LearnStore): { all: NodeRecord[]; byGoal: Map<string, NodeRecord[]> } {
  const hit = nodesCache.get(store)
  if (hit) return hit
  const all = Object.values(coreOf(store).nodes)
  const byGoal = new Map<string, NodeRecord[]>()
  for (const n of all) {
    const list = byGoal.get(n.goalId)
    if (list) list.push(n)
    else byGoal.set(n.goalId, [n])
  }
  const made = { all, byGoal }
  nodesCache.set(store, made)
  return made
}

export function getAllNodes(store: LearnStore): NodeRecord[] {
  return nodesOf(store).all
}

export function getNodesByKind<K extends NodeKind>(store: LearnStore, kind: K): NodeRecord<K>[] {
  return getAllNodes(store).filter((n): n is NodeRecord<K> => n.kind === kind)
}

export function getNodesByGoal<K extends NodeKind>(store: LearnStore, goalId: string, kind: K): NodeRecord<K>[]
export function getNodesByGoal(store: LearnStore, goalId: string): NodeRecord[]
export function getNodesByGoal<K extends NodeKind>(store: LearnStore, goalId: string, kind?: K): NodeRecord[] {
  const all = nodesOf(store).byGoal.get(goalId) ?? []
  return kind ? all.filter((n) => n.kind === kind) : all
}

/** Whether the current goal still has new nodes never selected (the top-bar topology button pulses on this). */
export function hasNewNodes(store: LearnStore, goalId: string | null): boolean {
  return goalId ? getNodesByGoal(store, goalId).some((n) => n.isNew === true) : false
}

export function getGoalDocNodes(store: LearnStore, goalId: string): NodeRecord<'doc'>[] {
  return getNodesByGoal(store, goalId, 'doc')
}

export function getEdges(store: LearnStore): readonly NodeEdge[] {
  return coreOf(store).edges
}

export function getParents(store: LearnStore, id: string): NodeRecord[] {
  return recordsOf(coreOf(store), parentsOf(coreOf(store), id))
}

export function getParent(store: LearnStore, id: string): NodeRecord | undefined {
  return getParents(store, id)[0]
}

/**
 * Walk up incoming edges to the nearest real document host.
 *
 * A card may connect directly to a document, or hang first on an outline and then a
 * document (`doc → outline → exam/classroom`); taking a one-hop `getParent` would treat
 * the outline as host, and downstream would use the outline id as the document id. Cycles
 * are covered by a visited fallback, so there is no infinite loop.
 */
export function findUpstreamDoc(store: LearnStore, id: string): NodeRecord<'doc'> | undefined {
  const core = coreOf(store)
  const seen = new Set<string>([id])
  const queue = [id]
  while (queue.length) {
    const current = queue.shift()!
    for (const parentId of parentsOf(core, current)) {
      if (seen.has(parentId)) continue
      seen.add(parentId)
      const parent = core.nodes[parentId]
      if (!parent) continue
      if (parent.kind === 'doc') return parent as NodeRecord<'doc'>
      queue.push(parentId)
    }
  }
  return undefined
}

export function getChildren<K extends NodeKind>(store: LearnStore, id: string, kind: K): NodeRecord<K>[]
export function getChildren(store: LearnStore, id: string): NodeRecord[]
export function getChildren<K extends NodeKind>(store: LearnStore, id: string, kind?: K): NodeRecord[] {
  return recordsOf(coreOf(store), childrenOf(coreOf(store), id), kind)
}

export function getSiblingNodes(store: LearnStore, id: string): NodeRecord[] {
  const parent = getParent(store, id)
  return parent ? getChildren(store, parent.id).filter((n) => n.id !== id) : []
}

export function isNodeDetached(store: LearnStore, id: string): boolean {
  const slice = coreOf(store)
  const node = slice.nodes[id]
  if (!node || parentsOf(slice, id).length > 0) return false
  return slice.goals.find((g) => g.id === node.goalId)?.rootNodeId !== id
}

export function isRootNode(store: LearnStore, id: string): boolean {
  const node = getNode(store, id)
  return !!node && coreOf(store).goals.some((g) => g.id === node.goalId && g.rootNodeId === id)
}

/** Video nodes and video-library resources bind in real time; no `boundTo[]` mirror is kept anymore */
export function getBoundVideoNodes(store: LearnStore, videoId: string): NodeRecord<'video'>[] {
  return getNodesByKind(store, 'video').filter((n) => n.data.videoId === videoId)
}

/** Note node deleted: legacy callers always get empty; note content lives in the file node (@files/… .md). */
export function getNoteNodesOfDoc(_store: LearnStore, _docId: string): NodeRecord<'file'>[] {
  return []
}

/** Superdocs have moved to .html files in files plus a viewer-bearing file node; legacy superdoc nodes still display compatibly until migration. */
export type SuperdocRef = NodeRecord<'file'> | NodeRecord<'superdoc'>

export function getSuperdocsOfDoc(store: LearnStore, docId: string): SuperdocRef[] {
  return getChildren(store, docId).filter(
    (n): n is SuperdocRef =>
      (n.kind === 'file' && 'viewer' in n.data && n.data.viewer === 'superdoc') || n.kind === 'superdoc',
  )
}

/** Superdoc body length: new files look at viewerMeta.chars, old nodes at html. 0 means still a shell. */
export function superdocCharsOf(node: SuperdocRef): number {
  return node.kind === 'file' ? (node.data.viewerMeta?.chars ?? 0) : node.data.html.trim().length
}

/**
 * All exam papers of a node: legacy `kind:'exam'` and post-m9 `file + viewer:'exam'`
 * both count. The returned projection is unified to the old ExamData shape, so explorer /
 * relation panel / canvas keep reading one consistent line.
 */
export function getExamsOfNode(store: LearnStore, nodeId: string): NodeRecord<'exam'>[] {
  const legacy = getChildren<'exam'>(store, nodeId, 'exam')
  const files = getChildren<'file'>(store, nodeId, 'file')
    .filter((n) => n.data.viewer === 'exam' || /\.exam\.xml$/i.test(n.data.url ?? ''))
    .map((n): NodeRecord<'exam'> => ({
      ...(n as unknown as NodeRecord<'exam'>),
      kind: 'exam',
      data: n.data.exam ?? { examKind: 'quiz', level: 'medium', minutes: 0, questions: [], attempts: [] },
    }))
  return [...legacy, ...files].sort((a, b) => a.createdAt - b.createdAt)
}






