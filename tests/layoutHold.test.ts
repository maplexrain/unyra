/**
 * 「先别量」的门是**计数**的（2026-12-03）：形态切换动画与拖宽可能同时进行，
 * 先放下的那个不该把另一个的门拆掉——只有最后一个持有者放开才通知补测。
 */
import { describe, expect, it, vi } from 'vitest'
import { holdLayout, layoutHeld, onLayoutRelease, releaseLayout } from '../src/lib/layoutHold'

describe('layoutHold 计数语义', () => {
  it('两个持有者各放各的，最后放手才补测；空放是空操作', () => {
    const spy = vi.fn()
    const off = onLayoutRelease(spy)

    releaseLayout() // 没挂门：空操作
    expect(layoutHeld()).toBe(false)
    expect(spy).not.toHaveBeenCalled()

    holdLayout()
    holdLayout()
    expect(layoutHeld()).toBe(true)

    releaseLayout()
    expect(layoutHeld()).toBe(true)
    expect(spy).not.toHaveBeenCalled()

    releaseLayout()
    expect(layoutHeld()).toBe(false)
    expect(spy).toHaveBeenCalledTimes(1)

    // 再放一次不会重复通知
    releaseLayout()
    expect(spy).toHaveBeenCalledTimes(1)
    off()
  })
})
