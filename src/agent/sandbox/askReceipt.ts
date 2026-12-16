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
      '表单从挂出到取消共 ' +
      seconds +
      ' 秒（' +
      (meta.expanded ? '用户展开 / 操作过表单' : '用户没有展开表单') +
      '）；一共 ' +
      questionCount +
      ' 道题，没有任何答案。',
  }
}
