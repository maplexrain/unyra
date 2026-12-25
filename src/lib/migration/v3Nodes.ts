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
import { t } from '../../i18n'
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
    return { ok: true, step: 3, modifiedFiles: [], details: t('No data to migrate') }
  }

  ctx.log(`Found ${textFiles.length} text file(s); reading the old layout…`)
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
    return { ok: true, step: 3, modifiedFiles: [], details: t('No nodes in the old layout (already migrated)') }
  }
  ctx.log(`Read ${store.goals.length} goal(s), ${store.nodes.length} node(s)`)

  // Same source as runtime: flatten into the new layout
  const desired = buildDocs(store)

  // 1. Write new files (overwrite, rerunnable)
  const modifiedFiles: string[] = []
  for (const [rel, text] of desired) {
    const ok = await ctx.storage.writeText(`${prefix}${rel}`, text)
    if (!ok) return fail(t('Failed to write {0}', rel))
    modifiedFiles.push(rel)
  }
  ctx.log(`Wrote ${modifiedFiles.length} new file(s)`)

  // 2. Delete old files the new layout no longer produces (.md / .meta.json / .notes/ / superdocs/ / exams/ …)
  const keep = new Set(desired.keys())
  const stale = [...files.keys()].filter((rel) => !keep.has(rel))
  for (const rel of stale) {
    const ok = await ctx.storage.removePath(`${prefix}${rel}`)
    if (!ok) ctx.log(`[Note] Failed to delete old file (will be collected again on next save): ${rel}`)
  }
  ctx.log(`Removed ${stale.length} old file(s)`)

  // 3. Self-check: the new layout must be readable back, with no node missing.
  const written = new Map<string, string>()
  for (const rel of modifiedFiles) written.set(rel, desired.get(rel) ?? '')
  const reread = parseDocsV3(written, state)
  if (!reread) return fail(t('Migration self-check failed: the written files cannot be read back (do not touch the docs directory; back up first, then report)'))
  if (reread.nodes.length !== store.nodes.length) {
    return fail(
      t('Migration self-check failed: {0} nodes before migration, {1} read back afterward', store.nodes.length, reread.nodes.length),
    )
  }

  return {
    ok: true,
    step: 3,
    modifiedFiles,
    details: t('Merged files for {0} nodes (deleted {1} old files)', store.nodes.length, stale.length),
  }
}

export const nodeFiles: MigrationScript = {
  step: 3,
  id: 'm3-node-single-file',
  title: 'Merge node files (one file per node)',
  summary:
    'In the old layout a node was spread across seven files: body .md, outline .outline.json, .meta.json, notes under notes/, super docs under superdocs/, exams under exams/ (exams and super docs were also duplicated in meta). This script folds them into one {node}.node.json and deletes the old files; adding a widget only needs a parts entry going forward.',
  changes: [
    'Each node gains {node}.node.json holding body / outline / notes / exams / super docs',
    'Remove old .md / .meta.json / .outline.json / .notes/ / superdocs/ / exams/',
    'Exams and super docs are no longer double-written (meta.json used to hold a full copy)',
    'Note order now follows order inside the file, not a separate name list in meta',
    'Binaries (static / images / legacy file directories) stay in place, untouched by this channel',
    'Already-migrated goals are skipped (rerunnable)',
  ],
  migrate: migrateNodeFiles,
}
