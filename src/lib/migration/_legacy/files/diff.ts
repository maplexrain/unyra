// @ts-nocheck
/** What this file owns: diff between the last snapshot and the new state — what to write, what to delete (diffDocs), plus the pairs of resource directories to move after a rename (assetMoves). */

/* ---------- Diff ---------- */

import { parseJson } from './meta'
import { NODE_FILE_SUFFIX } from './nodeFile'

export interface DocsDiff {
  /** Paths that need writing (new or content changed) */
  writes: string[]
  /** Paths to delete: give the whole directory when it is gone, the file when only one file is missing */
  removes: string[]
}

/**
 * Compare the last snapshot with the new state.
 *
 * Deletions converge to the directory level: renaming a heading or deleting a node
 * invalidates a whole directory; deleting files one by one leaves a pile of empty directories
 * on disk.
 */
export function diffDocs(prev: Map<string, string>, next: Map<string, string>): DocsDiff {
  const writes: string[] = []
  for (const [rel, text] of next) if (prev.get(rel) !== text) writes.push(rel)

  const stale = [...prev.keys()].filter((rel) => !next.has(rel))
  if (!stale.length) return { writes, removes: [] }

  const keep = [...next.keys()]
  const dirs = new Set<string>()
  for (const rel of stale) {
    const parts = rel.split('/')
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'))
  }
  // Only a directory with no files worth keeping left is deletable
  const emptyDirs = new Set([...dirs].filter((d) => !keep.some((k) => k.startsWith(`${d}/`))))
  const parentOf = (d: string): string => d.slice(0, d.lastIndexOf('/'))
  // Keep only the outermost: if a parent directory is also deletable, deleting the parent suffices
  const doomed = [...emptyDirs]
    .filter((d) => !emptyDirs.has(parentOf(d)))
    .sort()

  const removes: string[] = [...doomed]
  for (const rel of stale) {
    if (!doomed.some((d) => rel.startsWith(`${d}/`))) removes.push(rel)
  }
  return { writes, removes }
}

/**
 * 'Node id → its directory': pick `{base}.node.json` files from the whole file table and parse
 * each one.
 *
 * Results are cached per file table. Why it is worth caching: `prev` is the snapshot written
 * on the last save, and the same object passes in repeatedly (the snapshot only swaps after a
 * commit succeeds); when it is unchanged, this index is unchanged too.
 *
 * Premise: callers must not mutate the passed table in place — the whole persistence chain
 * replaces the Map, it does not edit the old one.
 */
const dirsCache = new WeakMap<Map<string, string>, Map<string, string>>()

function dirsOf(files: Map<string, string>): Map<string, string> {
  const hit = dirsCache.get(files)
  if (hit) return hit
  const out = new Map<string, string>()
  for (const [rel, text] of files) {
    const parts = rel.split('/')
    const base = parts[parts.length - 2]
    if (parts[parts.length - 1] !== `${base}${NODE_FILE_SUFFIX}`) continue
    const file = parseJson<{ id?: unknown }>(text)
    if (file && typeof file.id === 'string' && file.id) out.set(file.id, parts.slice(0, -1).join('/'))
  }
  dirsCache.set(files, out)
  return out
}

/**
 * Which resource directories move after a directory rename.
 *
 * Why it must be computed separately: diffDocs only sees text files. On rename it reports
 * 'delete the whole old directory', and the main process deletion is recursive — binaries in
 * `static/` (and old `images/`) are outside the diff's view and disappear with it.
 * **Rename is the normal case**: a new target's first orchestration changes the root node
 * from a placeholder title to the real one (see the 'study outline' built-in workflow in
 * learn/workflows).
 *
 * Matching is based on the node id in meta: a directory with the same id moved from from to
 * to. Only directory renames are handled; node hierarchy is untouched.
 */
export function assetMoves(
  prev: Map<string, string>,
  next: Map<string, string>,
): Array<{ from: string; to: string }> {
  const before = dirsOf(prev)
  const after = dirsOf(next)
  const moves: Array<{ from: string; to: string }> = []
  for (const [nodeId, from] of before) {
    const to = after.get(nodeId)
    if (to && to !== from) moves.push({ from, to })
  }
  return moves
}

