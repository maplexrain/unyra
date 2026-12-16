// @vitest-environment happy-dom
/**
 * First-frame connector anchor: before the card is laid out the rect is all 0;
 * 0 must not be mistaken for the dot position. This locks down measureDotOffsets' two rules:
 * skip zero-size rects, and scale against the card's measured width.
 */import { describe, expect, it } from 'vitest'
import { measureDotOffsets } from '../src/components/learn/structure/useDotYMeasurement'
import { cardWidthOf } from '../src/learn/structure'
import type { NodeKind } from '../src/learn/v4/types'

const GROUP_W = cardWidthOf('group')

function makeRoot() {
  const root = document.createElement('div')
  const card = document.createElement('div')
  card.dataset.nodeId = 'o1'
  const dot = document.createElement('span')
  dot.dataset.groupMemberDot = 'a'
  dot.dataset.groupMemberDotParent = 'o1'
  card.append(dot)
  root.append(card)
  return { root, card, dot }
}

function rect(top: number, height: number, width: number): DOMRect {
  return {
    top,
    height,
    width,
    left: 0,
    right: width,
    bottom: top + height,
    x: 0,
    y: top,
    toJSON: () => ({}),
  } as DOMRect
}

const kinds = new Map<string, NodeKind>([['o1', 'group']])

describe('measureDotOffsets', () => {
  it('卡片与圆点都没有尺寸时返回 null，而不是把 0 写进 dotY', () => {
    const { root, card, dot } = makeRoot()
    card.getBoundingClientRect = () => rect(0, 0, 0)
    dot.getBoundingClientRect = () => rect(0, 0, 0)
    expect(measureDotOffsets(root, kinds, 1)).toBeNull()
  })

  it('用卡片实测宽度还原世界坐标，圆点中心落在 55', () => {
    const { root, card, dot } = makeRoot()
    card.getBoundingClientRect = () => rect(100, 300, GROUP_W)
    dot.getBoundingClientRect = () => rect(150, 10, 10)
    expect(measureDotOffsets(root, kinds, 1)).toEqual({ 'o1|a': 55 })
  })

  it('相机过渡中卡片被放到 2 倍，比例仍按实测宽度还原', () => {
    const { root, card, dot } = makeRoot()
    card.getBoundingClientRect = () => rect(100, 600, GROUP_W * 2)
    dot.getBoundingClientRect = () => rect(200, 20, 20)
    // (200 + 10 - 100) / 2 = 55
    expect(measureDotOffsets(root, kinds, 99)).toEqual({ 'o1|a': 55 })
  })
})
