import { describe, expect, it } from 'vitest'
import {
  NAV_HISTORY_MAX,
  createNavHistory,
  navBackTarget,
  recordNavVisit,
  type NavHistoryState,
} from '../src/learn/navHistory'

function recordAll(ids: string[], cap = NAV_HISTORY_MAX): NavHistoryState {
  return ids.reduce((state, id) => recordNavVisit(state, id, cap), createNavHistory())
}

describe('浏览历史栈', () => {
  it('按访问顺序记录，重复登记当前页不新增', () => {
    let state = recordAll(['a', 'b', 'c'])
    expect(state).toEqual({ entries: ['a', 'b', 'c'], cursor: 2 })
    state = recordNavVisit(state, 'c')
    expect(state.entries).toEqual(['a', 'b', 'c'])
    expect(state.cursor).toBe(2)
  })

  it('回退一页后继续回退，不会在 A/B 之间来回跳', () => {
    const state = recordAll(['a', 'b', 'c'])
    const first = navBackTarget(state, 'c', () => true)
    expect(first?.id).toBe('b')
    expect(first?.state.cursor).toBe(1)
    const second = navBackTarget(first!.state, 'b', () => true)
    expect(second?.id).toBe('a')
    expect(second?.state.cursor).toBe(0)
    expect(navBackTarget(second!.state, 'a', () => true)).toBeNull()
  })

  it('回退后打开新页签，原来的前进分支被截断', () => {
    const state = recordAll(['a', 'b', 'c'])
    const back = navBackTarget(state, 'c', () => true)!
    const branched = recordNavVisit(back.state, 'd')
    expect(branched.entries).toEqual(['a', 'b', 'd'])
    expect(branched.cursor).toBe(2)
  })

  it('跨过已关闭的页签，落到仍打开的上一个', () => {
    const state = recordAll(['a', 'b', 'c'])
    const back = navBackTarget(state, 'c', (id) => id !== 'b')
    expect(back?.id).toBe('a')
    expect(back?.state.cursor).toBe(0)
  })

  it('当前页还没登记时，从栈顶开始找', () => {
    const state = recordAll(['a', 'b'])
    const back = navBackTarget(state, 'c', () => true)
    expect(back?.id).toBe('b')
    expect(back?.state.cursor).toBe(1)
  })

  it('容量上限保留最新记录', () => {
    const state = recordAll(['a', 'b', 'c', 'd'], 3)
    expect(state.entries).toEqual(['b', 'c', 'd'])
    expect(state.cursor).toBe(2)
  })
})
