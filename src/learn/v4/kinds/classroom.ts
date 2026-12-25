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
import { t } from '../../../i18n'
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
  label: 'Classroom',

  createData(input) {
    const data = toData(input, null)
    if (!data.course) return { ok: true, data }
    const audit = auditCourse(data.course)
    if (audit.errors.length) {
      return { ok: false, error: `Invalid course structure: ${audit.errors.join('; ')}` }
    }
    return { ok: true, data }
  },

  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'classroom data must be an object' }
    const next = toData(patch.data, prev.data)
    if (!next.course) return { ok: true, data: next }
    const audit = auditCourse(next.course)
    if (audit.errors.length) return { ok: false, error: `Invalid course structure: ${audit.errors.join('; ')}` }
    const diagnostics = audit.warnings.length ? audit.warnings : undefined
    return { ok: true, data: next, ...(diagnostics ? { diagnostics } : {}) }
  },

  agentDoc: {
    summary:
      '[Legacy data] Classrooms are now files/classrooms/*.lesson.xml + a file node with viewer=classroom; do not create classroom nodes for new content — node.create will reject it.',
    createFields: 'Legacy read only; for new content use api.classroom.xml(course) + files.write + node.create({ kind:"file", data:{ viewer:"classroom" } })',
    updateFields: 'Legacy read only; for new content edit the XML file directly and run classroom.check({ xml })',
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
        title: node.title || t('Classroom'),
        subtitle: scenes
          ? t('{0} scenes · Video classroom', scenes)
          : t('No scenes yet · Ready to generate'),
        blank: scenes === 0,
      }
    },
  },
}

