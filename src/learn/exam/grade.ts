/** This file owns: objective-question grading and paper totals — which questions the system can grade locally, what they are graded as, and the paper's full score (subjective questions are always left to the Agent). */

import type { Exam, ExamAnswer, ExamAttempt, ExamQuestion, ExamResultItem } from './types'
import { optionTokenToContent } from './optionContent'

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
 * Option token normalization (fault-tolerant): resolves legacy option ids ("A", "A. content"),
 * prefixed text and the option content itself to the canonical option **content**. Choice
 * answers are compared by content, so shuffling the options never changes the right answer.
 * True/false questions accept a boolean or common yes/no expressions ("true" / "yes" / …, etc.).
 */
export function normalizeOptionToken(token: string, q: ExamQuestion): string {
  return optionTokenToContent(token, q)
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
      return norm(g) === norm(e)
    }
    case 'multiple': {
      if (given.length !== expect.length) return false
      const gNorm = given.map((x) => norm(normalizeOptionToken(x, q))).sort().join('\u0001')
      const eNorm = expect.map((x) => norm(normalizeOptionToken(x, q))).sort().join('\u0001')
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
