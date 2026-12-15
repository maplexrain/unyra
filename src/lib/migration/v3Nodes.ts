/**
 * Migration 3: **merge a node's seven files into one**.
 *
 * ## Why a one-time migration rather than on-read compatibility
 *
 * In the old layout a node was spread into `{node}.md` + `{node}.meta.json` + `{node}.outline.json` +
 * `{node}.notes/*.md` + `superdocs/*.html` + `exams/*.json`; the new layout has only one
 * `{node}.node.json`. If this folding were written into parseDocs' daily path, it would become a
 * compatibility branch that can never be removed — every new widget would require asking again how
 * legacy ones count. So follow the repo's established route: **the migration script moves everything
 * once, and business code only recognizes the new shape** (the old parser stays only as a parachute
 * if migration fails).
 *
 * ## How it moves
 *
 * It does not rewrite its own reader: it reuses `parseDocsV2` to read the old tree into an in-memory
 * store, then flattens it into the new layout with `buildDocs` — **same source as the runtime**, so
 * there is no 'what the migration wrote differs from what runtime reads'. After writing the new
 * files, delete the old files the new layout no longer produces (`.md` / `.meta.json` /
 * `.outline.json` / `.notes/` / `superdocs/` / `exams/`).
 *
 * Binary assets (`static/` / `images/` / `workspace/`) are **not in this channel**: they never
 * entered the text map, so they are neither read nor deleted — directory names unchanged, assets
 * stay in place.
 *
 * ## Idempotency
 *
 * For users already migrated, `parseDocsV2` finds no `*.meta.json` and returns null directly → skip.
 * Rerunning after a mid-migration failure is fine: new files are overwritten, and old files that
 * were not fully deleted get deleted next time.
 */

import type { MigrationContext, MigrationScript, MigrationStepResult } from './types'
import { isAssetBinary } from '../../learn/store/assets'
import { DOCS_DIR } from './_legacy/layout'
import { buildDocs } from './_legacy/files/build'
import { parseDocsV2, parseDocsV3 } from './_legacy/files/parse'

/** Recursively list all files under a directory (relative to the user dir); the directory itself is not returned */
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

export async function migrateNodeFiles(ctx: MigrationContext): Promise<MigrationStepResult> {
  const fail = (error: string): MigrationStepResult => ({
    ok: false,
    step: 3,
    modifiedFiles: [],
    error,
  })

  const docsRoot = `${ctx.userDir}/${DOCS_DIR}`
  const prefix = `${ctx.userDir}/`
  const all = await listFiles(ctx, docsRoot)
  const textFiles = all.filter((rel) => !isAssetBinary(rel))
  if (!textFiles.length) {
    return { ok: true, step: 3, modifiedFiles: [], details: '没有可迁移的数据' }
  }

  ctx.log(`发现 ${textFiles.length} 个文本文件，开始读取旧布局…`)
  const files = new Map<string, string>()
  for (const rel of textFiles) {
    const text = await ctx.storage.readText(rel)
    if (text === null) continue
    // parseDocs recognizes paths relative to the user dir
    files.set(rel.slice(prefix.length), text)
  }

  const state = await ctx.storage.readJson<unknown>(`${ctx.userDir}/state.json`)
  const store = parseDocsV2(files, state)
  if (!store) {
    return { ok: true, step: 3, modifiedFiles: [], details: '没有旧布局的节点（已迁移过）' }
  }
  ctx.log(`读到 ${store.goals.length} 个目标、${store.nodes.length} 个节点`)

  // Same source as runtime: flatten into the new layout
  const desired = buildDocs(store)

  // 1. Write new files (overwrite, rerunnable)
  const modifiedFiles: string[] = []
  for (const [rel, text] of desired) {
    const ok = await ctx.storage.writeText(`${prefix}${rel}`, text)
    if (!ok) return fail(`写入 ${rel} 失败`)
    modifiedFiles.push(rel)
  }
  ctx.log(`写出 ${modifiedFiles.length} 个新文件`)

  // 2. Delete old files the new layout no longer produces (.md / .meta.json / .notes/ / superdocs/ / exams/ …)
  const keep = new Set(desired.keys())
  const stale = [...files.keys()].filter((rel) => !keep.has(rel))
  for (const rel of stale) {
    const ok = await ctx.storage.removePath(`${prefix}${rel}`)
    if (!ok) ctx.log(`[注意] 删除旧文件失败（下次保存会再收一次）：${rel}`)
  }
  ctx.log(`清掉 ${stale.length} 个旧文件`)

  // 3. Self-check: the new layout must be readable back, with no node missing.
  const written = new Map<string, string>()
  for (const rel of modifiedFiles) written.set(rel, desired.get(rel) ?? '')
  const reread = parseDocsV3(written, state)
  if (!reread) return fail('迁移自查失败：写出去的文件读不回来（docs 目录不要动，先备份再反馈）')
  if (reread.nodes.length !== store.nodes.length) {
    return fail(
      `迁移自查失败：迁移前 ${store.nodes.length} 个节点，迁移后读到 ${reread.nodes.length} 个`,
    )
  }

  return {
    ok: true,
    step: 3,
    modifiedFiles,
    details: `合并了 ${store.nodes.length} 个节点的文件（删除旧文件 ${stale.length} 个）`,
  }
}

export const nodeFiles: MigrationScript = {
  step: 3,
  id: 'm3-node-single-file',
  title: '节点文件合并（一个节点一个文件）',
  summary:
    '旧布局里一个节点散成七份文件：正文 .md、大纲 .outline.json、.meta.json、notes/ 下的笔记、' +
    'superdocs/ 下的超级文档、exams/ 下的试卷（试卷与超管还各有一份重复写在 meta 里）。' +
    '这个脚本把它们合并成一个 {节点}.node.json，并删掉旧文件——加一种挂件从此只要在 parts 里加一条。',
  changes: [
    '每个节点新增 {节点}.node.json：正文 / 大纲 / 笔记 / 试卷 / 超级文档全在里面',
    '删掉旧的 .md / .meta.json / .outline.json / .notes/ / superdocs/ / exams/',
    '试卷与超级文档不再双写（以前 meta.json 里还有一整份）',
    '笔记的排列顺序改为「文件里的顺序」，不再依赖 meta 里另记一份名字清单',
    '二进制（static / images / workspace）原地不动，不经过这条通道',
    '已经迁移过的目标跳过（可重复执行）',
  ],
  migrate: migrateNodeFiles,
}
