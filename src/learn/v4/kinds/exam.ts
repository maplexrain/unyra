/**
 * exam (paper node) — one paper per question round; answers are stored as attempts.
 *
 * Two hard rules kept verbatim:
 * 1. **Updating the paper surface never overwrites answers**: `data.attempts` is taken only
 *    from prev; attempts carried in the patch are always discarded;
 * 2. The time limit goes through `resolveExamMinutes` (quizzes always 0 minutes, others have a
 *    floor), questions go through fault-tolerant parsing by `parseQuestions`.
 */

import { attemptScore } from '../../exam'
import { t } from '../../../i18n'
import { parseQuestions, validateOpenBookQuestions } from '../../exam/parse'
import { normalizeKind, normalizeLevel, resolveExamMinutes } from '../../exam/view'
import type { ExamQuestion } from '../../exam/types'
import type { AttemptRow, ExamData, NodeKindSpec } from '../types'
import { CARD_W, examCardHeight } from '../canvasMetrics'
import { isRecord, list } from './shared'

function parse(input: unknown): { ok: true; questions: ExamQuestion[] } | { ok: false; message: string } {
  return parseQuestions(input) as { ok: true; questions: ExamQuestion[] } | { ok: false; message: string }
}

export const examKindSpec: NodeKindSpec<'exam'> = {
  kind: 'exam',
  label: 'Exam',

  createData(input) {
    const src = isRecord(input) ? input : {}
    const kind = normalizeKind(src.examKind ?? src.kind)
    const level = normalizeLevel(src.level)
    // Blank shell: with no questions submitted, no question count / time limit is required; it can land on the canvas first and be generated later
    if (src.questions === undefined) {
      return { ok: true, data: { examKind: kind, level, minutes: 0, questions: [], attempts: [] } }
    }
    const parsed = parse(src.questions)
    if (!parsed.ok) return { ok: false, error: parsed.message }
    if (kind === 'openbook') {
      const problems = validateOpenBookQuestions(parsed.questions)
      if (problems.length) return { ok: false, error: problems.join('; ') }
    }
    const resolved = resolveExamMinutes(src.minutes ?? 0, kind, parsed.questions.length)
    if (!resolved.ok) return { ok: false, error: resolved.message }
    return {
      ok: true,
      data: {
        examKind: kind,
        level,
        minutes: resolved.minutes,
        questions: parsed.questions,
        attempts: [],
      },
    }
  },

  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'exam data must be an object' }
    const src = patch.data
    const parsed = src.questions === undefined ? null : parse(src.questions)
    if (parsed && !parsed.ok) return { ok: false, error: parsed.message }
    const questions = parsed?.ok ? parsed.questions : prev.data.questions
    const kind = src.examKind !== undefined || src.kind !== undefined
      ? normalizeKind(src.examKind ?? src.kind)
      : prev.data.examKind
    if (kind === 'openbook') {
      const problems = validateOpenBookQuestions(questions)
      if (problems.length) return { ok: false, error: problems.join('; ') }
    }
    const resolved = resolveExamMinutes(src.minutes ?? prev.data.minutes, kind, questions.length)
    if (!resolved.ok) return { ok: false, error: resolved.message }
    const diagnostics: string[] = []
    const ignored = Array.isArray(src.attempts) ? list(src.attempts).length : 0
    if (ignored) diagnostics.push(`Ignored ${ignored} attempts input(s): attempts are only created by api.exam.submit`)
    return {
      ok: true,
      data: {
        examKind: kind,
        level: src.level !== undefined ? normalizeLevel(src.level) : prev.data.level,
        minutes: resolved.minutes,
        questions,
        // Answers recognize only the existing ones (see rule 1 at the file header)
        attempts: prev.data.attempts,
      },
      ...(diagnostics.length ? { diagnostics } : {}),
    }
  },

  agentDoc: {
    summary: 'Exam node — questions and attempts are separate; updating the paper does not overwrite past attempts.',
    createFields: 'title, data.questions[], data.examKind (quiz|test|exam|openbook), data.level (easy|medium|hard|extreme), data.minutes (0 for quiz / openbook by default)',
    updateFields: 'title, data.questions, data.examKind, data.level, data.minutes (attempts read-only)',
  },

  toAgentView(node) {
    return {
      uuid: node.id,
      kind: node.kind,
      title: node.title,
      examKind: node.data.examKind,
      level: node.data.level,
      minutes: node.data.minutes,
      questions: node.data.questions,
      attempts: node.data.attempts.length,
    }
  },

  canvas: {
    width: CARD_W,
    measureHeight(node) {
      return examCardHeight(node.data.attempts.length)
    },
    present(node, ctx) {
      const count = node.data.questions.length
      const detached = ctx.isDetached?.(node.id) ?? false
      const base = count ? t('{0} questions', count) : t('No questions yet')
      return {
        title: node.title,
        subtitle: detached
          ? count
            ? t('{0} · Detached', base)
            : t('Detached · No questions yet')
          : base,
        ...(count ? {} : { blank: true }),
        ...(node.data.attempts.length ? { attempts: attemptRows(node.data.attempts) } : {}),
      }
    },
  },
}

const ATTEMPT_LABEL: Record<string, string> = {
  ongoing: 'Tool in progress',
  submitted: 'Awaiting grade',
  graded: 'Graded',
  abandoned: 'Abandoned',
}

/** Exam record row: one row per attempt; graded ones carry the score (same copy as the card face); reused by paper file nodes too */
export function attemptRows(attempts: ExamData['attempts']): AttemptRow[] {
  return attempts.map((a, i) => {
    const score = a.status === 'graded' ? attemptScore(a) : null
    return {
      n: i + 1,
      label: `${t(ATTEMPT_LABEL[a.status] ?? a.status)}${score !== null ? ' · ' + t('{0} pts', score) : ''}`,
      attemptId: a.id,
    }
  })
}

/** Reused by migration and tests: fold a whole V3 paper (including attempts) into V4 data */
export function examDataFrom(raw: unknown): ExamData | null {
  if (!isRecord(raw)) return null
  const parsed = parse(raw.questions)
  if (!parsed.ok) return null
  const kind = normalizeKind(raw.examKind ?? raw.kind)
  const resolved = resolveExamMinutes(raw.minutes ?? 0, kind, parsed.questions.length)
  if (!resolved.ok) return null
  return {
    examKind: kind,
    level: normalizeLevel(raw.level),
    minutes: resolved.minutes,
    questions: parsed.questions,
    attempts: list(raw.attempts),
  }
}

