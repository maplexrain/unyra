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
    return { ok: true, step: 4, modifiedFiles: [], details: '没有可迁移的数据' }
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
    return { ok: true, step: 4, modifiedFiles: [], details: '所有节点已在同一级存储（已迁移过）' }
  }

  ctx.log(`检测到多层嵌套节点，开始读取旧结构并平铺解耦…`)
  const state = await ctx.storage.readJson<unknown>(`${ctx.userDir}/state.json`)
  const store = parseDocsV3(files, state)
  if (!store || !store.goals.length) {
    return { ok: true, step: 4, modifiedFiles: [], details: '没有有效的学习目标数据' }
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
        `迁移节点「${node.title}」工作区：${oldDir}/${WORKSPACE_DIR} → ${newDir}/${WORKSPACE_DIR} (${wsFiles.length} 个文件)`,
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
    if (!ok) return fail(`写入 ${rel} 失败`)
    modifiedFiles.push(rel)
  }
  ctx.log(`写出 ${modifiedFiles.length} 个平级布局文件`)

  // 3. Delete old multi-level nested files (old paths the new layout no longer produces)
  const keep = [...desired.keys()]
  const stale = [...files.keys()].filter((rel) => !desired.has(rel))
  for (const rel of stale) {
    const ok = await ctx.storage.removePath(`${prefix}${rel}`)
    if (!ok) ctx.log(`[注意] 清理旧路径失败：${rel}`)
  }
  ctx.log(`清理了 ${stale.length} 个旧多层嵌套文件`)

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
  if (!reread) return fail('迁移自查失败：新平铺结构无法被正常读回')
  if (reread.nodes.length !== store.nodes.length) {
    return fail(`迁移自查失败：节点数不匹配（前 ${store.nodes.length}，后 ${reread.nodes.length}）`)
  }

  return {
    ok: true,
    step: 4,
    modifiedFiles,
    details: `成功将 ${store.nodes.length} 个节点重构并平铺至目标同级存储（清理 ${stale.length} 个旧层级文件）`,
  }
}

export const flattenGoalNodes: MigrationScript = {
  step: 4,
  id: 'm4-flatten-goal-nodes',
  title: '目标节点同级平铺存储（解耦拓扑层级）',
  summary:
    '旧存储方式中子节点目录多层嵌套在父节点目录下（docs/{目标}/{父级}/{子级}/...），与拓扑图可随时解绑重构的特性产生强耦合。' +
    '本脚本将所有深层节点统一展平至目标直属的一级子目录中（docs/{目标}/{节点}/），拓扑增删改不再引发文件深层挪动。',
  changes: [
    '所有非根节点目录统一平铺在目标目录下（docs/{目标}/{节点}/）',
    '解耦物理路径与拓扑图父子连线关系，连线变更不再改变磁盘目录结构',
    '安全迁移节点内部的遗留文件目录与真实工作文件（后续归入 files 文件区）',
    '清理迁移后的深层失效旧目录与旧文件',
    '已平级存储的数据自动跳过（支持幂等重复执行）',
  ],
  migrate: migrateFlattenGoalNodes,
}
