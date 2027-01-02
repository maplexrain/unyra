/**
 * V4 operations layer for exams / attempts.
 *
 * An exam is an `exam` node; attempt records live only in `data.attempts`; the host document is
 * derived via the parent edge. This layer only projects `NodeRecord<'exam'>` into the legacy `Exam`
 * shape for UI/agent reuse; it no longer reads or writes `store.exams`.
 */
import type { LearnStore } from '../types'
import type { Exam, ExamAnswer, ExamAttempt } from '../exam'
import { gradeObjectiveAll, isAutoGradable } from '../exam'
import { normalizeExamQuestions } from '../exam/optionContent'
import { newAttempt, settleAttempt } from '../examRecords'
import { appendExamAttemptInStore, patchNodeDataInStore } from './storeOps'
import { attemptDocsOf } from './attemptNodes'
import { attemptFromAttemptDoc } from '../exam/attemptDoc'
import { getParent } from './selectors'
import type { NodeRecord } from './types'
import type { ExamData } from './model'

const EMPTY_EXAM: ExamData = {
  examKind: 'quiz',
  level: 'medium',
  minutes: 0,
  questions: [],
  attempts: [],
}

/** Exam file node: `kind:'file' + data.viewer:'exam'`. Legacy `kind:'exam'` stays compatible. */
export function isExamFileNode(node: NodeRecord | undefined): node is NodeRecord<'file'> {
  if (!node || node.kind !== 'file') return false
  const data = (node as NodeRecord<'file'>).data
  return data.viewer === 'exam' || /\.exam\.xml$/i.test(data.url ?? '')
}

/**
 * Project an 'exam file' into a `NodeRecord<'exam'>` for legacy UI / engine reuse.
 *
 * The projection keeps the same id / goalId / parent edge / createdAt, so `findUpstreamDoc`,
 * tabs and attempt rows still work off the same node id; only data becomes `ExamData`.
 */
export function examRecordOf(store: LearnStore, id: string): NodeRecord<'exam'> | undefined {
  const node = store.nodes[id]
  if (!node) return undefined
  /** Attempt records are standalone HTML nodes under the exam node; legacy data still keeps data.attempts, and the node version wins on merge */
  const withAttempts = (data: ExamData): ExamData => {
    const fromNodes = attemptDocsOf(store, id).map(attemptFromAttemptDoc)
    if (!fromNodes.length) return data
    const seen = new Set(fromNodes.map((a) => a.id))
    const legacy = data.attempts.filter((a) => !seen.has(a.id))
    return { ...data, attempts: [...legacy, ...fromNodes].sort((a, b) => a.startedAt - b.startedAt) }
  }
  if (node.kind === 'exam') return { ...(node as NodeRecord<'exam'>), data: withAttempts((node as NodeRecord<'exam'>).data) }
  if (!isExamFileNode(node)) return undefined
  return {
    ...(node as unknown as NodeRecord<'exam'>),
    kind: 'exam',
    data: withAttempts(node.data.exam ?? EMPTY_EXAM),
  } as NodeRecord<'exam'>
}

/** All exam records (legacy exam nodes + new exam file nodes), stably sorted by creation time. */
export function examRecordsOf(store: LearnStore): NodeRecord<'exam'>[] {
  const out: NodeRecord<'exam'>[] = []
  for (const node of Object.values(store.nodes)) {
    if (node.kind === 'exam') {
      // Legacy exam nodes also go through examRecordOf: attempts are standalone nodes hung below, not data.attempts
      const rec = examRecordOf(store, node.id)
      if (rec) out.push(rec)
    } else if (isExamFileNode(node)) out.push(examRecordOf(store, node.id) as NodeRecord<'exam'>)
  }
  return out.sort((a, b) => a.createdAt - b.createdAt)
}

export function toExam(store: LearnStore, rec: NodeRecord<'exam'>): Exam {
  const title = rec.title ?? ''
  const fallbackTags = title.trim() ? [title.trim()] : []
  return {
    id: rec.id,
    nodeId: getParent(store, rec.id)?.id ?? '',
    goalId: rec.goalId,
    title: rec.title,
    kind: rec.data.examKind,
    level: rec.data.level,
    minutes: rec.data.minutes,
    questions: normalizeExamQuestions(rec.data.questions, { fallbackTags }),
    createdAt: rec.createdAt,
    attempts: rec.data.attempts,
  }
}

