/**
 * Migration 4: **flatten goal nodes to sibling storage (decouple topology hierarchy)**.
 *
 * ## Why flatten nested directories into sibling directories
 *
 * In the old storage structure, a child node's physical directory was nested under the parent's
 * (e.g. docs/{goal}/{parent}/{child}/...). This layered storage tightly coupled the on-disk path
 * to topology edges: once parent-child relations are undone, re-linked, or moved under another
 * parent in the topology graph, the physical disk path depth changes or even conflicts.
 *
 * New structure (flat storage):
 * All non-root nodes under a goal are flattened into one level of subdirectories under the goal
 * directory (docs/{goal}/{node}/). The topology's parent-child edges can be decoupled and changed at
 * any time; the node's physical directory never moves.
 *
 * ## How it moves
 *
 * 1. Scan every node file under docs/; if no old nested node of depth > 4 exists (shape
 *    docs/{goal}/{parent}/{child}/...), it is already flat — skip directly.
 * 2. Reuse parseDocsV3 (reading natively down-compatible with multi-level paths) to read into a full
 *    in-memory store.
 * 3. Use the new flat nodeLayout together with buildDocs to generate the target state desired.
 * 4. For deep nodes whose physical path changed (oldDir !== newDir):
 *    if a workspace/ directory exists, migrate its workspace files safely to the new directory's
 *    workspace/;
 * 5. Overwrite-write all new flat files, and clean up old nested files and empty directories the
 *    flattening discarded.
 * 6. Self-check: read the data back and verify no node is lost.
 *
 * ## Idempotency
 *
 * Directories with no deep nested nodes are skipped directly; rerunning is safe with no side effects.
 */

import type { MigrationContext, MigrationScript, MigrationStepResult } from './types'
import { t } from '../../i18n'
import { isAssetBinary } from '../../learn/store/assets'
import { DOCS_DIR, WORKSPACE_DIR, nodeLayout } from './_legacy/layout'
import { buildDocs } from './_legacy/files/build'
import { parseDocsV3 } from './_legacy/files/parse'
import { parseJson } from './_legacy/files/meta'

async function listFiles(ctx: MigrationContext, dir: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (rel: string): Promise<void> => {
    const entries = await ctx.storage.listDir(rel)
    for (const entry of entries) {
      const child = `${rel}/${entry.name}`
      if (entry.dir) await walk(child)
      else out.push(child)
    }
  }
  await walk(dir)
  return out
}

