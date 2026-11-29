/**
 * 试卷 UI/工具视图：旧 `Exam` 形状与作答补写，全部落在 V4 `exam` 节点。
 */
import type { LearnStore } from '../types'
import type { Exam, ExamAttempt } from '../exam'
import { getNodesByKind, getParent } from './selectors'
import { gradeExamAttemptInStore, toExam, type GradePayload } from './examOps'
import { patchNodeDataInStore, createNodeInStore, deleteNodeInStore } from './storeOps'

export function examsOfNode(store: LearnStore, nodeId: string): Exam[] {
  return getNodesByKind(store, 'exam')
    .filter((r) => getParent(store, r.id)?.id === nodeId)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((r) => toExam(store, r))
}

export function latestExam(store: LearnStore, nodeId: string): Exam | undefined {
  const list = examsOfNode(store, nodeId)
  return list.length ? list[list.length - 1] : undefined
}

export function shellExamOf(store: LearnStore, nodeId: string): Exam | undefined {
  const list = examsOfNode(store, nodeId)
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].questions.length === 0 && list[i].attempts.length === 0) return list[i]
  }
  return undefined
}

export function findAttempt(store: LearnStore, examId: string, attemptId: string): ExamAttempt | undefined {
  const exam = getNodesByKind(store, 'exam').find((e) => e.id === examId)
  return exam?.data.attempts.find((a) => a.id === attemptId)
}

function patchAttempt(
  store: LearnStore,
  examId: string,
  attemptId: string,
  fn: (attempt: ExamAttempt) => ExamAttempt,
): LearnStore {
  const rec = getNodesByKind(store, 'exam').find((e) => e.id === examId)
  if (!rec) return store
  const attempts = rec.data.attempts.map((a) => (a.id === attemptId ? fn(a) : a))
  const r = patchNodeDataInStore(store, examId, 'exam', { ...rec.data, attempts })
  return r.ok ? r.store : store
}

export function applyExplanation(store: LearnStore, examId: string, attemptId: string, content: string): { store: LearnStore; ok: boolean; message: string } {
  const attempt = findAttempt(store, examId, attemptId)
  if (!attempt) return { store, ok: false, message: '找不到这一次考试' }
  const text = content.trim()
  if (!text) return { store, ok: false, message: '错题讲解是空的' }
  if (attempt.status === 'abandoned') return { store, ok: false, message: '这一次是放弃的，不做错题讲解（这是用户的选择）' }
  if (attempt.status === 'ongoing') return { store, ok: false, message: '这一次还在考，别急着讲解' }
  return {
    store: patchAttempt(store, examId, attemptId, (a) => ({ ...a, explanation: text })),
    ok: true,
    message: '已写入错题讲解（' + text.length + ' 字），显示在试卷副本页签里',
  }
}

export function applyGradeResult(store: LearnStore, examId: string, attemptId: string, payload: GradePayload): { store: LearnStore; ok: boolean; message: string } {
  return gradeExamAttemptInStore(store, examId, attemptId, payload)
}

export function attachCroppedAnswerImage(store: LearnStore, examId: string, attemptId: string, questionId: string, croppedImagePath: string): LearnStore {
  return patchAttempt(store, examId, attemptId, (attempt) => {
    const results = attempt.results?.some((r) => r.questionId === questionId)
      ? attempt.results.map((r) => (r.questionId === questionId ? { ...r, croppedAnswerImage: croppedImagePath } : r))
      : [
          ...(attempt.results ?? []),
          { questionId, correct: null, score: 0, maxScore: 0, croppedAnswerImage: croppedImagePath, by: 'agent' as const },
        ]
    const answers = attempt.answers.map((a) => (a.questionId === questionId ? { ...a, image: croppedImagePath } : a))
    if (!answers.some((a) => a.questionId === questionId)) answers.push({ questionId, value: [], image: croppedImagePath })
    return { ...attempt, results, answers }
  })
}

export function attachHandwrittenImages(store: LearnStore, examId: string, attemptId: string, imagePaths: string[]): LearnStore {
  return patchAttempt(store, examId, attemptId, (a) => ({
    ...a,
    handwrittenImages: Array.from(new Set([...(a.handwrittenImages ?? []), ...imagePaths])),
  }))
}

export function updateHandwrittenImage(store: LearnStore, examId: string, attemptId: string, index: number, newImagePath: string): LearnStore {
  return patchAttempt(store, examId, attemptId, (attempt) => {
    const list = (attempt.handwrittenImages ?? []).slice()
    const oldPath = list[index]
    if (index < 0 || index >= list.length) {
      if (list.length === 0 && index === 0) list.push(newImagePath)
    } else {
      list[index] = newImagePath
    }
    const answers = attempt.answers.map((a) => (a.rawImage === oldPath ? { ...a, rawImage: newImagePath } : a))
    return { ...attempt, handwrittenImages: list, answers }
  })
}

export function upsertExam(store: LearnStore, exam: Exam): LearnStore {
  const rec = getNodesByKind(store, 'exam').find((e) => e.id === exam.id)
  if (rec) {
    const r = patchNodeDataInStore(store, exam.id, 'exam', {
      examKind: exam.kind,
      level: exam.level,
      minutes: exam.minutes,
      questions: exam.questions,
      attempts: exam.attempts,
    })
    return r.ok ? r.store : store
  }
  const made = createNodeInStore(store, {
    kind: 'exam',
    id: exam.id,
    goalId: exam.goalId,
    title: exam.title,
    createdAt: exam.createdAt,
    ...(exam.nodeId ? { parentId: exam.nodeId } : {}),
    data: { examKind: exam.kind, level: exam.level, minutes: exam.minutes, questions: exam.questions, attempts: exam.attempts },
  })
  return made.ok ? made.store : store
}

export function removeExam(store: LearnStore, examId: string): LearnStore {
  const r = deleteNodeInStore(store, examId)
  return r.ok ? r.store : store
}


