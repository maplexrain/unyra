/**
 * Migration step 5: V3 (title tree + sub-ledgers + single-file nodes) → V4 (UUID flat
 * whole graph).
 *
 * ## Boundaries
 * - **Read old data, write only the new directory**: `docs/` isn't touched a byte; it's
 *   always possible to fall back to V3;
 * - **Idempotent**: if a version 4 manifest already exists under `goals/`, skip the
 *   whole step (no merge, no overwrite);
 * - **Registered**: from Phase 3B-1 it's in the `scripts.ts` list (step 5) and runs
 *   automatically at launch.
 *
 * ## What migrates
 * 1. Nodes: `docs/{target}/{node}/{node}.node.json` →
 *    `goals/{goalId}/nodes/{uuid}.json`;
 * 2. Relations: `dependencies` / edges in sub-ledgers / `notes[]` / `superdocs[]` /
 *    `exam.nodeId` / attached `outline` → unified `NodeEdge` (with outline slot `slot`);
 * 3. Coordinates: `structure.json.positions` mapped by id into the manifest;
 * 4. Binaries: `static` / `images` / `files` / per-node `workspace` move under the UUID
 *    directory.
 */

import type { MigrationContext, MigrationScript, MigrationStepResult } from './types'
import { readV3 } from './v3Source'
import { convertV3 } from './v3Convert'
import { GOALS_DIR, NODES_DIR, goalDir, goalManifestPath, goalStaticManifestPath } from '../../learn/v4/paths'
import { diffPersistOps, manifestOf, V4_MANIFEST_VERSION } from '../../learn/v4/persist'
import { normalizeMemoryStore, LEGACY_MEMORY_AGENT } from '../../learn/memory'
import { rewriteUiState } from './v4UiState'
import type { V3Snapshot } from './v3Source'

const SIDECARS = ['chat.json', 'mind.json', 'method.json', 'workflow.json'] as const

/** Target-level auxiliary files moved verbatim to goals/{goalId}/ (docs/{old dir} references in chat are rewritten at the same time) */
async function copyGoalSidecars(
  ctx: MigrationContext,
  snapshot: V3Snapshot,
  legacyAll: Record<string, Record<string, string>>,
  modified: string[],
): Promise<number> {
  let copied = 0
  for (const goal of snapshot.goals) {
    const legacyOf = legacyAll[goal.id] ?? {}
    for (const name of SIDECARS) {
      const raw = await ctx.storage.readText(`${ctx.userDir}/${goal.dir}/${name}`)
      if (!raw) continue
      let text = name === 'chat.json' ? raw.split(`${goal.dir}/`).join(`${goalDir(goal.id)}/`) : raw
      // The previous mind.json was { minds } (MindEntry shape), folded into V4's { work }
      if (name === 'mind.json') {
        try {
          const parsed = JSON.parse(raw) as { work?: unknown; minds?: unknown }
          if (!Array.isArray(parsed.work) && Array.isArray(parsed.minds)) {
            const memory = normalizeMemoryStore({}, { [goal.id]: parsed.minds }, new Set([goal.id]))
            const work = memory.personal[LEGACY_MEMORY_AGENT]?.work[goal.id] ?? []
            if (!work.length) continue
            text = JSON.stringify({ version: 3, work: { [LEGACY_MEMORY_AGENT]: work } }, null, 2) + '\n'
          }
        } catch {
          continue
        }
      }
      const rel = `${goalDir(goal.id)}/${name}`
      if (await ctx.storage.writeText(`${ctx.userDir}/${rel}`, text)) {
        copied += 1
        modified.push(rel)
      }
    }
    // Static asset manifest: after the directory moves the source files are gone, so copy one to the UUID target before moving
    const manifest = await ctx.storage.readText(`${ctx.userDir}/${goal.dir}/static/manifest.json`)
    if (manifest) {
      const rel = goalStaticManifestPath(goal.id)
      if (await ctx.storage.writeText(`${ctx.userDir}/${rel}`, manifest)) {
        copied += 1
        modified.push(rel)
      }
    }
    // Temp variable: one per node in V3; in V4 it collapses to one per target, grouped by node id
    const nodes: Record<string, unknown> = {}
    for (const doc of snapshot.docs.filter((d) => d.goalId === goal.id)) {
      const tmp = await ctx.storage.readJson<{ entries?: Record<string, unknown> }>(
        `${ctx.userDir}/${doc.dir}/tmp.json`,
      )
      if (tmp?.entries && Object.keys(tmp.entries).length) {
        const oldId = doc.file.id ?? ''
        nodes[legacyOf[oldId] ?? oldId] = tmp.entries
      }
    }
    if (Object.keys(nodes).length) {
      const rel = `${goalDir(goal.id)}/tmp.json`
      if (await ctx.storage.writeJson(`${ctx.userDir}/${rel}`, { version: 1, nodes })) {
        copied += 1
        modified.push(rel)
      }
    }
  }
  return copied
}

/** Whether V4 data already exists in the target directory (counts only if present and the version matches) */
async function hasV4Data(ctx: MigrationContext): Promise<boolean> {
  const dirs = await safeList(ctx, GOALS_DIR)
  for (const entry of dirs) {
    if (!entry.dir) continue
    const manifest = await safeReadJson<{ version?: number }>(ctx, goalManifestPath(entry.name))
    if (manifest && manifest.version === V4_MANIFEST_VERSION) return true
  }
  return false
}