export function examByIdInStore(store: LearnStore, examId: string): Exam | undefined {
  const rec = examRecordsOf(store).find((e) => e.id === examId)
  return rec ? toExam(store, rec) : undefined
}

export function examsOfNodeInStore(store: LearnStore, nodeId: string): Exam[] {
  return examRecordsOf(store)
    .filter((rec) => getParent(store, rec.id)?.id === nodeId)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((rec) => toExam(store, rec))
}

export function latestExamOfNodeInStore(store: LearnStore, nodeId: string): Exam | undefined {
  const list = examsOfNodeInStore(store, nodeId)
  return list.length ? list[list.length - 1] : undefined
}

export function ongoingAttemptInStore(
  store: LearnStore,
): { exam: Exam; attempt: ExamAttempt } | undefined {
  for (const rec of examRecordsOf(store)) {
    const attempt = rec.data.attempts.find((a) => a.status === 'ongoing')
    if (attempt) return { exam: toExam(store, rec), attempt }
  }
  return undefined
}

export function findExamAttemptInStore(
  store: LearnStore,
  examId: string,
  attemptId: string,
): ExamAttempt | undefined {
  const rec = examRecordsOf(store).find((e) => e.id === examId)
  return rec?.data.attempts.find((a) => a.id === attemptId)
}

export function startExamAttemptInStore(
  store: LearnStore,
  examId: string,
  attemptId: string,
  at: number,
  forceSubmit: boolean,
): LearnStore {
  const rec = examRecordsOf(store).find((e) => e.id === examId)
  if (!rec || rec.data.attempts.some((a) => a.status === 'ongoing')) return store
  const r = appendExamAttemptInStore(store, examId, newAttempt(attemptId, at, forceSubmit))
  return r.ok ? r.store : store
}

export function submitExamAttemptInStore(
  store: LearnStore,
  examId: string,
  attemptId: string,
  at: number,
): LearnStore {
  const rec = examRecordsOf(store).find((e) => e.id === examId)
  const attempt = rec?.data.attempts.find((a) => a.id === attemptId)
  if (!rec || !attempt || attempt.status !== 'ongoing') return store
  const exam = toExam(store, rec)
  const settled = settleAttempt(attempt, exam, { status: 'submitted', at })
  const hasImages = (settled.handwrittenImages?.length ?? 0) > 0 || settled.answers.some((a) => a.image)
  const r = appendExamAttemptInStore(store, examId, {
    ...settled,
    results: hasImages ? undefined : gradeObjectiveAll(exam, settled.answers),
  })
  return r.ok ? r.store : store
}

export function abandonExamAttemptInStore(
  store: LearnStore,
  examId: string,
  attemptId: string,
  at: number,
): LearnStore {
  const rec = examRecordsOf(store).find((e) => e.id === examId)
  const attempt = rec?.data.attempts.find((a) => a.id === attemptId)
  if (!rec || !attempt || attempt.status !== 'ongoing') return store
  const settled = settleAttempt(attempt, toExam(store, rec), { status: 'abandoned', at })
  const r = appendExamAttemptInStore(store, examId, { ...settled, results: undefined, passed: false })
  return r.ok ? r.store : store
}

export interface GradePayload {
  results?: Array<{
    questionId?: string
    correct?: boolean
    score?: number
    comment?: string
    croppedAnswerImage?: string
    userAnswer?: string | string[]
  }>
  summary?: string
  passed?: boolean
}

