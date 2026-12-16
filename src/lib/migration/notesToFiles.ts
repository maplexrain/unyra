/**
 * Migration 7: **drop note nodes, move the body under files; rename project nodes to
 * directory nodes**.
 *
 * Note nodes (`kind = 'note'`) are cards in the V4 topology like documents, but have no
 * standalone file; the body lives only in node data. They're unified into real file
 * nodes now:
 *
 * 1. Each note's body is written to `goals/{goalId}/files/notes/{safe title}.{ext}`;
 * 2. The original node **keeps its id**, only kind changes to `file`, and data becomes the
 *    file binding (`@files/notes/…`); references in `data.memberIds`, canvas position,
 *    edges, and tab references therefore need no changes;
 * 3. `format` decides the extension (markdown→.md, text→.txt, html→.html, typst→.typ);
 * 4. Legacy `kind = 'project'` nodes become `directory` in place (data shape unchanged,
 *    only renamed);
 * 5. Same-name files get `-2`, `-3` automatically; no existing file is overwritten.
 *
 * Idempotent: skip outright when there are no note / project nodes; the graph is written
 * only after the files succeed. Re-running doesn't overwrite existing files (only fills
 * in what's missing).
 */

import type { MigrationContext, MigrationScript, MigrationStepResult } from './types'
import type { NodeRecord, V4GraphSlice } from '../../learn/v4/types'
import { diffPersistOps, hydrateV4Goals } from '../../learn/v4/persist'
import { goalDir } from '../../learn/v4/paths'

type LegacyNoteNode = Omit<NodeRecord, 'kind' | 'data'> & {
  kind: 'note'
  data: {
    content?: string
    format?: string
    summary?: string
  }
}

type LegacyProjectNode = Omit<NodeRecord, 'kind' | 'data'> & {
  kind: 'project'
  data: NodeRecord['data']
}

export interface NoteToFilePlan {
  goalId: string
  fileName: string
  rel: string
  content: string
  size: number
}

export interface NotesToFilesResult {
  state: V4GraphSlice
  files: NoteToFilePlan[]
  /** Number of note nodes converted to file */
  notes: number
  /** Number of project nodes converted to directory */
  projects: number
}

const NOTE_EXT: Record<string, string> = {
  markdown: '.md',
  text: '.txt',
  html: '.html',
  typst: '.typ',
}

function extOfNote(format: string | undefined): string {
  return NOTE_EXT[(format ?? 'markdown').toLowerCase()] ?? '.md'
}

/** Filename characters rejected by Windows / macOS / Linux, replaced uniformly with underscores */
function safeStem(raw: string): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .replace(/[. ]+$/g, '')
    .trim()
  return (cleaned || '笔记').slice(0, 80)
}

function fileNameOfNote(node: LegacyNoteNode, ext: string, used: Set<string>): string {
  const title = node.title.trim() || '笔记'
  const base = title.toLowerCase().endsWith(ext) ? title.slice(0, -ext.length) : title
  const stem = safeStem(base) || '笔记'
  let name = `${stem}${ext}`
  let i = 2
  while (used.has(name.toLowerCase())) {
    name = `${stem}-${i}${ext}`
    i++
  }
  used.add(name.toLowerCase())
  return name
}

/** Collect filenames already taken in the target (compare basename, to avoid overwriting same-named files in other directories) */
function usedNamesOf(state: V4GraphSlice, goalId: string): Set<string> {
  const used = new Set<string>()
  for (const node of Object.values(state.nodes)) {
    if (node.goalId !== goalId || node.kind !== 'file') continue
    const url = (node.data as { url?: unknown }).url
    if (typeof url !== 'string' || !url.trim()) continue
    const base = decodeURIComponent(url.split(/[\\/]/).pop() ?? '').trim().toLowerCase()
    if (base) used.add(base)
  }
  return used
}

/**
 * Pure function: compute the graph and files to write after note → file, project →
 * directory.
 *
 * Doesn't touch disk, for easy unit-test assertions; the migration script only writes
 * bodies per `files` then persists the graph.
 */
export function migrateNotesToFiles(state: V4GraphSlice): NotesToFilesResult {
  const nodes: Record<string, NodeRecord> = { ...state.nodes }
  const files: NoteToFilePlan[] = []
  const usedByGoal = new Map<string, Set<string>>()
  let notes = 0
  let projects = 0

  for (const node of Object.values(state.nodes)) {
    if ((node.kind as string) === 'project') {
      const project = node as unknown as LegacyProjectNode
      nodes[project.id] = { ...project, kind: 'directory' } as unknown as NodeRecord
      projects += 1
      continue
    }
    if ((node.kind as string) !== 'note') continue

    const note = node as unknown as LegacyNoteNode
    const ext = extOfNote(note.data.format)
    const used = usedByGoal.get(note.goalId) ?? usedNamesOf(state, note.goalId)
    usedByGoal.set(note.goalId, used)
    const fileName = fileNameOfNote(note, ext, used)
    const rel = `${goalDir(note.goalId)}/files/notes/${fileName}`
    const content = note.data.content ?? ''
    files.push({ goalId: note.goalId, fileName, rel, content, size: new TextEncoder().encode(content).byteLength })
    nodes[note.id] = {
      ...note,
      kind: 'file',
      data: {
        fileKind: 'local',
        url: `@files/notes/${fileName}`,
        pathBound: true,
      },
    } as unknown as NodeRecord
    notes += 1
  }

  return {
    state: notes || projects ? { ...state, nodes } : state,
    files,
    notes,
    projects,
  }
}

