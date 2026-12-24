/**
 * Mounts the open-book highlight layer only while an open-book attempt is live. Keeping the
 * answer derivation here means the host workspace does not grow its orchestration file with a
 * one-feature memo; `LearnWorkspace` only renders this single element.
 */
import { useMemo } from 'react'
import type { LearnStore } from '../../learn/types'
import type { ExamLive } from '../../learn/useExamBridge'
import { examRecordOf, toExam } from '../../learn/v4/examOps'
import { OpenBookHighlightLayer, type OpenBookHighlightAnswer } from './OpenBookHighlightLayer'

export function OpenBookExamOverlay({ store, live }: { store: LearnStore; live: ExamLive | null }) {
  const answers = useMemo<OpenBookHighlightAnswer[]>(() => {
    if (!live || live.kind !== 'openbook') return []
    const rec = examRecordOf(store, live.examId)
    if (!rec) return []
    return toExam(store, rec).questions.flatMap((q) =>
      (q.answer ?? [])
        .map((text) => text.trim())
        .filter((text) => text.length > 0)
        .map((text) => ({ questionId: q.id, text })),
    )
  }, [store, live])

  if (!live || live.kind !== 'openbook') return null
  return <OpenBookHighlightLayer enabled answers={answers} />
}