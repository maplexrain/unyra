/**
 * exam（试卷节点）——一次出题一份卷子，作答复发为 attempts。
 *
 * 两条硬规则原样保留：
 * 1. **更新卷面绝不覆写作答**：`data.attempts` 只从 prev 取，patch 里带来的 attempts 一律丢弃；
 * 2. 时限走 `resolveExamMinutes`（小测恒 0 分钟，其余有下限），题目走 `parseQuestions` 容错解析。
 */

import { attemptScore } from '../../exam'
import { parseQuestions } from '../../exam/parse'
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
  label: '试卷',
  maxParents: 1,
  allowedChildren: ['note', 'file', 'web'],

  createData(input) {
    const src = isRecord(input) ? input : {}
    const kind = normalizeKind(src.examKind ?? src.kind)
    const level = normalizeLevel(src.level)
    // 空白壳：没提交 questions 就不要求题量/时限，允许先上画布再生成
    if (src.questions === undefined) {
      return { ok: true, data: { examKind: kind, level, minutes: 0, questions: [], attempts: [] } }
    }
    const parsed = parse(src.questions)
    if (!parsed.ok) return { ok: false, error: parsed.message }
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
    if (!isRecord(patch.data)) return { ok: false, error: 'exam 的 data 必须是对象' }
    const src = patch.data
    const parsed = src.questions === undefined ? null : parse(src.questions)
    if (parsed && !parsed.ok) return { ok: false, error: parsed.message }
    const questions = parsed?.ok ? parsed.questions : prev.data.questions
    const kind = src.examKind !== undefined || src.kind !== undefined
      ? normalizeKind(src.examKind ?? src.kind)
      : prev.data.examKind
    const resolved = resolveExamMinutes(src.minutes ?? prev.data.minutes, kind, questions.length)
    if (!resolved.ok) return { ok: false, error: resolved.message }
    const diagnostics: string[] = []
    const ignored = Array.isArray(src.attempts) ? list(src.attempts).length : 0
    if (ignored) diagnostics.push(`忽略入参里的 ${ignored} 条 attempts：作答只由 api.exam.submit 产生`)
    return {
      ok: true,
      data: {
        examKind: kind,
        level: src.level !== undefined ? normalizeLevel(src.level) : prev.data.level,
        minutes: resolved.minutes,
        questions,
        // 作答只认已有的（见文件头第 1 条）
        attempts: prev.data.attempts,
      },
      ...(diagnostics.length ? { diagnostics } : {}),
    }
  },

  agentDoc: {
    summary: '试卷节点——出题（questions）与作答（attempts）分离；更新卷面不覆写历史作答。',
    createFields: 'title、data.questions[]、data.examKind（quiz|test|exam）、data.level（easy|medium|hard|extreme）、data.minutes',
    updateFields: 'title、data.questions、data.examKind、data.level、data.minutes（attempts 只读）',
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
      const base = count ? `${count} 题` : '还没有题'
      return {
        title: node.title,
        subtitle: detached ? (count ? `${base} · 游离` : '游离 · 还没有题') : base,
        ...(count ? {} : { blank: true }),
        ...(node.data.attempts.length ? { attempts: attemptRows(node.data.attempts) } : {}),
      }
    },
  },
}

const ATTEMPT_LABEL: Record<string, string> = {
  ongoing: '进行中',
  submitted: '待判分',
  graded: '已判分',
  abandoned: '已放弃',
}

/** 考试记录行：一行一次作答，判了分的带分数（与卡面同款文案） */
function attemptRows(attempts: ExamData['attempts']): AttemptRow[] {
  return attempts.map((a, i) => {
    const score = a.status === 'graded' ? attemptScore(a) : null
    return {
      n: i + 1,
      label: `${ATTEMPT_LABEL[a.status] ?? a.status}${score !== null ? ' · ' + score + ' 分' : ''}`,
      attemptId: a.id,
    }
  })
}

/** 供迁移与测试复用：把一份 V3 试卷（含 attempts）整体折成 V4 data */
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

