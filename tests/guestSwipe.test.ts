/**
 * guest 指针事件 → 「按住右键横向拖」换页签的判定（见 components/learn/web/guestSwipe）。
 *
 * 这里锁的是三件事：阈值（拖一点点不翻页）、余额式折算（来回拖不重复翻）、
 * 以及「手势只在右键按着时算」——否则网页自己的一次右键菜单都会翻一页。
 */
import { describe, expect, it } from 'vitest'
import { SWIPE_STEP, newSwipeTrack, swipeSteps, type GuestPointer } from '../src/components/learn/web/guestSwipe'

const ev = (type: string, x: number, button = 2, buttons = 2): GuestPointer => ({ type, x, y: 40, button, buttons })

describe('右键横划换页签：判定', () => {
  it('按下不算步，拖不到一步（<96px）也不翻页', () => {
    const track = newSwipeTrack()
    expect(swipeSteps(track, ev('pointerdown', 500))).toBe(0)
    expect(swipeSteps(track, ev('pointermove', 450))).toBe(0)
    expect(swipeSteps(track, ev('pointermove', 420))).toBe(0)
  })

  it('往左拖满一步 = 下一个（+1），往右拖 = 上一个（-1）', () => {
    const left = newSwipeTrack()
    swipeSteps(left, ev('pointerdown', 500))
    expect(swipeSteps(left, ev('pointermove', 500 - SWIPE_STEP))).toBe(1)

    const right = newSwipeTrack()
    swipeSteps(right, ev('pointerdown', 500))
    expect(swipeSteps(right, ev('pointermove', 500 + SWIPE_STEP))).toBe(-1)
  })

  it('一次拖两步就一次给两步（大屏一次划过去不吞步）', () => {
    const track = newSwipeTrack()
    swipeSteps(track, ev('pointerdown', 600))
    expect(swipeSteps(track, ev('pointermove', 600 - SWIPE_STEP * 2 - 10))).toBe(2)
  })

  it('余额式：拖出去再拖回来，会把已经走的步数扣回来（不重复翻）', () => {
    const track = newSwipeTrack()
    swipeSteps(track, ev('pointerdown', 500))
    expect(swipeSteps(track, ev('pointermove', 400))).toBe(1)
    // 没过一个整步的抖动不产生新动作
    expect(swipeSteps(track, ev('pointermove', 402))).toBe(0)
    // 拖回起点：扣回那一步（-1），页签回到原处
    expect(swipeSteps(track, ev('pointermove', 500))).toBe(-1)
  })

  it('左键 / 中键根本不进手势：网页自己的选择与滚动不受影响', () => {
    const track = newSwipeTrack()
    expect(swipeSteps(track, ev('pointerdown', 500, 0, 1))).toBe(0)
    expect(swipeSteps(track, ev('pointermove', 100, 0, 1))).toBe(0)
    const mid = newSwipeTrack()
    swipeSteps(mid, ev('pointerdown', 500, 1, 4))
    expect(swipeSteps(mid, ev('pointermove', 100, 1, 4))).toBe(0)
  })

  it('松手后迟到的 move、以及松手本身都不算', () => {
    const track = newSwipeTrack()
    swipeSteps(track, ev('pointerdown', 500))
    expect(swipeSteps(track, ev('pointerup', 500))).toBe(0)
    // buttons 里已经没有右键了
    expect(swipeSteps(track, ev('pointermove', 100, 2, 0))).toBe(0)
  })
})
