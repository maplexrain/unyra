/**
 * Migration 8: **superdocs / classrooms move from node fields to real files under
 * files**.
 *
 * Old model:
 * - superdoc = `kind:'superdoc'` node + `data.html`;
 * - classroom = `kind:'classroom'` node + `data.course` (JSON).
 *
 * New model:
 * - both contents are written to `goals/{goalId}/files/`;
 * - the original node **keeps its id / canvas coords / edges / summary references / tab
 *   references**; only kind changes to `file`, with `data.viewer` attached, so opening an
 *   old tab still finds the same content;
 * - superdoc writes `.html`, adding a `unyra-viewer=superdoc` self-describing marker in
 *   `<head>`;
 * - classroom writes `.lesson.xml`, serialized with `serializeLessonXml` as editable tag
 *   syntax.
 *
 * Idempotent: skip outright when there are no superdoc / classroom nodes; the graph is
 * written only after the files succeed. Re-running doesn't overwrite existing files
 * (only fills in what's missing).
 */

import type { MigrationContext, MigrationScript, MigrationStepResult } from './types'
import type { NodeRecord, V4GraphSlice } from '../../learn/v4/types'
import type { ClassroomData, SuperdocData } from '../../learn/v4/model'
import type { LessonAction, LessonCourse, LessonScene } from '../../learn/classroom/types'
import { diffPersistOps, hydrateV4Goals } from '../../learn/v4/persist'
import { goalDir } from '../../learn/v4/paths'
import { emptySuperdocHtml, withSuperdocMarker } from '../../learn/superdocFile'
import { emptyLessonXml, LESSON_XML_EXT, serializeLessonXml } from '../../learn/classroom/xml'

type LegacySuperdocNode = Omit<NodeRecord, 'kind' | 'data'> & {
  kind: 'superdoc'
  data: SuperdocData
}

type LegacyClassroomNode = Omit<NodeRecord, 'kind' | 'data'> & {
  kind: 'classroom'
  data: ClassroomData
}

export interface MediaFilePlan {
  goalId: string
  viewer: 'superdoc' | 'classroom'
  fileName: string
  rel: string
  content: string
  size: number
}

export interface SuperdocsClassroomsToFilesResult {
  state: V4GraphSlice
  files: MediaFilePlan[]
  superdocs: number
  classrooms: number
}

/** Filename characters rejected by Windows / macOS / Linux, replaced uniformly with underscores */
function safeStem(raw: string): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .replace(/[. ]+$/g, '')
    .trim()
  return (cleaned || '未命名').slice(0, 80)
}

