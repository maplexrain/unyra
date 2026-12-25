/**
 * Migration 9: **exams move from exam nodes to .exam.xml files under files**.
 *
 * Old model: `kind:'exam'` + `data.questions/attempts` all on the node.
 * New model: `kind:'file'` + `data.viewer:'exam'`, the paper written to `goals/{goalId}/files/`;
 * the node keeps `data.exam` as a sync cache (attempts live only there, not written to XML).
 *
 * Same convention as m8: the original node keeps id / canvas position / edges / outline refs / tab
 * refs; the graph is updated only after the file writes successfully. Re-runs are idempotent and
 * only fill in missing files.
 */

import type { MigrationContext, MigrationScript, MigrationStepResult } from './types'
import { t } from '../../i18n'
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
  return (cleaned || 'Untitled exam').slice(0, 72)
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

/** Pure function: compute the migrated graph and the files to write. */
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
    // Legacy data may come from an earlier version: missing questions / attempts are treated as an empty paper; never let the migration crash on array length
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
  title: 'Exams to XML files',
  summary:
    'Write exam papers to goals/{goalId}/files/*.exam.xml, turning original exam nodes in place into file + viewer exam; ids / edges / positions / answer records stay unchanged.',
  changes: [
    'exam node kind=exam → file, data.viewer=exam',
    'Paper written to files/*.exam.xml (dedicated XML syntax; attempts stay in node cache)',
    'Old exam tabs, answer records, and agents keep working by original node id',
  ],
  async migrate(ctx: MigrationContext): Promise<MigrationStepResult> {
    const modifiedFiles: string[] = []
    const before = await hydrateV4Goals(storageOf(ctx))
    const result = migrateExamsToFiles(before)
    if (!result.exams) {
      ctx.log('No exam nodes; skipping this step')
      return {
        ok: true,
        step: 9,
        modifiedFiles,
        details: t('No exam nodes, skipped (idempotent)'),
      }
    }

    for (const file of result.files) {
      const ok = await ctx.storage.writeText(`${ctx.userDir}/${file.rel}`, file.content)
      if (!ok) return { ok: false, step: 9, modifiedFiles, error: t('Failed to write file: {0}', file.rel) }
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
      if (!ok) return { ok: false, step: 9, modifiedFiles, error: t('Failed to update {0}', rel) }
      modifiedFiles.push(rel)
    }

    const plan = diffPersistOps(before, result.state)
    for (const op of plan.writes) {
      const ok = await ctx.storage.writeJson(`${ctx.userDir}/${op.rel}`, op.json)
      if (!ok) return { ok: false, step: 9, modifiedFiles, error: t('Failed to write {0}', op.rel) }
      modifiedFiles.push(op.rel)
    }
    for (const rel of plan.removes) {
      const ok = await ctx.storage.removePath(`${ctx.userDir}/${rel}`)
      if (!ok) return { ok: false, step: 9, modifiedFiles, error: t('Failed to delete {0}', rel) }
      modifiedFiles.push(rel)
    }

    ctx.log(`Converted ${result.exams} exam(s) to files`)
    return {
      ok: true,
      step: 9,
      modifiedFiles,
      details: t('Converted {0} exams to files', result.exams),
    }
  },
}
