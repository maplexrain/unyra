/*
 * This file owns the exam window's **answer draft**: the shape an answer has on the exam-window
 * side (option value / text / whole-image image / original rawImage), the isBlank check for
 * 'answered this question or not' (progress bar, answer sheet and next-question jump all share
 * the same definition), and the empty-draft constant for a question never answered yet.
 *
 * Both the facade (ExamWindow.tsx) and the question card (ExamQuestionCard.tsx) use it; it was
 * split out so the two sides do not depend on each other. Moved over unchanged from
 * ExamWindow.tsx (comments came with it).
 */
import type { ExamQuestion } from '../../learn/exam'

export interface Draft {
  value: string[]
  text: string
  image?: string
  rawImage?: string
}

export const emptyDraft: Draft = { value: [], text: '', image: undefined, rawImage: undefined }

export function isBlank(q: ExamQuestion, draft: Draft | undefined): boolean {
  if (!draft) return true
  if (draft.image) return false
  if (q.type === 'fill' || q.type === 'short') return !draft.text.trim()
  return draft.value.length === 0
}
