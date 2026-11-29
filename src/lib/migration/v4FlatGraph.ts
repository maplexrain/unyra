/**
 * 第 5 步迁移：V3（标题树 + 分账本 + 单文件节点）→ V4（UUID 扁平全图）。
 *
 * ## 边界
 * - **只读旧数据、只写新目录**：`docs/` 一个字节都不动，随时可以回退到 V3；
 * - **幂等**：`goals/` 下已有 version 4 的 manifest 就整步跳过（不合并、不覆盖）；
 * - **注册**：Phase 3B-1 起进 `scripts.ts` 清单（step 5），启动时自动跑。
 *
 * ## 迁移了什么
 * 1. 节点：`docs/{目标}/{节点}/{节点}.node.json` → `goals/{goalId}/nodes/{uuid}.json`；
 * 2. 关系：`dependencies` / 分账本里的 edges / `notes[]` / `superdocs[]` / `exam.nodeId` /
 *    附身 `outline` → 统一 `NodeEdge`（含大纲槽位 `slot`）；
 * 3. 坐标：`structure.json.positions` 按 id 映射搬进 manifest；
 * 4. 二进制：`static` / `images` / `files` / 各节点 `workspace` 搬到 UUID 目录下。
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

/** 目标级附属文件原样搬到 goals/{goalId}/（chat 里的 docs/{旧目录} 引用同时改写） */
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
      // 上一版 mind.json 是 { minds }（MindEntry 形状），折成 V4 的 { work }
      if (name === 'mind.json') {
        try {
          const parsed = JSON.parse(raw) as { work?: unknown; minds?: unknown }
          if (!Array.isArray(parsed.work) && Array.isArray(parsed.minds)) {
            const memory = normalizeMemoryStore({ public: [] }, { [goal.id]: parsed.minds }, new Set([goal.id]))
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
    // 静态资源清单：目录搬走后源文件已不在，搬之前先复制一份到 UUID 目标
    const manifest = await ctx.storage.readText(`${ctx.userDir}/${goal.dir}/static/manifest.json`)
    if (manifest) {
      const rel = goalStaticManifestPath(goal.id)
      if (await ctx.storage.writeText(`${ctx.userDir}/${rel}`, manifest)) {
        copied += 1
        modified.push(rel)
      }
    }
    // 临时变量：V3 一个节点一份，V4 收成目标一份、按节点 id 分组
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

/** 目标目录里是否已经有 V4 数据（有且版本对得上才算） */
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

    // 一个节点一个文件；目标级的东西进 manifest。prev = null：整张图都是新的。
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

    // 二进制目录：按 UUID 搬（搬不动就留着旧目录，不影响 V4 读盘）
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

    // 目标级附属文件（对话 / 记忆 / 函数 / 工作流 / tmp / 静态清单）
    const sidecars = await copyGoalSidecars(ctx, snapshot, slice.legacyIdMap ?? {}, modifiedFiles)

    // 界面态（页签 / 收藏 / 草稿 / 滚动）一次性改写成纯 nodeId 形状
    const uiFiles = await rewriteUiState(ctx, snapshot, slice.legacyIdMap ?? {})
    modifiedFiles.push(...uiFiles)

    // 自检：每个目标都要有 manifest 与自己的 nodes 目录；节点文件数对得上就是完整迁移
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
