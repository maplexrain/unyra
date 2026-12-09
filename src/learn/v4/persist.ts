/**
 * 增量持久化：一个节点一个文件，目标级的东西（边 / 坐标 / 知识库 / 根锚）进 manifest。
 *
 * 脏集**只按引用比对**算：`prev.nodes[id] !== next.nodes[id]` 就是「这个节点变了」。
 * 因此「改 1 个节点」只会产生 1 条 `nodes/{id}.json` 写；改标题不会产生任何 removes。
 */

import type { KnowledgeItem, NodeEdge, NodeRecord, V4GraphSlice } from './types'
import type { LayoutMode } from '../structure'
import { goalDir, goalManifestPath, goalNodesDir, nodeFilePath, decodeNodeFileId, GOALS_DIR, NODES_DIR } from './paths'
import { emptySlice } from './empty'
import type { StorageEntry } from '../../lib/native'

export const V4_MANIFEST_VERSION = 4

/** 目标级清单：目标元数据 + 这个目标的边 / 坐标 / 知识库 */
export interface GoalManifest {
  version: number
  goal: V4GraphSlice['goals'][number]
  edges: NodeEdge[]
  positions: Record<string, { x: number; y: number }>
  /** 画布排列方式；省略 = 分层折叠 */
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
  if (!goal) throw new Error(`目标 ${goalId} 不存在`)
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

/** 目标级内容是否变了（边 / 坐标 / 知识库 / 迁移留痕 / 目标元数据本身的引用） */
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

/** 读盘只需要这两个能力（迁移上下文与测试替身都满足它） */
export interface V4Storage {
  listDir: (rel: string) => Promise<StorageEntry[]>
  readJson: <T>(rel: string) => Promise<T | null>
}

/**
 * 从 `goals/` 读回整张图。
 *
 * 读不出来的节点文件直接跳过（一次手改或半截写入不该让整门课打不开）；
 * 边与坐标以 manifest 为准，节点文件只装节点自己。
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
    if (!manifest || !manifest.goal || manifest.goal.id !== goalId) continue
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
