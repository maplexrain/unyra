/**
 * classroom（课堂节点）——16:9 逻辑画布上的连续播放课堂（scenes + 动作序列）。
 *
 * 两处修正：
 * 1. **存在性按 nodes 表判**：V3 的 `ClassroomGNode.exists()` 恒 true（读不到课件就给默认壳），
 *    V4 起节点存在与否只由 `state.nodes[id]` 决定，不再有「幽灵课堂」；
 * 2. 写入前一律走 `auditCourse`：errors 拒存，warnings 作为 diagnostics 回给调用方。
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
  maxParents: Infinity,
  allowedChildren: ['note', 'exam', 'superdoc', 'file', 'web'],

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
    summary: '课堂节点——16:9 连续播放课堂（course.scenes[] + 动作序列）；写入前一律过 auditCourse。',
    createFields: 'title、data.course（{ courseId, title, scenes[] }，可先给 null 占位）',
    updateFields: 'title、data.course（整份替换，errors 拒存、warnings 回诊断）',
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

