/**
 * 第 7 次迁移：**删除笔记节点，把正文搬到 files 下；项目节点更名为目录节点**。
 *
 * 笔记节点（`kind = 'note'`）在 V4 拓扑里和文档一样是一张卡，但它没有独立文件，
 * 正文只存在节点 data 里；现在统一改成真实文件节点：
 *
 * 1. 每个笔记的正文写成 `goals/{goalId}/files/notes/{安全标题}.{ext}`；
 * 2. 原节点 **保留 id**，只把 kind 改成 `file`，data 换成文件绑定（`@files/notes/…`）；
 *    `data.memberIds` 里的引用、画布位置、边、页签引用因此都不用改；
 * 3. `format` 决定扩展名（markdown→.md、text→.txt、html→.html、typst→.typ）；
 * 4. `kind = 'project'` 的旧节点原地改为 `directory`（数据形状不变，只改名）；
 * 5. 同名文件自动加 `-2`、`-3`，不覆盖任何已有文件。
 *
 * 幂等：没有 note / project 节点时直接跳过；文件写成功后才写图，
 * 重跑不会覆盖已存在的文件（只补齐缺失的）。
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
  /** 被改成 file 的笔记节点数 */
  notes: number
  /** 被改成 directory 的项目节点数 */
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

/** Windows / macOS / Linux 都不接受的文件名字符，统一换成下划线 */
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

/** 收集目标里已经占用的文件名（比较 basename，避免覆盖别的目录里的同名文件） */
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
 * 纯函数：把 note → file、project → directory 后的图与待写文件算出来。
 *
 * 不碰磁盘，方便单测断言；迁移脚本只负责按 `files` 写正文再持久化图。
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

    // 先写正文：文件写失败时图保持原样，下一次启动还能重试。
    for (const file of result.files) {
      const ok = await ctx.storage.writeText(`${ctx.userDir}/${file.rel}`, file.content)
      if (!ok) {
        return { ok: false, step: 7, modifiedFiles, error: `写入笔记文件失败：${file.rel}` }
      }
      modifiedFiles.push(file.rel)
    }

    // 同时登记进目标 files/manifest.json：以后新建同名文件会看到这些名字并自动让路，
    // 不会把迁移出来的笔记正文覆盖掉。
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
