/**
 * Exam UI / tool views: the legacy `Exam` shape and attempt backfill, all persisted to
 * the V4 `exam` node.
 */
import type { LearnStore } from '../types'
import type { Exam, ExamAttempt } from '../exam'
import { getParent } from './selectors'
import {
  examRecordOf,
  examRecordsOf,
  gradeExamAttemptInStore,
  toExam,
  type GradePayload,
} from './examOps'
import { patchNodeDataInStore, createNodeInStore, deleteNodeInStore, updateNodeInStore, appendExamAttemptInStore } from './storeOps'
import { examFileUrl, newExamFileName, writeExamFile } from './examFiles'
import { OPEN_EXAM_XML_EXT } from '../exam/xml'
import { normalizeExamQuestions } from '../exam/optionContent'
import { mergeExamQuestionsIntoBank } from '../questionBank'
import type { NodeRecord } from './types'

export function examsOfNode(store: LearnStore, nodeId: string): Exam[] {
  // When called with an exam file node itself (e.g. work bound to the exam card during
  // content-generation), `examsOfNode` must resolve that paper rather than only looking at
  // children of a document node — otherwise api.exam.read answers "no exams yet" for a live paper.
  const self = examRecordOf(store, nodeId)
  if (self) return [toExam(store, self)]
  return examRecordsOf(store)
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
  return examRecordOf(store, examId)?.data.attempts.find((a) => a.id === attemptId)
}

function patchAttempt(
  store: LearnStore,
  examId: string,
  attemptId: string,
  fn: (attempt: ExamAttempt) => ExamAttempt,
): LearnStore {
  const rec = examRecordOf(store, examId)
  if (!rec) return store
  const attempt = rec.data.attempts.find((a) => a.id === attemptId)
  if (!attempt) return store
  const r = appendExamAttemptInStore(store, examId, fn(attempt))
  return r.ok ? r.store : store
}

export function applyExplanation(store: LearnStore, examId: string, attemptId: string, content: string): { store: LearnStore; ok: boolean; message: string } {
  const attempt = findAttempt(store, examId, attemptId)
  if (!attempt) return { store, ok: false, message: 'This attempt was not found' }
  const text = content.trim()
  if (!text) return { store, ok: false, message: 'The mistake explanation is empty' }
  if (attempt.status === 'abandoned') return { store, ok: false, message: 'This attempt was abandoned; no mistake explanation is produced (the user chose this)' }
  if (attempt.status === 'ongoing') return { store, ok: false, message: 'This attempt is still in progress; hold off on the explanation' }
  return {
    store: patchAttempt(store, examId, attemptId, (a) => ({ ...a, explanation: text })),
    ok: true,
    message: 'Wrote mistake explanation (' + text.length + ' chars) into this attempt\'s record',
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
  const rec = examRecordOf(store, exam.id)
  const fallbackTags = exam.title.trim() ? [exam.title.trim()] : []
  const questions = normalizeExamQuestions(exam.questions, { fallbackTags })
  if (rec) {
    const file = store.nodes[exam.id]?.kind === 'file' ? (store.nodes[exam.id] as NodeRecord<'file'>) : null
    if (file) {
      const next = {
        ...file.data,
        viewer: 'exam' as const,
        exam: {
          examKind: exam.kind,
          level: exam.level,
          minutes: exam.minutes,
          questions,
          attempts: exam.attempts,
        },
        viewerMeta: {
          ...(file.data.viewerMeta ?? {}),
          questions: questions.length,
          attempts: exam.attempts.length,
          examKind: exam.kind,
          level: exam.level,
          minutes: exam.minutes,
        },
      }
      const r = updateNodeInStore(store, exam.id, { title: exam.title, data: next })
      if (!r.ok) return store
      const nextStore = mergeExamQuestionsIntoBank(r.store, exam.goalId, questions, { tags: fallbackTags }).store
      void writeExamFile(nextStore, r.node as NodeRecord<'file'>, {
        examKind: exam.kind,
        level: exam.level,
        minutes: exam.minutes,
        questions,
      })
      return nextStore
    }
    const r = patchNodeDataInStore(store, exam.id, 'exam', {
      examKind: exam.kind,
      level: exam.level,
      minutes: exam.minutes,
      questions,
      attempts: exam.attempts,
    })
    return r.ok ? mergeExamQuestionsIntoBank(r.store, exam.goalId, questions, { tags: fallbackTags }).store : store
  }

  /* No canvas shell: create an exam file node directly (the file first lands under a fixed name; content fills in asynchronously). */
  const fileName = newExamFileName(
    exam.title,
    exam.id.replace(/[^a-z0-9]/gi, '').slice(-8) || undefined,
    exam.kind === 'openbook' ? OPEN_EXAM_XML_EXT : undefined,
  )
  const made = createNodeInStore(store, {
    kind: 'file',
    id: exam.id,
    goalId: exam.goalId,
    title: exam.title,
    createdAt: exam.createdAt,
    ...(exam.nodeId ? { parentId: exam.nodeId } : {}),
    data: {
      fileKind: 'local',
      url: examFileUrl(fileName),
      pathBound: true,
      viewer: 'exam',
      exam: {
        examKind: exam.kind,
        level: exam.level,
        minutes: exam.minutes,
        questions,
        attempts: exam.attempts,
      },
      viewerMeta: {
        questions: questions.length,
        attempts: exam.attempts.length,
        examKind: exam.kind,
        level: exam.level,
        minutes: exam.minutes,
      },
    },
  })
  if (!made.ok) return store
  const nextStore = mergeExamQuestionsIntoBank(made.store, exam.goalId, questions, { tags: fallbackTags }).store
  void writeExamFile(nextStore, made.node as NodeRecord<'file'>, {
    examKind: exam.kind,
    level: exam.level,
    minutes: exam.minutes,
    questions,
  })
  return nextStore
}

export function removeExam(store: LearnStore, examId: string): LearnStore {
  const r = deleteNodeInStore(store, examId)
  return r.ok ? r.store : store
}


