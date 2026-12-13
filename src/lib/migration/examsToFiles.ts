/**
 * 第 9 次迁移：**试卷从 exam 节点搬到 files 里的 .exam.xml**。
 *
 * 旧模型：`kind:'exam'` + `data.questions/attempts` 全在节点里。
 * 新模型：`kind:'file'` + `data.viewer:'exam'`，卷面写进 `goals/{goalId}/files/`，
 * 节点保留 `data.exam` 作为同步缓存（attempts 只留在这里，不写进 XML）。
 *
 * 与 m8 同一套口径：原节点保留 id / 画布坐标 / 边 / 归纳引用 / 页签引用，
 * 文件先写成功才改图；重跑幂等，只补缺失文件。
 */

import type { MigrationContext, MigrationScript, MigrationStepResult } from './types'
import type { NodeRecord, V4GraphSlice } from '../../learn/v4/types'
import type { ExamData } from '../../learn/v4/model'
import { diffPersistOps, hydrateV4Goals } from '../../learn/v4/persist'
import { goalDir } from '../../learn/v4/paths'
import { emptyExamXml, EXAM_XML_EXT, paperOfExamData, serializeExamXml } from '../../learn/exam/xml'

type LegacyExamNode = Omit<NodeRecord, 'kind' | 'data'> & {
  kind: 'exam'
  data: ExamData
}

export interface ExamFilePlan {
  goalId: string
  fileName: string
  rel: string
  content: string
  size: number
}

export interface ExamsToFilesResult {
  state: V4GraphSlice
  files: ExamFilePlan[]
  exams: number
}

function safeStem(raw: string): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .replace(/[. ]+$/g, '')
    .trim()
  return (cleaned || '未命名试卷').slice(0, 72)
}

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

function fileNameOf(title: string, id: string, used: Set<string>): string {
  const base = safeStem(title).replace(/\.exam\.xml$/i, '')
  const tail = id.replace(/[^a-z0-9]/gi, '').slice(-8) || 'exam'
  let name = `${base}-${tail}${EXAM_XML_EXT}`
  let n = 2
  while (used.has(name.toLowerCase())) {
    name = `${base}-${tail}-${n}${EXAM_XML_EXT}`
    n++
  }
  used.add(name.toLowerCase())
  return name
}

/** 纯函数：算出迁移后的图与待写文件。 */
export function migrateExamsToFiles(state: V4GraphSlice): ExamsToFilesResult {
  const nodes: Record<string, NodeRecord> = { ...state.nodes }
  const files: ExamFilePlan[] = []
  const usedByGoal = new Map<string, Set<string>>()
  let exams = 0

  for (const node of Object.values(state.nodes)) {
    if ((node.kind as string) !== 'exam') continue
    const legacy = node as unknown as LegacyExamNode
    const used = usedByGoal.get(node.goalId) ?? usedNamesOf(state, node.goalId)
    usedByGoal.set(node.goalId, used)
    const fileName = fileNameOf(node.title, node.id, used)
    // 旧数据可能来自更早的版本：缺 questions / attempts 时按空卷处理，绝不让迁移崩在数组长度上
    const questions = Array.isArray(legacy.data.questions) ? legacy.data.questions : []
    const attempts = Array.isArray(legacy.data.attempts) ? legacy.data.attempts : []
    const examKind = legacy.data.examKind ?? 'quiz'
    const level = legacy.data.level ?? 'medium'
    const minutes = typeof legacy.data.minutes === 'number' ? legacy.data.minutes : 0
    const content = questions.length
      ? serializeExamXml(paperOfExamData({ ...legacy.data, questions, attempts, examKind, level, minutes }))
      : emptyExamXml(node.title)
    files.push({
      goalId: node.goalId,
      fileName,
      rel: `${goalDir(node.goalId)}/files/${fileName}`,
      content,
      size: new TextEncoder().encode(content).byteLength,
    })
    nodes[node.id] = {
      ...node,
      kind: 'file',
      data: {
        fileKind: 'local',
        url: `@files/${fileName}`,
        pathBound: true,
        viewer: 'exam',
        viewerMeta: {
          questions: questions.length,
          attempts: attempts.length,
          examKind,
          level,
          minutes,
        },
        exam: {
          examKind,
          level,
          minutes,
          questions,
          attempts,
        },
      },
    } as unknown as NodeRecord
    exams += 1
  }

  return {
    state: exams ? { ...state, nodes } : state,
    files,
    exams,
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
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export const examsToFilesMigration: MigrationScript = {
  step: 9,
  id: 'm9-exams-to-files',
  title: '试卷转 XML 文件',
  summary:
    '把试卷卷面写入 goals/{goalId}/files/*.exam.xml，原 exam 节点原地改成 file + viewer exam；id / 边 / 坐标 / 作答记录保持不变。',
  changes: [
    'exam 节点 kind=exam → file，data.viewer=exam',
    '卷面写入 files/*.exam.xml（专属 XML 语法；attempts 仍留在节点缓存）',
    '旧 exam 页签、作答记录和 agent 仍按原节点 id 工作',
  ],
  async migrate(ctx: MigrationContext): Promise<MigrationStepResult> {
    const modifiedFiles: string[] = []
    const before = await hydrateV4Goals(storageOf(ctx))
    const result = migrateExamsToFiles(before)
    if (!result.exams) {
      ctx.log('没有 exam 节点，本步跳过')
      return {
        ok: true,
        step: 9,
        modifiedFiles,
        details: '没有试卷节点，跳过（幂等）',
      }
    }

    for (const file of result.files) {
      const ok = await ctx.storage.writeText(`${ctx.userDir}/${file.rel}`, file.content)
      if (!ok) return { ok: false, step: 9, modifiedFiles, error: `写入文件失败：${file.rel}` }
      modifiedFiles.push(file.rel)
    }

    const byGoal = new Map<string, ExamFilePlan[]>()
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
      if (!ok) return { ok: false, step: 9, modifiedFiles, error: `更新 ${rel} 失败` }
      modifiedFiles.push(rel)
    }

    const plan = diffPersistOps(before, result.state)
    for (const op of plan.writes) {
      const ok = await ctx.storage.writeJson(`${ctx.userDir}/${op.rel}`, op.json)
      if (!ok) return { ok: false, step: 9, modifiedFiles, error: `写入 ${op.rel} 失败` }
      modifiedFiles.push(op.rel)
    }
    for (const rel of plan.removes) {
      const ok = await ctx.storage.removePath(`${ctx.userDir}/${rel}`)
      if (!ok) return { ok: false, step: 9, modifiedFiles, error: `删除 ${rel} 失败` }
      modifiedFiles.push(rel)
    }

    ctx.log(`试卷转文件 ${result.exams} 个`)
    return {
      ok: true,
      step: 9,
      modifiedFiles,
      details: `试卷转文件 ${result.exams} 个`,
    }
  },
}
