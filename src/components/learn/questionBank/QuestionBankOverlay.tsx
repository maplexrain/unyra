import { useMemo } from 'react'
import type { LearnStore } from '../../../learn/types'
import { questionBankOf } from '../../../learn/questionBank'
import FloatingWindowOverlay from '../workspace/FloatingWindowOverlay'
import QuestionBankWindow from './QuestionBankWindow'
// Temporarily disabled until the secondary-page whiteboard design is finalized.
// import { useCallback, useEffect, useState } from 'react'
// import QuestionWhiteboard from './QuestionWhiteboard'

export interface QuestionBankOverlayProps {
  goalId: string
  store: LearnStore
  open?: boolean
  closing?: boolean
  onClose: () => void
}

export default function QuestionBankOverlay({
  goalId,
  store,
  open = true,
  closing = false,
  onClose,
}: QuestionBankOverlayProps) {
  const questions = useMemo(() => questionBankOf(store, goalId), [store, goalId])

  // 暂时注释掉点击题目进入二级白板页的逻辑，题库窗口保持列表形态。
  // const [selection, setSelection] = useState<{ goalId: string; id: string | null }>({
  //   goalId,
  //   id: null,
  // })
  // const selectedId = selection.goalId === goalId ? selection.id : null
  //
  // useEffect(() => {
  //   if (!open && !closing) setSelection({ goalId, id: null })
  // }, [open, closing, goalId])
  //
  // const handleBack = useCallback(() => setSelection({ goalId, id: null }), [goalId])
  // const handleSelect = useCallback((id: string) => setSelection({ goalId, id }), [goalId])
  // const selected = selectedId ? questions.find((item) => item.id === selectedId) ?? null : null

  return (
    <FloatingWindowOverlay open={open} closing={closing} onClose={onClose} kind="question-bank">
      {/*
        暂时注释掉点击题目进入二级白板页的入口：
        <FloatingWindowOverlay ... expanded={selected !== null} onBack={handleBack}>
          {selected ? (
            <QuestionWhiteboard key={selected.id} goalId={goalId} question={selected} onBack={handleBack} />
          ) : (
            <QuestionBankWindow questions={questions} onSelectQuestion={handleSelect} />
          )}
        </FloatingWindowOverlay>
      */}
      <QuestionBankWindow questions={questions} />
    </FloatingWindowOverlay>
  )
}
