/**
 * api.ask 取消回执的形状。
 *
 * 用户取消表单时，模型只收到「取消了」是没用的：刚弹出就被关掉，和看了几分钟、
 * 展开过又决定不答，它接下来该说的话完全不同。这里把宿主测到的打开时长、
 * 是否展开过、问了几道题一起补进回执；纯函数，方便单测。
 */

export interface CancelledAskMeta {
  /** 表单挂出的时间（毫秒时间戳） */
  openedAt: number
  /** 用户取消 / 中止的时间 */
  settledAt: number
  /** 用户悬停 / 展开 / 操作过表单 */
  expanded: boolean
  /** 表单里的题目（题干），用于告诉模型它问过什么 */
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
