/** This file owns: objective-question grading and paper totals — which questions the system can grade locally, what they are graded as, and the paper's full score (subjective questions are always left to the Agent). */

import type { Exam, ExamAnswer, ExamAttempt, ExamQuestion, ExamResultItem } from './types'

/** Whether a question was answered (blank and 'answered but wrong' are two different things) */
export function hasAnswerValue(answer: ExamAnswer | undefined): boolean {
  if (!answer) return false
  return (
    (answer.text ?? '').trim() !== '' ||
    answer.value.length > 0 ||
    Boolean(answer.image && answer.image.trim())
  )
}

export function unansweredCount(exam: Exam, attempt: ExamAttempt): number {
  return exam.questions.filter((q) => !hasAnswerValue(attempt.answers.find((x) => x.questionId === q.id))).length
}

/** Whether all objective questions are answered correctly except short-answer/blank-with-no-answer — used as the objective-score reference for the Agent */
export function objectiveSummary(results: ExamResultItem[] | undefined): { correct: number; total: number } {
  const items = (results ?? []).filter((r) => r.by === 'system')
  return { correct: items.filter((r) => r.correct === true).length, total: items.length }
}

/** Whether this question can be strictly graded by the system */
export function isAutoGradable(q: ExamQuestion): boolean {
  if (q.type === 'single' || q.type === 'multiple' || q.type === 'truefalse') return true
  if (q.type === 'fill') return Array.isArray(q.answer) && q.answer.length > 0
  return false
}

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

/** Fill-in comparison shared by interactive matching and submission grading: case / whitespace insensitive, content exact. */
export function normalizeFillAnswer(s: string): string {
  return norm(s)
}

/**
 * Option identifier/content normalization (fault-tolerant):
 * supports standard option ids (e.g. "A"), prefixes with option text (e.g. "A. preposition", "A、preposition", "A: preposition"), and the full option text (e.g. "preposition");
 * true/false questions accept a boolean or common yes/no expressions ("true" / "yes" / "correct", etc.).
 */
export function normalizeOptionToken(token: string, q: ExamQuestion): string {
  const trimmed = token.trim()
  if (!trimmed) return ''
  if (q.type === 'truefalse') {
    const lower = trimmed.toLowerCase()
    if (['true', 't', 'yes', 'y', '1', '正确', '对', '是', '√'].includes(lower)) return 'true'
    if (['false', 'f', 'no', 'n', '0', '错误', '错', '否', '×', 'x'].includes(lower)) return 'false'
    return trimmed
  }
  const options = q.options ?? []
  // 1. Exact match on option id (e.g. "A")
  const byId = options.find((o) => o.id.toLowerCase() === trimmed.toLowerCase())
  if (byId) return byId.id
  // 2. Match a punctuation/space prefix (e.g. "A. preposition", "A、preposition", "A: preposition", "A preposition")
  const m = trimmed.match(/^\s*([A-Za-z0-9]+)\s*[.、)）:：\s]/)
  if (m) {
    const byPrefix = options.find((o) => o.id.toLowerCase() === m[1].toLowerCase())
    if (byPrefix) return byPrefix.id
  }
  // 3. Match full option text (e.g. "preposition")
  const byText = options.find((o) => norm(o.text) === norm(trimmed))
  if (byText) return byText.id
  return trimmed
}

/** Objective grading of one question; returns null when it cannot be auto-graded */
export function gradeObjective(q: ExamQuestion, a: ExamAnswer | undefined): boolean | null {
  if (!isAutoGradable(q)) return null
  const given = a?.value ?? []
  const expect = q.answer ?? []
  switch (q.type) {
    case 'single':
    case 'truefalse': {
      if (given.length !== 1 || expect.length !== 1) return false
      const g = normalizeOptionToken(given[0], q)
      const e = normalizeOptionToken(expect[0], q)
      return g.toLowerCase() === e.toLowerCase()
    }
    case 'multiple': {
      if (given.length !== expect.length) return false
      const gNorm = given.map((x) => normalizeOptionToken(x, q).toLowerCase()).sort().join('\u0001')
      const eNorm = expect.map((x) => normalizeOptionToken(x, q).toLowerCase()).sort().join('\u0001')
      return gNorm === eNorm
    }
    case 'fill': {
      const text = a?.text ?? given[0] ?? ''
      return expect.some((item) => norm(text) === norm(item))
    }
    default:
      return null
  }
}

/** Grade the objective questions of one exam; subjective questions are left to the Agent (correct: null, score: 0) */
export function gradeObjectiveAll(exam: Exam, answers: ExamAnswer[]): ExamResultItem[] {
  return exam.questions.map((q) => {
    const a = answers.find((x) => x.questionId === q.id)
    const correct = gradeObjective(q, a)
    return {
      questionId: q.id,
      correct,
      score: correct === true ? q.points : 0,
      maxScore: q.points,
      by: 'system' as const,
    }
  })
}

/** Paper full score (questions live on the paper, shared across past sittings) */
export function examTotalPoints(exam: Exam): number {
  return exam.questions.reduce((s, q) => s + q.points, 0)
}
