/**
 * Incremental persistence: one node one file; goal-level things (edges / coordinates /
 * knowledge base / root anchor) go into the manifest.
 *
 * The dirty set is computed **by reference comparison only**: `prev.nodes[id] !==
 * next.nodes[id]` means 'this node changed'. So 'changing 1 node' produces only one
 * `nodes/{id}.json` write; changing the title produces no removes at all.
 */

import type { KnowledgeItem, NodeEdge, NodeRecord, V4GraphSlice } from './types'
import type { LayoutMode } from '../structure'
import { goalDir, goalManifestPath, goalNodesDir, nodeFilePath, decodeNodeFileId, GOALS_DIR, NODES_DIR } from './paths'
import { emptySlice } from './empty'
import type { StorageEntry } from '../../lib/native'

export const V4_MANIFEST_VERSION = 4

/** Goal-level manifest: goal metadata + this goal's edges / coordinates / knowledge base */
export interface GoalManifest {
  version: number
  goal: V4GraphSlice['goals'][number]
  edges: NodeEdge[]
  positions: Record<string, { x: number; y: number }>
  /** Canvas layout mode; omitted = layered collapse */
  layoutMode?: LayoutMode
  knowledge: KnowledgeItem[]
  legacyIdMap?: Record<string, string>
}

export interface PersistOp {
  rel: string
  json: unknown
}

export interface PersistPlan {
  writes: PersistOp[]
  removes: string[]
}

export function manifestOf(state: V4GraphSlice, goalId: string): GoalManifest {
  const goal = state.goals.find((g) => g.id === goalId)
  if (!goal) throw new Error(`Goal ${goalId} does not exist`)
  const ids = new Set(Object.values(state.nodes).filter((n) => n.goalId === goalId).map((n) => n.id))
  const edges = state.edges.filter((e) => ids.has(e.from) && ids.has(e.to))
  const positions = Object.fromEntries(Object.entries(state.positions).filter(([id]) => ids.has(id)))
  const legacy = state.legacyIdMap?.[goalId]
  const layoutMode = state.layoutModes?.[goalId]
  return {
    version: V4_MANIFEST_VERSION,
    goal,
    edges,
    positions,
    ...(layoutMode ? { layoutMode } : {}),
    knowledge: state.knowledge[goalId] ?? [],
    ...(legacy && Object.keys(legacy).length ? { legacyIdMap: legacy } : {}),
  }
}

/** Whether goal-level content changed (edges / coordinates / knowledge base / migration trail / reference to goal metadata itself) */
function goalTouched(prev: V4GraphSlice | null, next: V4GraphSlice, goalId: string): boolean {
  if (!prev) return true
  if (prev.goals !== next.goals) {
    const before = prev.goals.find((g) => g.id === goalId)
    const after = next.goals.find((g) => g.id === goalId)
    if (before !== after) return true
  }
  if (prev.edges !== next.edges) return true
  if (prev.positions !== next.positions) return true
  if ((prev.layoutModes?.[goalId] ?? null) !== (next.layoutModes?.[goalId] ?? null)) return true
  if ((prev.knowledge[goalId] ?? null) !== (next.knowledge[goalId] ?? null)) return true
  if ((prev.legacyIdMap?.[goalId] ?? null) !== (next.legacyIdMap?.[goalId] ?? null)) return true
  return false
}

export function diffPersistOps(prev: V4GraphSlice | null, next: V4GraphSlice): PersistPlan {
  const writes: PersistOp[] = []
  const removes: string[] = []

  for (const node of Object.values(next.nodes)) {
    if (prev && prev.nodes[node.id] === node) continue
    writes.push({ rel: nodeFilePath(node.goalId, node.id), json: node })
  }
  if (prev) {
    const goneGoals = new Set(prev.goals.filter((g) => !next.goals.some((n) => n.id === g.id)).map((g) => g.id))
    for (const node of Object.values(prev.nodes)) {
      if (next.nodes[node.id]) continue
      if (goneGoals.has(node.goalId)) continue
      removes.push(nodeFilePath(node.goalId, node.id))
    }
    for (const goalId of goneGoals) removes.push(goalDir(goalId))
  }
  for (const goal of next.goals) {
    if (!goalTouched(prev, next, goal.id)) continue
    writes.push({ rel: goalManifestPath(goal.id), json: manifestOf(next, goal.id) })
  }
  return { writes, removes }
}

/** Read-back needs only these two capabilities (migration context and test doubles both satisfy it) */
export interface V4Storage {
  listDir: (rel: string) => Promise<StorageEntry[]>
  readJson: <T>(rel: string) => Promise<T | null>
}

/**
 * Read the whole graph back from `goals/`.
 *
 * Unreadable node files are skipped outright (a hand edit or half-written file must
 * not make a whole course unopenable); edges and coordinates follow the manifest, and
 * node files hold only the node itself.
 */
export async function hydrateV4Goals(storage: V4Storage): Promise<V4GraphSlice> {
  const dirs = await storage.listDir(GOALS_DIR)
  const goals: V4GraphSlice['goals'] = []
  const nodes: Record<string, NodeRecord> = {}
  let edges: NodeEdge[] = []
  let positions: Record<string, { x: number; y: number }> = {}
  const layoutModes: Record<string, LayoutMode> = {}
  const knowledge: Record<string, KnowledgeItem[]> = {}
  const legacyIdMap: Record<string, Record<string, string>> = {}

  for (const entry of dirs) {
    if (!entry.dir) continue
    const goalId = entry.name
    const manifest = await storage.readJson<GoalManifest>(goalManifestPath(goalId))
    if (!manifest || !manifest.goal || manifest.goal.id !== goalId) {
      // A goal whose manifest cannot be read disappears from the app entirely, nodes included. Skipping is
      // the right default (a half-deleted directory must not come back as a ghost goal), but it used to be
      // silent: after the 2026-12-23 zero-filled-file incident a whole course vanished with nothing in the
      // log pointing at its directory. One line makes the surviving data findable.
      console.warn('[v4] Goal manifest unavailable; skipping this goal:', goalId)
      continue
    }
    goals.push(manifest.goal)
    edges = edges.concat(manifest.edges ?? [])
    positions = { ...positions, ...(manifest.positions ?? {}) }
    if (manifest.layoutMode === 'folded' || manifest.layoutMode === 'dense') {
      layoutModes[goalId] = manifest.layoutMode
    }
    if (manifest.knowledge?.length) knowledge[goalId] = manifest.knowledge
    if (manifest.legacyIdMap && Object.keys(manifest.legacyIdMap).length) legacyIdMap[goalId] = manifest.legacyIdMap

    const files = await storage.listDir(`${goalDir(goalId)}/${NODES_DIR}`)
    for (const file of files) {
      if (file.dir || !file.name.endsWith('.json')) continue
      const nodeId = decodeNodeFileId(file.name.slice(0, -'.json'.length))
      const node = await storage.readJson<NodeRecord>(`${goalNodesDir(goalId)}/${file.name}`)
      if (!node || node.id !== nodeId) continue
      nodes[nodeId] = node
    }
  }

  const slice = emptySlice()
  return {
    ...slice,
    goals: goals.sort((a, b) => a.createdAt - b.createdAt),
    nodes,
    edges,
    positions,
    ...(Object.keys(layoutModes).length ? { layoutModes } : {}),
    knowledge,
    ...(Object.keys(legacyIdMap).length ? { legacyIdMap } : {}),
  }
}
