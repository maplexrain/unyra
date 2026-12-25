// @ts-nocheck
/** What this file owns: on-disk layout of teaching docs — directory constants and the directory tree (nodeLayout); common downstream of files and static (the cycle breaks here). Full layout notes are at the top of files.ts. */

import type { LearnStore } from './types'
import { allocate, sanitizeSegment } from './segments'

export const DOCS_DIR = 'docs'

/**
 * The two subdirectories under the goal directory that hold **binary** assets.
 *
 * They do not participate in text-channel diff comparison (see diffDocs): file bodies are binary or
 * user work files, written directly to disk by learn/static, learn/images and the workspace. So
 * renaming / deleting directories must handle them separately, otherwise 'delete the old directory
 * whole' would destroy them too (see assetMoves).
 *
 * Directory names and list names are defined here and referenced back by learn/static: this module
 * speaks for the disk layout. More important: **do not read values from the other side of the cycle
 * at the top level** — files ↔ static import each other; which evaluates first depends on the bundler
 * and entry order, and reading an uninitialized binding is a startup-crash TDZ.
 */
export const IMAGES_DIR = 'images'
export const STATIC_DIR = 'static'
export const FILES_DIR = 'files'
/** Subdirectory holding **real work files** inside a node directory (see learn/workspace): not parsed into the document, moves with the directory */
export const WORKSPACE_DIR = 'workspace'
export const MANIFEST_FILE = 'manifest.json'
export const ASSET_DIRS = [STATIC_DIR, IMAGES_DIR, WORKSPACE_DIR, FILES_DIR] as const

/** Where one node lands on disk */
export interface NodeLayout {
  /** Directory segments (including the goal level), e.g. ['goal', 'limit'] */
  dir: string[]
  /** Filename prefix of this node in that directory (= last segment of dir) */
  base: string
  goalId: string
}

/** Notes directory suffix: a node's notes all live under `{node}.notes/` */
export const NOTES_SUFFIX = '.notes'

/**
 * Node → disk location.
 *
 * Pulled out on its own because it has two callers: writing to disk (buildDocs) and 'open node in
 * explorer'. If each side derived it once, a rule change would leave one side pointing at a
 * non-existent path — the user opens a 'file not found' prompt instead of the document they just wrote.
 */
export function nodeLayout(store: LearnStore): Map<string, NodeLayout> {
  const layout = new Map<string, NodeLayout>()
  const byId = new Map(store.nodes.map((n) => [n.id, n]))

  // Precedence edges grouped by source: from depends on to, i.e. from's next level is to
  const prereqs = new Map<string, string[]>()
  for (const e of store.edges) {
    const pl = prereqs.get(e.from)
    if (pl) pl.push(e.to)
    else prereqs.set(e.from, [e.to])
  }

  for (const goal of store.goals) {
    const root = goal.rootNodeId ? byId.get(goal.rootNodeId) : undefined
    const goalSeg = sanitizeSegment(root?.title || goal.title || goal.question || 'Untitled goal')
    const goalNodes = store.nodes.filter((n) => n.goalId === goal.id)
    if (!goalNodes.length) continue

    // Reserved file and directory names under the goal namespace
    const baseUsed = () =>
      new Set<string>([
        goalSeg.toLowerCase(),
        `${goalSeg.toLowerCase()}.node.json`,
        'chat.json',
        'goal.json',
        'tmp.json',
        'reading.json',
        'essay.json',
        'mind.json',
        'method.json',
        'workflow.json',
        'structure.json',
        'outlines.json',
        'video-nodes.json',
        'projects.json',
        'file-nodes.json',
        'classrooms.json',
        'detached.json',
        ...ASSET_DIRS,
      ])

    if (!root) {
      const used = baseUsed()
      for (const node of goalNodes) {
        const seg = allocate(node.title, used)
        layout.set(node.id, { dir: [goalSeg, seg], base: seg, goalId: goal.id })
      }
      continue
    }

    // BFS from the root along precedence edges: first come first served, keeping the deterministic, stable segment-name assignment order
    const order: string[] = []
    const seen = new Set<string>([root.id])
    const queue: string[] = [root.id]
    /**
     * Index cursor, not queue.shift(): shift moves the whole queue forward one slot per take, making
     * the whole tree traversal O(N²) — and every save walks here once (see buildDocs).
     * The queue only grows (push below); `i < queue.length` re-reads the length each round, and take
     * order matches the shift version one by one for 'same level, first come first served'.
     */
    for (let i = 0; i < queue.length; i++) {
      const cur = queue[i]
      order.push(cur)
      for (const pid of prereqs.get(cur) ?? []) {
        if (seen.has(pid)) continue
        const pn = byId.get(pid)
        // Cross-goal dependencies do not enter this tree: a directory expresses only 'the hierarchy inside this goal'
        if (!pn || pn.goalId !== goal.id) continue
        seen.add(pid)
        queue.push(pid)
      }
    }
    // Nodes unreachable from the root (parent deleted once, etc.): hang them under the goal directory, do not let them disappear
    for (const orphan of store.nodes.filter((n) => n.goalId === goal.id && !seen.has(n.id))) {
      seen.add(orphan.id)
      order.push(orphan.id)
    }

    // Root node lands in the goal directory: dir: [goalSeg], base: goalSeg
    layout.set(root.id, { dir: [goalSeg], base: goalSeg, goalId: goal.id })

    // Every other non-root node is flattened into one level of subdirectories under the goal directory:
    // dir: [goalSeg, seg], base: seg
    // Decoupled architecture: when edges between nodes are added/removed or the parent-child hierarchy is restructured in the topology graph, the node's physical directory always stays at docs/{goalSeg}/{seg}, unchanged by graph topology depth nesting
    const used = baseUsed()
    for (const id of order) {
      if (id === root.id) continue
      const node = byId.get(id)
      if (!node) continue
      const seg = allocate(node.title, used)
      layout.set(node.id, { dir: [goalSeg, seg], base: seg, goalId: goal.id })
    }
  }

  return layout
}

