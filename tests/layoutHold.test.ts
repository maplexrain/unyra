/**
 * The "don't measure yet" gate is **counted** (2026-12-03): shape-switch animation and width drag may run concurrently,
 * so the first releaser must not tear down the other's gate — only the last holder's release triggers a re-measure notification.
 */
import { describe, expect, it, vi } from 'vitest'
import { holdLayout, layoutHeld, onLayoutRelease, releaseLayout } from '../src/lib/layoutHold'

describe('layoutHold 计数语义', () => {
  it('两个持有者各放各的，最后放手才补测；空放是空操作', () => {
    const spy = vi.fn()
    const off = onLayoutRelease(spy)

    releaseLayout() // Gate not held: no-op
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

    // Releasing again does not notify again
    releaseLayout()
    expect(spy).toHaveBeenCalledTimes(1)
    off()
  })
})
