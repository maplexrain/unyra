import { describe, expect, it } from 'vitest'
import { cancelledAskReceipt } from '../src/agent/sandbox/askReceipt'

const base = {
  ok: true,
  cancelled: true,
  answers: [],
  note: '用户取消了表单，没有给出任何回答。',
}

describe('ask 取消回执', () => {
  it('补上打开时长、是否展开、题目数与原有 note', () => {
    const out = cancelledAskReceipt(base, {
      openedAt: 1_000_000,
      settledAt: 1_004_500,
      expanded: true,
      questions: ['想要哪种难度？', '每天能学多久？'],
    }) as Record<string, unknown>
    expect(out).toMatchObject({
      ok: true,
      cancelled: true,
      openedAt: 1_000_000,
      settledAt: 1_004_500,
      openedMs: 4_500,
      openedSeconds: 5,
      expanded: true,
      questionCount: 2,
      questions: ['想要哪种难度？', '每天能学多久？'],
    })
    expect(String(out.note)).toContain('用户取消了表单')
    expect(String(out.note)).toContain('5 seconds')
    expect(String(out.note)).toContain('the user expanded / interacted with the form')
    expect(String(out.note)).toContain('2 question(s) total')
  })

  it('没展开过也明确说出来，时长四舍五入到秒', () => {
    const out = cancelledAskReceipt(base, {
      openedAt: 2_000,
      settledAt: 3_100,
      expanded: false,
      questions: ['一题'],
    }) as Record<string, unknown>
    expect(out.openedMs).toBe(1_100)
    expect(out.openedSeconds).toBe(1)
    expect(String(out.note)).toContain('the user did not expand the form')
  })

  it('非对象回执原样返回，不硬套字段', () => {
    expect(cancelledAskReceipt(null, { openedAt: 1, settledAt: 2, expanded: false, questions: [] })).toBeNull()
    expect(cancelledAskReceipt('x', { openedAt: 1, settledAt: 2, expanded: false, questions: [] })).toBe('x')
  })
})
