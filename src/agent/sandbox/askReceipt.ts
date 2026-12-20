/**
 * Shape of the api.ask cancellation receipt.
 *
 * When the user cancels the form, the model getting only "cancelled" is not enough: popped up
 * and immediately closed versus read for a few minutes, expanded then decided not to answer —
 * the next thing it should say differs completely. Here the host-measured open duration,
 * whether it was expanded, and how many questions were asked are all added to the receipt.
 * Pure function for easy unit testing.
 */

export interface CancelledAskMeta {
  /** Time the form was shown (ms timestamp) */
  openedAt: number
  /** Time the user cancelled / aborted */
  settledAt: number
  /** Whether the user hovered / expanded / interacted with the form */
  expanded: boolean
  /** The questions (prompts) in the form, used to tell the model what it asked */
  questions: string[]
}

export interface AskTimingMeta {
  askId: string
  /** Time the form was shown (ms timestamp) */
  openedAt: number
  /** Time the form settled (answer / cancel / timeout, ms timestamp) */
  settledAt: number
  /** Effective deadline (ms timestamp), including any hover-pause extension */
  deadline: number
}

/** Add measurable wait fields to every ask receipt (answered / cancelled / timed out). */
export function withAskTiming(value: unknown, meta: AskTimingMeta): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  return {
    ...(value as Record<string, unknown>),
    askId: meta.askId,
    waitedMs: Math.max(0, meta.settledAt - meta.openedAt),
    timeoutMs: Math.max(0, meta.deadline - meta.openedAt),
  }
}

export function cancelledAskReceipt(value: unknown, meta: CancelledAskMeta): unknown {
  if (!value || typeof value !== 'object') return value
  const rec = value as Record<string, unknown>
  const openedMs = Math.max(0, meta.settledAt - meta.openedAt)
  const seconds = Math.round(openedMs / 1000)
  const questionCount = meta.questions.length
  return {
    ...rec,
    openedAt: meta.openedAt,
    settledAt: meta.settledAt,
    openedMs,
    openedSeconds: seconds,
    expanded: meta.expanded,
    questionCount,
    questions: meta.questions,
    note:
      (typeof rec.note === 'string' && rec.note ? rec.note + ' ' : '') +
      'The form was open for ' +
      seconds +
      ' seconds from display to cancellation (' +
      (meta.expanded ? 'the user expanded / interacted with the form' : 'the user did not expand the form') +
      '); ' +
      questionCount +
      ' question(s) total, no answers.',
  }
}
