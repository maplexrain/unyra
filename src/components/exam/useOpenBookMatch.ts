/**
 * Open-book answering state: which blank is active, matching a material pick against the blank's
 * accepted answers, clearing the blank on a mismatch, recording the mistake, and revealing the
 * answer after more than three misses.
 *
 * Kept separate from `useExamSession` (which owns the paper state and bridge) so the closed-book
 * flow stays untouched. The hook only reads the session's latest values and calls its `setAnswer` /
 * `recordMatchError`; persistence remains on the main-window side.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { NativeBridge } from '../../lib/native'
import type { ExamMatchError, ExamQuestion } from '../../learn/exam'
import { normalizeFillAnswer } from '../../learn/exam/grade'
import { t } from '../../i18n'
import type { Draft } from './examDraft'
import { emptyDraft } from './examDraft'

export interface OpenBookMatchDeps {
  enabled: boolean
  guest: NativeBridge['examGuest'] | null
  questions: ExamQuestion[]
  answers: Record<string, Draft>
  matchErrors: ExamMatchError[]
  setAnswer: (question: ExamQuestion, next: Draft, advance?: boolean) => void
  recordMatchError: (questionId: string, value: string) => void
}

export interface OpenBookMatchState {
  activeId: string | null
  activate: (questionId: string) => void
  manualMode: (questionId: string) => void
  manualFor: (questionId: string) => boolean
  errorFor: (questionId: string) => string | undefined
  revealedFor: (questionId: string) => boolean
  commitManual: (questionId: string, value: string) => void
  notice: string | null
}

const REVEAL_AFTER = 3

/** Pick the first clicked candidate accepted by the blank; used for overlapping highlights. */
export function matchOpenBookValue(values: string[], accepted: string[]): string | undefined {
  const normalized = accepted.map((answer) => normalizeFillAnswer(answer.trim())).filter(Boolean)
  return values
    .map((value) => value.trim())
    .find((value) => value && normalized.includes(normalizeFillAnswer(value)))
}

export function useOpenBookMatch({
  enabled,
  guest,
  questions,
  answers,
  matchErrors,
  setAnswer,
  recordMatchError,
}: OpenBookMatchDeps): OpenBookMatchState {
  const [activeId, setActiveId] = useState<string | null>(null)
  const [manual, setManual] = useState<Record<string, boolean>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState<string | null>(null)
  const noticeTimer = useRef<number | null>(null)
  const errorTimers = useRef(new Map<string, number>())

  const showNotice = useCallback((message: string) => {
    setNotice(message)
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(null), 2600)
  }, [])

  const showError = useCallback((questionId: string, message: string) => {
    setErrors((prev) => ({ ...prev, [questionId]: message }))
    const old = errorTimers.current.get(questionId)
    if (old !== undefined) window.clearTimeout(old)
    const timer = window.setTimeout(() => {
      setErrors((prev) => {
        const next = { ...prev }
        delete next[questionId]
        return next
      })
      errorTimers.current.delete(questionId)
    }, 2800)
    errorTimers.current.set(questionId, timer)
  }, [])

  const clearError = useCallback((questionId: string) => {
    const old = errorTimers.current.get(questionId)
    if (old !== undefined) window.clearTimeout(old)
    errorTimers.current.delete(questionId)
    setErrors((prev) => {
      if (!(questionId in prev)) return prev
      const next = { ...prev }
      delete next[questionId]
      return next
    })
  }, [])

  const commit = useCallback(
    (questionId: string, rawValues: string[]): boolean => {
      const question = questions.find((q) => q.id === questionId)
      if (!question) return false
      const values = rawValues.map((value) => value.trim()).filter(Boolean)
      if (!values.length) return false
      const accepted = (question.answer ?? []).map((answer) => answer.trim()).filter(Boolean)
      const draft = answers[questionId] ?? emptyDraft
      const hit = matchOpenBookValue(values, accepted)
      if (hit !== undefined) {
        setAnswer(question, { ...draft, value: [], text: hit }, false)
        clearError(questionId)
        setManual((prev) => ({ ...prev, [questionId]: false }))
        return true
      }
      recordMatchError(questionId, values[0])
      setAnswer(question, { ...draft, value: [], text: '' }, false)
      showError(
        questionId,
        t('"{0}" does not match this blank and was cleared. Click the highlighted text again, or double-click the blank to type.', values[0]),
      )
      return false
    },
    [answers, clearError, questions, recordMatchError, setAnswer, showError],
  )

  useEffect(() => {
    if (!enabled || !guest) return
    return guest.onCommand((raw) => {
      const ev = raw as { type?: unknown; value?: unknown; values?: unknown } | null
      if (!ev || ev.type !== 'materialPick') return
      const values = Array.isArray(ev.values)
        ? ev.values.filter((value): value is string => typeof value === 'string' && value.trim() !== '')
        : typeof ev.value === 'string' && ev.value.trim() !== ''
          ? [ev.value]
          : []
      if (!values.length) return
      const target = activeId
      if (!target) {
        showNotice(t('Click a blank in the question first, then click the highlighted text in the material.'))
        return
      }
      commit(target, values)
    })
  }, [activeId, commit, enabled, guest, showNotice])

  useEffect(() => {
    if (!enabled) {
      setActiveId(null)
      setManual({})
      setErrors({})
      setNotice(null)
    }
  }, [enabled])

  useEffect(() => {
    return () => {
      if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current)
      for (const timer of errorTimers.current.values()) window.clearTimeout(timer)
      errorTimers.current.clear()
    }
  }, [])

  const counts = useMemo(() => {
    const out: Record<string, number> = {}
    for (const e of matchErrors) out[e.questionId] = (out[e.questionId] ?? 0) + 1
    return out
  }, [matchErrors])

  const activate = useCallback((questionId: string) => setActiveId(questionId), [])

  const manualMode = useCallback((questionId: string) => {
    setActiveId(questionId)
    clearError(questionId)
    setManual((prev) => ({ ...prev, [questionId]: true }))
  }, [clearError])

  return {
    activeId,
    activate,
    manualMode,
    manualFor: (questionId) => manual[questionId] === true,
    errorFor: (questionId) => errors[questionId],
    revealedFor: (questionId) => (counts[questionId] ?? 0) > REVEAL_AFTER,
    commitManual: (questionId, value) => {
      commit(questionId, [value])
    },
    notice,
  }
}