export function gradeExamAttemptInStore(
  store: LearnStore,
  examId: string,
  attemptId: string,
  payload: GradePayload,
): { store: LearnStore; ok: boolean; message: string } {
  const rec = examRecordsOf(store).find((e) => e.id === examId)
  const attempt = rec?.data.attempts.find((a) => a.id === attemptId)
  if (!rec || !attempt) return { store, ok: false, message: 'This attempt was not found' }
  if (attempt.status === 'abandoned') return { store, ok: false, message: 'This attempt was abandoned; it is scored 0 and not graded (the user chose this)' }
  if (attempt.status === 'ongoing') return { store, ok: false, message: 'This attempt is still in progress; wait until it is submitted before grading' }
  if (typeof payload.passed !== 'boolean' || typeof payload.summary !== 'string') {
    return { store, ok: false, message: 'Missing passed or summary' }
  }
  const exam = toExam(store, rec)
  const hasImages = (attempt.handwrittenImages?.length ?? 0) > 0 || attempt.answers.some((a) => a.image)
  const answers = attempt.answers.slice()
  if (hasImages) {
    for (const item of payload.results ?? []) {
      if (!item.questionId || item.userAnswer === undefined) continue
      const idx = answers.findIndex((a) => a.questionId === item.questionId)
      const val = Array.isArray(item.userAnswer) ? item.userAnswer.map(String) : typeof item.userAnswer === 'string' ? [item.userAnswer] : []
      const textVal = typeof item.userAnswer === 'string' ? item.userAnswer : undefined
      const existing = answers[idx]
      const answer: ExamAnswer = {
        questionId: item.questionId,
        value: val,
        ...(textVal ? { text: textVal } : {}),
        ...(existing?.image ? { image: existing.image } : {}),
        ...(existing?.rawImage ? { rawImage: existing.rawImage } : {}),
      }
      if (idx >= 0) answers[idx] = answer
      else answers.push(answer)
    }
  }
  const results = hasImages
    ? exam.questions.map((q) => {
        const item = (payload.results ?? []).find((x) => x.questionId === q.id)
        const ans = answers.find((a) => a.questionId === q.id)
        const old = attempt.results?.find((r) => r.questionId === q.id)
        const comment = typeof item?.comment === 'string' ? unescapeNewlines(item.comment) : undefined
        const cropped = typeof item?.croppedAnswerImage === 'string' ? item.croppedAnswerImage : old?.croppedAnswerImage || ans?.image
        if (!item) return { questionId: q.id, correct: null, score: 0, maxScore: q.points, by: 'agent' as const, ...(cropped ? { croppedAnswerImage: cropped } : {}) }
        const score = typeof item.score === 'number' ? Math.max(0, Math.min(q.points, item.score)) : item.correct ? q.points : 0
        return {
          questionId: q.id,
          correct: typeof item.correct === 'boolean' ? item.correct : score === q.points,
          score,
          maxScore: q.points,
          comment,
          by: 'agent' as const,
          ...(cropped ? { croppedAnswerImage: cropped } : {}),
        }
      })
    : gradeObjectiveAll(exam, answers)
  if (!hasImages) {
    for (const item of payload.results ?? []) {
      if (!item.questionId) continue
      const idx = results.findIndex((x) => x.questionId === item.questionId)
      if (idx < 0) continue
      const q = exam.questions[idx]
      const ans = answers.find((a) => a.questionId === q.id)
      const old = attempt.results?.find((r) => r.questionId === q.id)
      const comment = typeof item.comment === 'string' ? unescapeNewlines(item.comment) : undefined
      const cropped = typeof item.croppedAnswerImage === 'string' ? item.croppedAnswerImage : old?.croppedAnswerImage || ans?.image
      if (isAutoGradable(q)) {
        if (comment || cropped) results[idx] = { ...results[idx], ...(comment ? { comment } : {}), ...(cropped ? { croppedAnswerImage: cropped } : {}) }
        continue
      }
      const score = typeof item.score === 'number' ? Math.max(0, Math.min(q.points, item.score)) : item.correct ? q.points : 0
      results[idx] = { questionId: item.questionId, correct: item.correct === true, score, maxScore: q.points, comment, by: 'agent', ...(cropped ? { croppedAnswerImage: cropped } : {}) }
    }
  }
  const graded: ExamAttempt = { ...attempt, status: 'graded', answers, results, summary: unescapeNewlines(payload.summary), passed: payload.passed }
  const r = appendExamAttemptInStore(store, examId, graded)
  if (!r.ok) return { store, ok: false, message: r.error }
  let next = r.store
  if (payload.passed) {
    const host = getParent(next, examId)
    if (host?.kind === 'doc') {
      const u = patchNodeDataInStore(next, host.id, 'doc', { ...(host as NodeRecord<'doc'>).data, status: 'mastered' })
      if (u.ok) next = u.store
    }
  }
  return { store: next, ok: true, message: payload.passed ? 'Recorded: fully mastered' : 'Recorded: not yet fully mastered' }
}

const unescapeNewlines = (s: string): string => (s.includes('\n') ? s : s.replace(/\\r\\n|\\n/g, '\n').replace(/\\"/g, '"'))

