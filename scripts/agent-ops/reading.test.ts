/**
 * Probe group: follow scroll (section 5 of the original file).
 *
 * scrollTests: scaling and the two thresholds for following the latest / auto-detaching (getting it
 * wrong means 'getting dragged back to the bottom while reading').
 *
 * Shared fixtures (ok / NOW / baseStore / childId / rootId / harness) live in ./harness.
 */
import { bottomGap, isAtBottom, isNearBottomForNewMessage, isUserScrollUp, shouldDetachByWheel, wheelPixels } from '../../src/lib/scrollFollow'
import { ok } from './harness'

/**
 * 5. Criteria for following the latest / auto-detaching scroll.
 *
 * These thresholds and scaling can't be checked by eye (one wrong digit means 'dragged back to the
 * bottom while reading' or 'never detaches no matter how far you scroll'), and they are entangled
 * with model output speed, so the boundaries are pinned down one by one.
 */
export function scrollTests() {
  // deltaMode scaling: pixels pass through as-is; lines count as 16px; pages count as one screen height
  ok(wheelPixels({ deltaY: 100, deltaMode: 0 }, 800) === 100, '像素模式原样')
  ok(wheelPixels({ deltaY: 3, deltaMode: 1 }, 800) === 48, '行模式按 16px 折算')
  ok(wheelPixels({ deltaY: 1, deltaMode: 2 }, 800) === 800, '页模式按一屏高折算')

  // Accumulation and time window
  const t0 = 1_000_000
  const latch = { last: 0, up: 0 }
  ok(!shouldDetachByWheel(latch, { deltaY: -100, deltaMode: 0 }, t0, 800), '一格滚轮（100px）还不脱离')
  ok(shouldDetachByWheel(latch, { deltaY: -100, deltaMode: 0 }, t0 + 50, 800), '窗口内累计到 200px → 脱离')
  const latch2 = { last: 0, up: 0 }
  ok(!shouldDetachByWheel(latch2, { deltaY: -130, deltaMode: 0 }, t0, 800), '130px 差一点点，不脱离')
  ok(shouldDetachByWheel(latch2, { deltaY: -20, deltaMode: 0 }, t0 + 30, 800), '再过 20px 就跨过阈值')
  const latch3 = { last: 0, up: 0 }
  shouldDetachByWheel(latch3, { deltaY: -120, deltaMode: 0 }, t0, 800)
  ok(!shouldDetachByWheel(latch3, { deltaY: -120, deltaMode: 0 }, t0 + 2000, 800), '隔了 2 秒：窗口重置，重新累计')
  const latch4 = { last: 0, up: 0 }
  shouldDetachByWheel(latch4, { deltaY: -120, deltaMode: 0 }, t0, 800)
  ok(!shouldDetachByWheel(latch4, { deltaY: 60, deltaMode: 0 }, t0 + 30, 800), '中间往下滚过：不脱离')
  ok(latch4.up === 0, '往下滚会把累计清零', latch4.up)

  // Distance from the bottom and 'whether we are back at the latest'
  ok(bottomGap({ scrollHeight: 1000, scrollTop: 500, clientHeight: 400 }) === 100, 'bottomGap 正常值')
  ok(bottomGap({ scrollHeight: 1000, scrollTop: 700, clientHeight: 400 }) === 0, '回弹给的负值按 0 算')
  ok(isAtBottom(0) && isAtBottom(32) && !isAtBottom(33), 'isAtBottom 的边界就是 REPIN_PX')
  ok(isNearBottomForNewMessage(0) && isNearBottomForNewMessage(400) && !isNearBottomForNewMessage(401), '新消息自动落底用的是 400px 宽阈值')

  // What scrolled the position upward
  ok(isUserScrollUp(400, 500, 5000), '往上走且不是刚滚过滚轮 → 是用户干的')
  ok(!isUserScrollUp(400, 500, 10), '刚滚过滚轮：留给滚轮那套累计判据')
  ok(!isUserScrollUp(500, 400, 5000), '往下走不算')
  ok(!isUserScrollUp(500, 501, 5000), '1px 的抖动不算')
}


