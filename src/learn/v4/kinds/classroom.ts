/**
 * classroom (classroom node) — a continuously playing classroom on the 16:9 logical canvas
 * (scenes + action sequence).
 *
 * Two fixes:
 * 1. **Existence judged by the nodes table**: V3's `ClassroomGNode.exists()` was always
 *    true (missing courseware fell back to a default shell); from V4 onward a node's
 *    existence is decided solely by `state.nodes[id]` — no more "ghost classrooms";
 * 2. Everything goes through `auditCourse` before writing: errors reject the save, warnings
 *    are returned to the caller as diagnostics.
 */

import { auditCourse } from '../../classroom/audit'
import type { LessonCourse } from '../../classroom/types'
import type { ClassroomData, NodeKindSpec } from '../types'
import { CARD_W, CARD_H } from '../canvasMetrics'
import { isRecord } from './shared'

function toData(raw: unknown, prev: ClassroomData | null): ClassroomData {
  const src = isRecord(raw) ? raw : {}
  if (src.course === null) return { course: null }
  if (isRecord(src.course)) return { course: src.course as unknown as LessonCourse }
  return { course: prev?.course ?? null }
}

export const classroomKind: NodeKindSpec<'classroom'> = {
  kind: 'classroom',
  label: '课堂',

  createData(input) {
    const data = toData(input, null)
    if (!data.course) return { ok: true, data }
    const audit = auditCourse(data.course)
    if (audit.errors.length) {
      return { ok: false, error: `课件结构有误：${audit.errors.join('；')}` }
    }
    return { ok: true, data }
  },

  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'classroom 的 data 必须是对象' }
    const next = toData(patch.data, prev.data)
    if (!next.course) return { ok: true, data: next }
    const audit = auditCourse(next.course)
    if (audit.errors.length) return { ok: false, error: `课件结构有误：${audit.errors.join('；')}` }
    const diagnostics = audit.warnings.length ? audit.warnings : undefined
    return { ok: true, data: next, ...(diagnostics ? { diagnostics } : {}) }
  },

  agentDoc: {
    summary:
      '[兼容旧数据] 课堂已改为 files/classrooms/*.lesson.xml + file 节点的 viewer=classroom；新内容不要建 classroom 节点，node.create 会拒绝。',
    createFields: '仅旧数据读取；新内容用 api.classroom.xml(course) + files.write + node.create({ kind:"file", data:{ viewer:"classroom" } })',
    updateFields: '仅旧数据读取；新内容直接改 XML 文件并 classroom.check({ xml })',
  },

  toAgentView(node) {
    const course = node.data.course
    return {
      uuid: node.id,
      kind: node.kind,
      title: node.title,
      scenes: course?.scenes.length ?? 0,
      courseTitle: course?.title ?? null,
      courseId: course?.courseId ?? null,
    }
  },

  canvas: {
    width: CARD_W,
    measureHeight() {
      return CARD_H
    },
    present(node) {
      const scenes = node.data.course?.scenes.length ?? 0
      return {
        title: node.title || '课堂',
        subtitle: scenes ? `${scenes} 个画面 · 视频课堂` : '课件为空 · 待生成',
        blank: scenes === 0,
      }
    },
  },
}

