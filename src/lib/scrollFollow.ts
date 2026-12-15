/**
 * The 'follow latest message / break away from auto-scroll' judgment.
 *
 * All pure functions: this logic cannot be judged right or wrong by eye (thresholds, time window, the
 * three deltaMode conversions), so extracting it lets tests run it directly in Node, see
 * scripts/agent-ops.test.ts. The component side only feeds events in and changes state by result.
 */

/**
 * Break-away threshold: how many pixels scrolled up in the list **within a short time**.
 *
 * Why not judge by 'distance from bottom': the content grows taller with every character the model
 * emits; as long as it is still writing, the user can never reach the threshold. Judging by scroll
 * amount reads the intent 'they want to go up to look'. 140 (a wheel notch is about 100~120): a
 * trackpad's light tremor does not reach it, but a deliberate flick up does.
 */
export const DETACH_PX = 140

/** Accumulation window: wheel events older than this no longer count toward the earlier pile-up */
export const DETACH_WINDOW_MS = 420

/** Once back this close to the bottom, count as 'seen the latest' and resume following */
export const REPIN_PX = 32

/**
 * On a new message: if the viewport bottom is within this of the list bottom, auto-follow to the end.
 *
 * Much wider than REPIN_PX: 32px means 'never left', 400px means 'scrolled up a bit but still near
 * the latest screens'. While the user rests in this range, new messages should still connect, without
 * another 'back to latest' click.
 */
export const NEW_MESSAGE_REPIN_PX = 400

/** Within this long after a wheel event, scroll-position movement counts as 'caused by the wheel' */
export const WHEEL_ATTRIBUTION_MS = 80

/** Wheel accumulator (held in a ref in the component) */
export interface WheelLatch {
  /** Timestamp of the last wheel event */
  last: number
  /** Accumulated 'upward' pixels within the window */
  up: number
}

/** Shape of one wheel event (only the fields available are used) */
export interface WheelLike {
  deltaY: number
  /** 0 pixels / 1 line / 2 pages */
  deltaMode: number
}

/** Convert a wheel delta to pixels: line estimated at 16px, page at one screen height */
export function wheelPixels(e: WheelLike, viewportHeight: number): number {
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewportHeight : 1
  return e.deltaY * unit
}

/**
 * Accumulate one wheel event, returning 'should we break away from follow'. Updates latch in place.
 *
 * Scrolling down clears the accumulation: that means the user is heading back, so the previous quota
 * should not kick them out.
 */
export function shouldDetachByWheel(
  latch: WheelLatch,
  e: WheelLike,
  now: number,
  viewportHeight: number,
): boolean {
  if (now - latch.last > DETACH_WINDOW_MS) latch.up = 0
  latch.last = now
  const dy = wheelPixels(e, viewportHeight)
  if (dy > 0) {
    latch.up = 0
    return false
  }
  latch.up += -dy
  return latch.up >= DETACH_PX
}

/** Distance from bottom (negative treated as 0: some browsers give negatives on bounce) */
export function bottomGap(el: { scrollHeight: number; scrollTop: number; clientHeight: number }): number {
  return Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight)
}

/** Whether back to the latest already (can resume following) */
export function isAtBottom(gap: number): boolean {
  return gap <= REPIN_PX
}

/** Whether a new message is still worth auto-following to the end (see NEW_MESSAGE_REPIN_PX) */
export function isNearBottomForNewMessage(gap: number): boolean {
  return gap <= NEW_MESSAGE_REPIN_PX
}

/**
 * Whether this scroll-position change counts as 'the user actively moved up'.
 *
 * Auto-scroll only goes down (pinned to bottom), so moving up must be the user: wheel, scrollbar drag,
 * PageUp. But the wheel kind is left to shouldDetachByWheel (which has the accumulation threshold);
 * a just-fired wheel event is not re-judged here, so a trackpad's light tremor is not counted as
 * 'wanting to go up'.
 */
export function isUserScrollUp(top: number, prevTop: number, sinceWheelMs: number): boolean {
  return top < prevTop - 2 && sinceWheelMs > WHEEL_ATTRIBUTION_MS
}
