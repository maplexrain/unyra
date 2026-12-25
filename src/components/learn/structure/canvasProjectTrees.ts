/**
 * Hook for project-card directory-tree state (component runtime state, not in derivation):
 * expanded directories (projExpanded), loaded directory cache (projTrees), lazy disk read
 * (loadProjDir, read only on the expand beat), and flattened render rows by subPath (projTreeRows).
 * After a path changes, the old list is stale and is invalidated wholesale via clearProjCache.
 * This file also holds the project card's three height constants: path-row height, tree-row
 * height, and the tree's visible row cap — used by both the height function (host) and the project
 * card render (CanvasCards).
 */

import { useCallback, useState } from 'react'
import type { LearnStore } from '../../../learn/types'
import { resolveProjectRoot, sortProjectEntries } from '../../../learn/v4/projectView'
import { getNodeOfKind } from '../../../learn/v4/selectors'
import { native } from '../../../lib/native'
import { t } from '../../../i18n'
import { SLOT_ROW } from './structureView'

/** Project-card path-row height (below the title row, above the tree; the sub-row's path + type badge + expand button). */
export const PROJ_PATH_ROW = 26
/** Project-card tree row height (same tier as outline items: 22px per row). */
export const PROJ_TREE_ROW = SLOT_ROW
/** Visible row cap for the tree: deeper directories scroll (a card on the canvas cannot grow unbounded). */
export const PROJ_TREE_MAX_ROWS = 12

/** One row of the project directory tree (flattened render model; depth decides indentation). */
export interface ProjRow {
  depth: number
  name: string
  isDirectory: boolean
  /** Path relative to the project root ('/' separated; a root child = name). */
  path: string
}

/** State of one loaded directory (cached by subPath; error hangs on the directory, shown when expanded). */
export interface ProjDirState {
  loading: boolean
  error?: string
  entries: Array<{ name: string; isDirectory: boolean }>
}

/** Host capabilities needed by the project-card tree. */
export interface ProjectTreesDeps {
  store: LearnStore
}

/* ---------- Project-card directory tree (component runtime state, not in derivation) ---------- */
export function useProjectTrees({ store }: ProjectTreesDeps) {
  /** Expanded directories (key = project uuid, value = set of expanded subPaths on that card; '' = root). */
  const [projExpanded, setProjExpanded] = useState<Record<string, Set<string>>>({})
  /** Loaded directory list (cached by subPath as above; read from disk only on the expand beat). */
  const [projTrees, setProjTrees] = useState<Record<string, Record<string, ProjDirState>>>({})

  /** Flatten the loaded tree into render rows: expanded directories recurse down; row count = tree height. */
  const flattenProjRows = useCallback((tree: Record<string, ProjDirState> | undefined, expanded: ReadonlySet<string>): ProjRow[] => {
    const rows: ProjRow[] = []
    const walk = (dirPath: string, depth: number) => {
      const st = tree?.[dirPath]
      if (!st) return
      for (const e of st.entries) {
        const childPath = dirPath ? dirPath + '/' + e.name : e.name
        rows.push({ depth, name: e.name, isDirectory: e.isDirectory, path: childPath })
        if (e.isDirectory && expanded.has(childPath)) walk(childPath, depth + 1)
      }
    }
    walk('', 0)
    return rows
  }, [])

  /** How tall the expanded project-card tree is (row count capped; 0 when collapsed). */
  const projTreeRows = useCallback(
    (uuid: string): ProjRow[] => {
      const expanded = projExpanded[uuid]
      if (!expanded || !expanded.size) return []
      return flattenProjRows(projTrees[uuid], expanded)
    },
    [projExpanded, projTrees, flattenProjRows],
  )

  /** Read one directory into the cache (roots follow only this call: the authorization boundary = the roots this node declares right now). */
  const loadProjDir = useCallback(
    async (uuid: string, dirPath: string) => {
      const rec = getNodeOfKind(store, uuid, 'directory')
      if (!rec) return
      const entity = { ...rec.data, id: rec.id, title: rec.title, goalId: rec.goalId }
      const root = resolveProjectRoot(store, entity as never)
      setProjTrees((m) => {
        const cur = m[uuid]?.[dirPath]
        return { ...m, [uuid]: { ...m[uuid], [dirPath]: cur?.entries ? { ...cur, loading: true } : { loading: true, entries: [] } } }
      })
      if (!root) {
        setProjTrees((m) => ({
          ...m,
          [uuid]: { ...m[uuid], [dirPath]: { loading: false, error: t('Path resolution failed: relative paths must stay inside the user directory; check the data root'), entries: [] } },
        }))
        return
      }
      try {
        const abs = root.replace(/[\\/]+$/, '') + (dirPath ? '/' + dirPath : '')
        const r = await native().projectFs({ op: 'list', roots: [root], path: abs })
        if (r.ok && r.op === 'list') {
          setProjTrees((m) => ({
            ...m,
            [uuid]: {
              ...m[uuid],
              [dirPath]: { loading: false, entries: sortProjectEntries(r.entries.map((e) => ({ name: e.name, isDirectory: e.isDirectory }))) },
            },
          }))
        } else {
          setProjTrees((m) => ({
            ...m,
            [uuid]: { ...m[uuid], [dirPath]: { loading: false, error: 'error' in r ? r.error : t('Failed to read'), entries: [] } },
          }))
        }
      } catch (err) {
        setProjTrees((m) => ({
          ...m,
          [uuid]: { ...m[uuid], [dirPath]: { loading: false, error: err instanceof Error ? err.message : String(err), entries: [] } },
        }))
      }
    },
    [store],
  )

  /** Clear one project card's tree cache and expanded state: after a path change the old list is stale and must be re-read. */
  const clearProjCache = useCallback((uuid: string) => {
    setProjTrees((m) => ({ ...m, [uuid]: {} }))
    setProjExpanded((m) => ({ ...m, [uuid]: new Set<string>() }))
  }, [])

  /** Expand a project card: read from disk only when the root directory expands for the first time (lazy; no pre-running IO on the card). */
  const toggleProjRoot = useCallback(
    (uuid: string) => {
      setProjExpanded((m) => {
        const cur = m[uuid] ?? new Set<string>()
        const next = new Set(cur)
        if (next.has('')) {
          next.delete('')
        } else {
          next.add('')
          if (!projTrees[uuid]?.['']) void loadProjDir(uuid, '')
        }
        return { ...m, [uuid]: next }
      })
    },
    [projTrees, loadProjDir],
  )

  /** Expand / collapse a subdirectory in the tree: likewise read from disk only on the expand beat. */
  const toggleProjDir = useCallback(
    (uuid: string, dirPath: string) => {
      setProjExpanded((m) => {
        const cur = m[uuid] ?? new Set<string>()
        const next = new Set(cur)
        if (next.has(dirPath)) {
          next.delete(dirPath)
        } else {
          next.add(dirPath)
          if (!projTrees[uuid]?.[dirPath]) void loadProjDir(uuid, dirPath)
        }
        return { ...m, [uuid]: next }
      })
    },
    [projTrees, loadProjDir],
  )

  return { projExpanded, projTrees, projTreeRows, clearProjCache, toggleProjRoot, toggleProjDir }
}