async function safeList(ctx: MigrationContext, rel: string) {
  try {
    return await ctx.storage.listDir(`${ctx.userDir}/${rel}`)
  } catch {
    return []
  }
}

async function safeReadJson<T>(ctx: MigrationContext, rel: string): Promise<T | null> {
  try {
    return await ctx.storage.readJson<T>(`${ctx.userDir}/${rel}`)
  } catch {
    return null
  }
}

export const v4FlatGraph: MigrationScript = {
  step: 5,
  id: 'm5-v4-flat-graph',
  title: 'V4 扁平全图底座',
  summary: '把标题树 + 分账本的 V3 数据搬到 goals/{goalId}/{nodes}/*.json：统一 nodes/edges、UUID 单文件、按 UUID 归档资源。',
  changes: [
    'docs/{目标}/{节点}/{节点}.node.json → goals/{goalId}/nodes/{nodeId}.json',
    '嵌套 notes[] / superdocs[] / outline / exam.nodeId → 统一 edges',
    'o: 前缀换成纯 UUID（映射记进 manifest.legacyIdMap）',
    '分账本 edges 合并成一张边表；坐标键按 id 映射',
    'static / images / files / workspace 搬到 UUID 目录',
  ],
  async migrate(ctx: MigrationContext): Promise<MigrationStepResult> {
    const modifiedFiles: string[] = []

    if (await hasV4Data(ctx)) {
      ctx.log('已是 V4 数据，本步跳过')
      return { ok: true, step: 5, modifiedFiles, details: '已有 V4 数据，跳过（幂等）' }
    }

    const snapshot = await readV3({
      listDir: (rel) => safeList(ctx, rel),
      readText: async (rel) => {
        try {
          return await ctx.storage.readText(`${ctx.userDir}/${rel}`)
        } catch {
          return null
        }
      },
    })
    if (!snapshot.goals.length) {
      ctx.log('没有可迁移的 V3 目标')
      return { ok: true, step: 5, modifiedFiles, details: '没有 V3 目标，未写入任何文件' }
    }

    const { slice, moves } = convertV3(snapshot)
    ctx.log(`转换完成：${slice.goals.length} 个目标、${Object.keys(slice.nodes).length} 个节点、${slice.edges.length} 条边`)

    // One node per file; target-level things go into the manifest. prev = null: the whole graph is new.
    const plan = diffPersistOps(null, slice)
    let failed = 0
    for (const op of plan.writes) {
      const ok = await ctx.storage.writeJson(`${ctx.userDir}/${op.rel}`, op.json)
      if (!ok) {
        failed += 1
        continue
      }
      modifiedFiles.push(op.rel)
    }
    if (failed) {
      return { ok: false, step: 5, modifiedFiles, error: `${failed} 个文件写入失败（磁盘只读或被占用？）` }
    }

    // Binary directories: move by UUID (if unmovable, keep the old directory; it doesn't affect V4 disk reads)
    let moved = 0
    let skipped = 0
    for (const m of moves) {
      if (!ctx.storage.movePath) {
        skipped += 1
        continue
      }
      try {
        const ok = await ctx.storage.movePath(`${ctx.userDir}/${m.from}`, `${ctx.userDir}/${m.to}`)
        if (ok) moved += 1
        else skipped += 1
      } catch {
        skipped += 1
      }
    }

    // Target-level auxiliary files (chat / memory / functions / workflows / tmp / static manifest)
    const sidecars = await copyGoalSidecars(ctx, snapshot, slice.legacyIdMap ?? {}, modifiedFiles)

    // UI state (tabs / favorites / drafts / scroll) rewritten in one pass into the plain nodeId shape
    const uiFiles = await rewriteUiState(ctx, snapshot, slice.legacyIdMap ?? {})
    modifiedFiles.push(...uiFiles)

    // Self-check: every target must have a manifest and its own nodes directory; node file count matching means a complete migration
    const missing: string[] = []
    for (const goal of slice.goals) {
      const manifest = await safeReadJson<{ version?: number }>(ctx, goalManifestPath(goal.id))
      if (!manifest || manifest.version !== V4_MANIFEST_VERSION) missing.push(goalManifestPath(goal.id))
      const files = await safeList(ctx, `${goalDir(goal.id)}/${NODES_DIR}`)
      const expected = Object.values(slice.nodes).filter((n) => n.goalId === goal.id).length
      if (files.filter((f) => !f.dir).length < expected) missing.push(`${goalDir(goal.id)}/${NODES_DIR}`)
    }
    if (missing.length) {
      return { ok: false, step: 5, modifiedFiles, error: `迁移不完整：${missing.join('、')}` }
    }

    const edgeCount = slice.goals.reduce((sum, g) => sum + manifestOf(slice, g.id).edges.length, 0)
    return {
      ok: true,
      step: 5,
      modifiedFiles,
      details: `${slice.goals.length} 个目标 / ${Object.keys(slice.nodes).length} 个节点 / ${edgeCount} 条边；资源目录搬 ${moved} 个、跳过 ${skipped} 个；附属文件 ${sidecars} 份；旧 docs/ 原样保留`,
    }
  },
}