function storageOf(ctx: MigrationContext) {
  return {
    listDir: (rel: string) => ctx.storage.listDir(`${ctx.userDir}/${rel}`),
    readJson: <T>(rel: string) => ctx.storage.readJson<T>(`${ctx.userDir}/${rel}`),
  }
}

interface ManifestEntry {
  hash: string
  fileName: string
  originalName: string
  size: number
  createdAt: number
}

async function sha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource)
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

export const notesToFilesMigration: MigrationScript = {
  step: 7,
  id: 'm7-notes-to-files',
  title: '笔记转文件、项目改名目录',
  summary: '把笔记正文写入 files/notes，并把笔记节点原地改成文件节点；项目节点更名为目录节点。',
  changes: [
    '笔记节点 kind=note → file，正文写到 goals/{goalId}/files/notes/',
    '节点 id / 边 / 画布位置 / 归纳引用保持不变',
    '项目节点 kind=project → directory（用户可见名：目录）',
  ],
  async migrate(ctx: MigrationContext): Promise<MigrationStepResult> {
    const modifiedFiles: string[] = []
    const before = await hydrateV4Goals(storageOf(ctx))
    const result = migrateNotesToFiles(before)
    if (!result.notes && !result.projects) {
      ctx.log('没有笔记 / 项目节点，本步跳过')
      return { ok: true, step: 7, modifiedFiles, details: '没有笔记 / 项目节点，跳过（幂等）' }
    }

    // Write the body first: if the file write fails, the graph stays as-is and the next launch can retry.
    for (const file of result.files) {
      const ok = await ctx.storage.writeText(`${ctx.userDir}/${file.rel}`, file.content)
      if (!ok) {
        return { ok: false, step: 7, modifiedFiles, error: `写入笔记文件失败：${file.rel}` }
      }
      modifiedFiles.push(file.rel)
    }

    // Also register in the target files/manifest.json: later new same-name files will see these names and yield automatically,
    // so migrated note bodies aren't overwritten.
    const byGoal = new Map<string, NoteToFilePlan[]>()
    for (const file of result.files) {
      const list = byGoal.get(file.goalId) ?? []
      list.push(file)
      byGoal.set(file.goalId, list)
    }
    for (const [goalId, plans] of byGoal) {
      const rel = `${goalDir(goalId)}/files/manifest.json`
      const existing = await ctx.storage
        .readJson<{ version?: number; files?: ManifestEntry[] }>(`${ctx.userDir}/${rel}`)
        .catch(() => null)
      const entries = Array.isArray(existing?.files) ? [...existing.files] : []
      const taken = new Set(entries.map((e) => e.fileName.toLowerCase()))
      const createdAt = Date.now()
      for (const plan of plans) {
        if (taken.has(plan.fileName.toLowerCase())) continue
        entries.push({
          hash: await sha256(plan.content),
          fileName: plan.fileName,
          originalName: plan.fileName,
          size: plan.size,
          createdAt,
        })
        taken.add(plan.fileName.toLowerCase())
      }
      const ok = await ctx.storage.writeJson(`${ctx.userDir}/${rel}`, { version: 1, files: entries })
      if (!ok) return { ok: false, step: 7, modifiedFiles, error: `更新 ${rel} 失败` }
      modifiedFiles.push(rel)
    }

    const plan = diffPersistOps(before, result.state)
    for (const op of plan.writes) {
      const ok = await ctx.storage.writeJson(`${ctx.userDir}/${op.rel}`, op.json)
      if (!ok) return { ok: false, step: 7, modifiedFiles, error: `写入 ${op.rel} 失败` }
      modifiedFiles.push(op.rel)
    }
    for (const rel of plan.removes) {
      const ok = await ctx.storage.removePath(`${ctx.userDir}/${rel}`)
      if (!ok) return { ok: false, step: 7, modifiedFiles, error: `删除 ${rel} 失败` }
      modifiedFiles.push(rel)
    }

    ctx.log(`笔记转文件 ${result.notes} 个，项目改目录 ${result.projects} 个`)
    return {
      ok: true,
      step: 7,
      modifiedFiles,
      details: `笔记转文件 ${result.notes} 个；项目改目录 ${result.projects} 个`,
    }
  },
}