function fileNameOf(title: string, suffix: string, used: Set<string>, fallback: string): string {
  const trimmed = title.trim() || fallback
  const lowered = trimmed.toLowerCase()
  const base = lowered.endsWith(suffix)
    ? trimmed.slice(0, -suffix.length)
    : lowered.endsWith('.xml') && suffix === LESSON_XML_EXT
      ? trimmed.slice(0, -4)
      : trimmed
  const stem = safeStem(base) || fallback
  let name = `${stem}${suffix}`
  let i = 2
  while (used.has(name.toLowerCase())) {
    name = `${stem}-${i}${suffix}`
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function normalizeAction(raw: unknown): LessonAction | null {
  if (!isRecord(raw)) return null
  if (raw.type === 'speak' && typeof raw.text === 'string') {
    return {
      type: 'speak',
      text: raw.text,
      ...(typeof raw.subtitle === 'string' ? { subtitle: raw.subtitle } : {}),
      ...(typeof raw.blocking === 'boolean' ? { blocking: raw.blocking } : {}),
    }
  }
  if (raw.type === 'visual' && typeof raw.verb === 'string' && typeof raw.target === 'string') {
    return {
      type: 'visual',
      verb: raw.verb as never,
      target: raw.target,
      ...(isRecord(raw.params) ? { params: raw.params as never } : {}),
      ...(typeof raw.blocking === 'boolean' ? { blocking: raw.blocking } : {}),
    }
  }
  if (raw.type === 'wait' && typeof raw.duration === 'number') {
    return { type: 'wait', duration: raw.duration, blocking: true }
  }
  if (raw.type === 'checkpoint') {
    return {
      type: 'checkpoint',
      ...(typeof raw.title === 'string' ? { title: raw.title } : {}),
      ...(typeof raw.sfx === 'string' ? { sfx: raw.sfx } : {}),
      blocking: true,
    }
  }
  return null
}

/** The migration only guarantees 'serializable'; verb allowlist / target matching are still reported by auditCourse on open */
function normalizeCourseForXml(raw: unknown, fallbackTitle: string): LessonCourse {
  if (!isRecord(raw) || !Array.isArray(raw.scenes)) {
    return { courseId: `course_${Date.now()}`, title: fallbackTitle, description: '', scenes: [] }
  }
  const scenes: LessonScene[] = []
  raw.scenes.forEach((sceneRaw, index) => {
    if (!isRecord(sceneRaw)) return
    const id = typeof sceneRaw.id === 'string' && sceneRaw.id.trim() ? sceneRaw.id : `scene_${index + 1}`
    const actions = Array.isArray(sceneRaw.actions)
      ? sceneRaw.actions.map(normalizeAction).filter((a): a is LessonAction => !!a)
      : []
    scenes.push({
      id,
      title:
        typeof sceneRaw.title === 'string' && sceneRaw.title.trim()
          ? sceneRaw.title
          : `画面 ${index + 1}`,
      html: typeof sceneRaw.html === 'string' ? sceneRaw.html : '',
      ...(typeof sceneRaw.sfx === 'string' && sceneRaw.sfx ? { sfx: sceneRaw.sfx } : {}),
      actions,
    })
  })
  return {
    courseId:
      typeof raw.courseId === 'string' && raw.courseId.trim()
        ? raw.courseId
        : `course_${Date.now()}`,
    title:
      typeof raw.title === 'string' && raw.title.trim() ? raw.title : fallbackTitle,
    ...(typeof raw.description === 'string' && raw.description
      ? { description: raw.description }
      : {}),
    scenes,
  }
}

function fileNodeData(viewer: 'superdoc' | 'classroom', url: string, meta: Record<string, number>) {
  return {
    fileKind: 'local' as const,
    url,
    pathBound: true,
    viewer,
    viewerMeta: meta,
  }
}

/**
 * Pure function: compute the post-migration graph and files to write. Doesn't touch
 * disk, for easy unit-test assertions.
 */
export function migrateSuperdocsClassroomsToFiles(
  state: V4GraphSlice,
): SuperdocsClassroomsToFilesResult {
  const nodes: Record<string, NodeRecord> = { ...state.nodes }
  const files: MediaFilePlan[] = []
  const usedByGoal = new Map<string, Set<string>>()
  let superdocs = 0
  let classrooms = 0

  for (const node of Object.values(state.nodes)) {
    const kind = node.kind as string
    if (kind !== 'superdoc' && kind !== 'classroom') continue

    const used = usedByGoal.get(node.goalId) ?? usedNamesOf(state, node.goalId)
    usedByGoal.set(node.goalId, used)

    if (kind === 'superdoc') {
      const legacy = node as unknown as LegacySuperdocNode
      const rawHtml = typeof legacy.data.html === 'string' ? legacy.data.html : ''
      const content = rawHtml.trim()
        ? withSuperdocMarker(rawHtml)
        : emptySuperdocHtml(node.title)
      const fileName = fileNameOf(node.title, '.html', used, '超级文档')
      const rel = `${goalDir(node.goalId)}/files/superdocs/${fileName}`
      files.push({
        goalId: node.goalId,
        viewer: 'superdoc',
        fileName,
        rel,
        content,
        size: new TextEncoder().encode(content).byteLength,
      })
      nodes[node.id] = {
        ...node,
        kind: 'file',
        data: fileNodeData('superdoc', `@files/superdocs/${fileName}`, { chars: content.length }),
      } as unknown as NodeRecord
      superdocs += 1
      continue
    }

    const legacy = node as unknown as LegacyClassroomNode
    const course = normalizeCourseForXml(legacy.data.course, node.title)
    const content = course.scenes.length ? serializeLessonXml(course) : emptyLessonXml(node.title)
    const fileName = fileNameOf(node.title, LESSON_XML_EXT, used, '课堂')
    const rel = `${goalDir(node.goalId)}/files/classrooms/${fileName}`
    files.push({
      goalId: node.goalId,
      viewer: 'classroom',
      fileName,
      rel,
      content,
      size: new TextEncoder().encode(content).byteLength,
    })
    nodes[node.id] = {
      ...node,
      kind: 'file',
      data: fileNodeData('classroom', `@files/classrooms/${fileName}`, {
        scenes: course.scenes.length,
      }),
    } as unknown as NodeRecord
    classrooms += 1
  }

  return {
    state: superdocs || classrooms ? { ...state, nodes } : state,
    files,
    superdocs,
    classrooms,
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

export const superdocsClassroomsToFilesMigration: MigrationScript = {
  step: 8,
  id: 'm8-superdocs-classrooms-to-files',
  title: '超级文档 / 课堂转文件',
  summary:
    '把超级文档 HTML 与课堂课件 XML 写入 goals/{goalId}/files，并把原节点原地改成带 viewer 的文件节点；id / 边 / 画布坐标保持不变。',
  changes: [
    'superdoc 节点 kind=superdoc → file，内容写到 files/superdocs/*.html（带 unyra-viewer meta）',
    'classroom 节点 kind=classroom → file，内容写到 files/classrooms/*.lesson.xml',
    '旧页签仍按原节点 id 打开，由 file.viewer 路由到超级文档 / 课堂查看器',
  ],
  async migrate(ctx: MigrationContext): Promise<MigrationStepResult> {
    const modifiedFiles: string[] = []
    const before = await hydrateV4Goals(storageOf(ctx))
    const result = migrateSuperdocsClassroomsToFiles(before)
    if (!result.superdocs && !result.classrooms) {
      ctx.log('没有超级文档 / 课堂节点，本步跳过')
      return {
        ok: true,
        step: 8,
        modifiedFiles,
        details: '没有超级文档 / 课堂节点，跳过（幂等）',
      }
    }

    // Write the body first: if the file write fails, the graph stays as-is and the next launch can retry.
    for (const file of result.files) {
      const ok = await ctx.storage.writeText(`${ctx.userDir}/${file.rel}`, file.content)
      if (!ok) {
        return { ok: false, step: 8, modifiedFiles, error: `写入文件失败：${file.rel}` }
      }
      modifiedFiles.push(file.rel)
    }

    // Also register in the target files/manifest.json: later new same-name files will see these names and yield automatically.
    const byGoal = new Map<string, MediaFilePlan[]>()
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
      if (!ok) return { ok: false, step: 8, modifiedFiles, error: `更新 ${rel} 失败` }
      modifiedFiles.push(rel)
    }

    const plan = diffPersistOps(before, result.state)
    for (const op of plan.writes) {
      const ok = await ctx.storage.writeJson(`${ctx.userDir}/${op.rel}`, op.json)
      if (!ok) return { ok: false, step: 8, modifiedFiles, error: `写入 ${op.rel} 失败` }
      modifiedFiles.push(op.rel)
    }
    for (const rel of plan.removes) {
      const ok = await ctx.storage.removePath(`${ctx.userDir}/${rel}`)
      if (!ok) return { ok: false, step: 8, modifiedFiles, error: `删除 ${rel} 失败` }
      modifiedFiles.push(rel)
    }

    ctx.log(`超级文档转文件 ${result.superdocs} 个，课堂转文件 ${result.classrooms} 个`)
    return {
      ok: true,
      step: 8,
      modifiedFiles,
      details: `超级文档转文件 ${result.superdocs} 个；课堂转文件 ${result.classrooms} 个`,
    }
  },
}