export async function migrateFlattenGoalNodes(ctx: MigrationContext): Promise<MigrationStepResult> {
  const fail = (error: string): MigrationStepResult => ({
    ok: false,
    step: 4,
    modifiedFiles: [],
    error,
  })

  const docsRoot = `${ctx.userDir}/${DOCS_DIR}`
  const prefix = `${ctx.userDir}/`
  const all = await listFiles(ctx, docsRoot)
  const textFiles = all.filter((rel) => !isAssetBinary(rel))
  if (!textFiles.length) {
    return { ok: true, step: 4, modifiedFiles: [], details: t('No data to migrate') }
  }

  // Check for node files deeper than 4 (docs/{goal}/{parent}/{child}/{child}.node.json has depth 5)
  const files = new Map<string, string>()
  let hasNestedNodes = false

  for (const rel of textFiles) {
    const text = await ctx.storage.readText(rel)
    if (text === null) continue
    const userRel = rel.slice(prefix.length)
    files.set(userRel, text)
    if (userRel.endsWith('.node.json')) {
      const parts = userRel.split('/')
      if (parts[0] === DOCS_DIR && parts.length > 4) {
        hasNestedNodes = true
      }
    }
  }

  if (!hasNestedNodes) {
    return { ok: true, step: 4, modifiedFiles: [], details: t('All nodes are already stored at one level (already migrated)') }
  }

  ctx.log(`Detected multi-level nested nodes; reading the old layout and flattening…`)
  const state = await ctx.storage.readJson<unknown>(`${ctx.userDir}/state.json`)
  const store = parseDocsV3(files, state)
  if (!store || !store.goals.length) {
    return { ok: true, step: 4, modifiedFiles: [], details: t('No valid learning goal data') }
  }

  // Build the old node directory map: nodeId -> oldDir (e.g. docs/{goal}/{parent}/{child})
  const oldNodeDirs = new Map<string, string>()
  for (const [userRel, text] of files) {
    if (!userRel.endsWith('.node.json')) continue
    const parts = userRel.split('/')
    if (parts.length < 3 || parts[0] !== DOCS_DIR) continue
    const base = parts[parts.length - 1].slice(0, -'.node.json'.length)
    if (base !== parts[parts.length - 2]) continue
    const nodeFile = parseJson<{ id?: string }>(text)
    if (nodeFile?.id) {
      oldNodeDirs.set(nodeFile.id, parts.slice(0, -1).join('/'))
    }
  }

  // Compute the flat new layout and files
  const desired = buildDocs(store)
  const layout = nodeLayout(store)

  // 1. Migrate node workspace (workspace/): if the node directory changed and the old dir had workspace files
  for (const node of store.nodes) {
    const oldDir = oldNodeDirs.get(node.id)
    const loc = layout.get(node.id)
    if (!oldDir || !loc) continue
    const newDir = [DOCS_DIR, ...loc.dir].join('/')
    if (oldDir === newDir) continue

    const oldWsPrefix = `${prefix}${oldDir}/${WORKSPACE_DIR}/`
    const newWsDir = `${prefix}${newDir}/${WORKSPACE_DIR}`
    const wsFiles = all.filter((p) => p.startsWith(oldWsPrefix))

    if (wsFiles.length > 0) {
      ctx.log(
        `Migrating workspace of node "${node.title}": ${oldDir}/${WORKSPACE_DIR} → ${newDir}/${WORKSPACE_DIR} (${wsFiles.length} file(s))`,
      )
      let moved = false
      if (ctx.storage.movePath) {
        try {
          moved = await ctx.storage.movePath(`${prefix}${oldDir}/${WORKSPACE_DIR}`, newWsDir)
        } catch {
          moved = false
        }
      }
      if (!moved) {
        for (const f of wsFiles) {
          const relInWs = f.slice(oldWsPrefix.length)
          const targetFile = `${newWsDir}/${relInWs}`
          const content = await ctx.storage.readText(f)
          if (content !== null) {
            await ctx.storage.writeText(targetFile, content)
            await ctx.storage.removePath(f)
          }
        }
      }
    }
  }

  // 2. Write the new flat layout files
  const modifiedFiles: string[] = []
  for (const [rel, text] of desired) {
    const ok = await ctx.storage.writeText(`${prefix}${rel}`, text)
    if (!ok) return fail(t('Failed to write {0}', rel))
    modifiedFiles.push(rel)
  }
  ctx.log(`Wrote ${modifiedFiles.length} flat layout file(s)`)

  // 3. Delete old multi-level nested files (old paths the new layout no longer produces)
  const keep = [...desired.keys()]
  const stale = [...files.keys()].filter((rel) => !desired.has(rel))
  for (const rel of stale) {
    const ok = await ctx.storage.removePath(`${prefix}${rel}`)
    if (!ok) ctx.log(`[Note] Failed to clean up old path: ${rel}`)
  }
  ctx.log(`Cleaned up ${stale.length} old multi-level nested file(s)`)

  // 4. Clean up empty old nested directories already flattened (only deep dirs with no files in the new layout; do not touch the goal directory)
  const oldParentDirs = new Set<string>()
  for (const rel of stale) {
    const parts = rel.split('/')
    for (let i = 3; i < parts.length; i++) {
      oldParentDirs.add(parts.slice(0, i).join('/'))
    }
  }
  const emptyDirs = [...oldParentDirs].filter((d) => !keep.some((k) => k.startsWith(`${d}/`)))
  const sortedDirs = emptyDirs.sort((a, b) => b.length - a.length)
  for (const d of sortedDirs) {
    await ctx.storage.removePath(`${prefix}${d}`)
  }

  // 5. Self-check: the new layout must be readable back, and the node count matches one by one.
  const written = new Map<string, string>()
  for (const rel of modifiedFiles) written.set(rel, desired.get(rel) ?? '')
  const reread = parseDocsV3(written, state)
  if (!reread) return fail(t('Migration self-check failed: the new flat structure cannot be read back'))
  if (reread.nodes.length !== store.nodes.length) {
    return fail(t('Migration self-check failed: node count mismatch (before {0}, after {1})', store.nodes.length, reread.nodes.length))
  }

  return {
    ok: true,
    step: 4,
    modifiedFiles,
    details: t('Successfully restructured and flattened {0} nodes to goal-level storage (cleaned {1} old level files)', store.nodes.length, stale.length),
  }
}

export const flattenGoalNodes: MigrationScript = {
  step: 4,
  id: 'm4-flatten-goal-nodes',
  title: 'Flatten goal nodes to one level (decouple topology)',
  summary:
    'Old storage nested child node directories under the parent directory (docs/{goal}/{parent}/{child}/...), tightly coupled to the ability to detach and reshape the topology graph. This script flattens every deep node to a first-level subdirectory under the goal (docs/{goal}/{node}/); topology changes no longer move files deeper on disk.',
  changes: [
    'All non-root node directories flatten directly under the goal (docs/{goal}/{node}/)',
    'Decouple physical paths from topology edges so relinking no longer changes disk layout',
    "Safely migrate each node's legacy file directory and real working files (merged into the files area afterward)",
    'Clean up obsolete deep directories and old files after migration',
    'Already-flattened data is skipped automatically (idempotent)',
  ],
  migrate: migrateFlattenGoalNodes,
}
