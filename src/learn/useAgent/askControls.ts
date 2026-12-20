/**
 * Ask-form controls for useAgent: connect form submission / cancellation / expiry to the
 * waiter blocked inside tool execution. Split out of hook.ts so form lifecycle stays
 * independent of turn scheduling and work controls.
 */
import { useCallback } from 'react'
import type { AskAnswers } from '../../agent/tools'
import { pauseAskTimer, resumeAskTimer } from '../roleWork/askTimers'

type AskWaiters = Map<string, (value: unknown) => void>

export interface AskControlsDeps {
  pendingAsk: Record<string, { id: string }>
  conversationId?: string | null
  askWaitersRef: { current: AskWaiters }
  askExpandedRef: { current: Set<string> }
}

export function useAskControls({ pendingAsk, conversationId, askWaitersRef, askExpandedRef }: AskControlsDeps) {
  /** User tapped "submit" on the form card: hand the answers back to the blocked sandbox. */
  const submitAsk = useCallback(
    (answers: AskAnswers, convId?: string) => {
      const ask = pendingAsk[convId ?? conversationId ?? '']
      if (ask) askWaitersRef.current.get(ask.id)?.({ ok: true, cancelled: false, answers })
    },
    [pendingAsk, conversationId, askWaitersRef],
  )

  /** User tapped "won't answer": tell the sandbox there is no answer (not a failure). */
  const cancelAsk = useCallback(
    (convId?: string) => {
      const ask = pendingAsk[convId ?? conversationId ?? '']
      if (!ask) return
      askWaitersRef.current.get(ask.id)?.({
        ok: true,
        cancelled: true,
        answers: [],
        note: 'The user cancelled the form and gave no answers. Do not assume their preferences or answers; ask the question directly in your reply, or continue with the parts that do not need an answer.',
      })
    },
    [pendingAsk, conversationId, askWaitersRef],
  )

  /** The ask in a bubble does not depend on pendingAsk (a work-initiated question is not in the role's form slot). */
  const submitAskById = useCallback(
    (askId: string, answers: AskAnswers) => {
      askWaitersRef.current.get(askId)?.({ ok: true, cancelled: false, answers })
    },
    [askWaitersRef],
  )

  const cancelAskById = useCallback(
    (askId: string) => {
      askWaitersRef.current.get(askId)?.({
        ok: true,
        cancelled: true,
        answers: [],
        note: 'The user cancelled the form and gave no answers. Do not assume their preferences or answers.',
      })
    },
    [askWaitersRef],
  )

  /** Close out first when the UI countdown reaches 0; the host timer hits the same waiter afterward without duplication. */
  const expireAskById = useCallback(
    (askId: string) => {
      askWaitersRef.current.get(askId)?.({
        ok: false,
        timedOut: true,
        content: 'The form expired automatically; no answer was received. Do not assume the user answered.',
        recommendedAction:
          'Do not block on this answer or resend the same form. State in the delivery that this input was not obtained, proceed with an explicit assumption or partial result if safe, and ask the user once in the final reply if the answer is still required.',
      })
    },
    [askWaitersRef],
  )

  /** Bubble hover pauses / resumes the host-side ask expiry timer (timing only, not ask state). */
  const setAskHover = useCallback(
    (askId: string, hovering: boolean) => {
      if (hovering) {
        askExpandedRef.current.add(askId)
        pauseAskTimer(askId)
      } else {
        resumeAskTimer(askId)
      }
    },
    [askExpandedRef],
  )

  return { submitAsk, cancelAsk, submitAskById, cancelAskById, expireAskById, setAskHover }
}