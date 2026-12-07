import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  currentAnnotationJump,
  finishAnnotationJump,
  requestAnnotationJump,
  resetAnnotationJumpForTest,
  subscribeAnnotationJump,
} from '../src/components/learn/annotationJump'

const A = { term: '极限', body: '趋近', kind: 'understand' as const }

describe('拓扑注解定位请求队列', () => {
  beforeEach(() => resetAnnotationJumpForTest())

  it('订阅时已有请求会立刻收到；完成只清自己那一发', () => {
    const jump = requestAnnotationJump('n1', A, 'teaching')
    expect(jump.action).toBe('locate')
    const listener = vi.fn()
    const off = subscribeAnnotationJump(listener)
    expect(listener).toHaveBeenCalledWith(jump)
    expect(currentAnnotationJump()).toEqual(jump)

    const later = requestAnnotationJump('n2', { ...A, term: '连续' }, 'web', 'edit')
    expect(later.action).toBe('edit')
    finishAnnotationJump(jump)
    expect(currentAnnotationJump()).toEqual(later)
    off()
  })

  it('过期请求不会被目标组件误消费', () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    requestAnnotationJump('n1', A, 'teaching')
    vi.setSystemTime(31_000)
    expect(currentAnnotationJump()).toBeNull()
    vi.useRealTimers()
  })
})
