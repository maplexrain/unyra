/**
 * 试卷 / 作答的 V4 操作层。
 *
 * 试卷是 `exam` 节点，作答记录只存在 `data.attempts`；宿主文档通过父边派生。
 * 这里只把 `NodeRecord<'exam'>` 翻成旧 `Exam` 形状给 UI/agent 复用，不再读写 `store.exams`。
 */
import type { LearnStore } from '../types'
import type { Exam, ExamAnswer, ExamAttempt } from '../exam'
import { gradeObjectiveAll, isAutoGradable } from '../exam'
import { newAttempt, settleAttempt } from '../examRecords'
import { appendExamAttemptInStore, patchNodeDataInStore } from './storeOps'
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

/** 试卷文件节点：`kind:'file' + data.viewer:'exam'`。旧 `kind:'exam'` 仍兼容。 */
export function isExamFileNode(node: NodeRecord | undefined): node is NodeRecord<'file'> {
  if (!node || node.kind !== 'file') return false
  const data = (node as NodeRecord<'file'>).data
  return data.viewer === 'exam' || /\.exam\.xml$/i.test(data.url ?? '')
}

/**
 * 把「试卷文件」投影成 `NodeRecord<'exam'>` 给旧 UI / 引擎复用。
 *
 * 投影保留同一个 id / goalId / 父边 / createdAt，因此 `findUpstreamDoc`、页签、
 * 作答记录行仍然按同一个节点 id 工作；只是 data 换成 `ExamData`。
 */
export function examRecordOf(store: LearnStore, id: string): NodeRecord<'exam'> | undefined {
  const node = store.nodes[id]
  if (!node) return undefined
  if (node.kind === 'exam') return node as NodeRecord<'exam'>
  if (!isExamFileNode(node)) return undefined
  return {
    ...(node as unknown as NodeRecord<'exam'>),
    kind: 'exam',
    data: node.data.exam ?? EMPTY_EXAM,
  } as NodeRecord<'exam'>
}

/** 全部试卷记录（旧 exam 节点 + 新试卷文件节点），按创建时间稳定排序。 */
export function examRecordsOf(store: LearnStore): NodeRecord<'exam'>[] {
  const out: NodeRecord<'exam'>[] = []
  for (const node of Object.values(store.nodes)) {
    if (node.kind === 'exam') out.push(node as NodeRecord<'exam'>)
    else if (isExamFileNode(node)) out.push(examRecordOf(store, node.id) as NodeRecord<'exam'>)
  }
  return out.sort((a, b) => a.createdAt - b.createdAt)
}

export function toExam(store: LearnStore, rec: NodeRecord<'exam'>): Exam {
  return {
    id: rec.id,
    nodeId: getParent(store, rec.id)?.id ?? '',
    goalId: rec.goalId,
    title: rec.title,
    kind: rec.data.examKind,
    level: rec.data.level,
    minutes: rec.data.minutes,
    questions: rec.data.questions,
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
  if (!rec || !attempt) return { store, ok: false, message: '找不到这一次考试' }
  if (attempt.status === 'abandoned') return { store, ok: false, message: '这一次是放弃的，判 0 分、不判分（这是用户的选择）' }
  if (attempt.status === 'ongoing') return { store, ok: false, message: '这一次还在考，等交卷之后再判分' }
  if (typeof payload.passed !== 'boolean' || typeof payload.summary !== 'string') {
    return { store, ok: false, message: '缺少 passed 或 summary' }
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
  return { store: next, ok: true, message: payload.passed ? '已记录：完全掌握' : '已记录：尚未完全掌握' }
}

const unescapeNewlines = (s: string): string => (s.includes('\n') ? s : s.replace(/\\r\\n|\\n/g, '\n').replace(/\\"/g, '"'))

