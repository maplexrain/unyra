/**
 * The **target-position formula** for outline jumps (see headingJumpTarget in lib/outline).
 *
 * Why it deserves a case: this formula is the core of the jump, and its only property —
 * **the result is independent of where the page currently scrolls to** — is the premise for
 * "the animation can recompute the target every frame". If someone changes it to "record
 * the current position first, then compute", this case turns red right away; that bug
 * shows in the UI as "one jump misses, you have to click several times".
 */
import { describe, expect, it } from 'vitest'

import { headingJumpTarget } from '../src/lib/outline'

/** Container top at viewport 100px (does not change with scroll); heading at 2000px in the body */
const box = (scrollTop: number) => ({
  scrollTop,
  getBoundingClientRect: () => ({ top: 100 }),
})
const headAt = (docOffset: number, scrollTop: number) => ({
  getBoundingClientRect: () => ({ top: 100 + docOffset - scrollTop }),
})

describe('目标位置', () => {
  it('把标题放到容器顶往下 gap 处（按标题在正文里的绝对位置算）', () => {
    expect(headingJumpTarget(box(0), headAt(2000, 0), 16)).toBe(1984)
    expect(headingJumpTarget(box(0), headAt(2000, 0), 0)).toBe(2000)
  })

  it('与此刻滚到哪无关：动画每帧重算目标也不会漂', () => {
    const at0 = headingJumpTarget(box(0), headAt(2000, 0), 16)
    const at500 = headingJumpTarget(box(500), headAt(2000, 500), 16)
    const at1900 = headingJumpTarget(box(1900), headAt(2000, 1900), 16)
    expect(at500).toBe(at0)
    expect(at1900).toBe(at0)
  })

  it('往上跳也是同一个式子（负数方向同样成立）', () => {
    expect(headingJumpTarget(box(1200), headAt(300, 1200), 16)).toBe(284)
  })
})
