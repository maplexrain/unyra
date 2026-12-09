import { describe, expect, it } from 'vitest'
import {
  canvasViewportOf,
  cardIntersectsViewport,
  visibleNewCardIds,
  type ViewportCard,
} from '../src/components/learn/structure/cardViewport'

describe('结构画布可视区域几何', () => {
  it('按相机与视口换算出世界坐标包围盒，未测量时返回 null', () => {
    expect(canvasViewportOf({ x: 0, y: 0, zoom: 1 }, { width: 0, height: 0 })).toBeNull()
    expect(canvasViewportOf({ x: -100, y: -50, zoom: 2 }, { width: 400, height: 300 })).toEqual({
      left: 50,
      top: 25,
      right: 250,
      bottom: 175,
    })
    expect(canvasViewportOf({ x: 24, y: 12, zoom: 0 }, { width: 100, height: 80 })).toEqual({
      left: -480,
      top: -240,
      right: 1520,
      bottom: 1360,
    })
  })

  it('只把与可视矩形相交的卡片算作露头（贴边也算）', () => {
    const box = { left: 0, top: 0, right: 100, bottom: 100 }
    expect(cardIntersectsViewport({ x: 10, y: 10, width: 20, height: 20 }, box)).toBe(true)
    expect(cardIntersectsViewport({ x: -20, y: -20, width: 30, height: 30 }, box)).toBe(true)
    expect(cardIntersectsViewport({ x: -20, y: 10, width: 20, height: 20 }, box)).toBe(true)
    expect(cardIntersectsViewport({ x: 101, y: 0, width: 20, height: 20 }, box)).toBe(false)
    expect(cardIntersectsViewport({ x: 0, y: -20, width: 20, height: 19 }, box)).toBe(false)
  })

  it('从卡片里筛出这次镜头中露头的新节点', () => {
    const cards: ViewportCard[] = [
      { uuid: 'new-visible', x: 10, y: 10, width: 40, height: 40, isNew: true },
      { uuid: 'new-offscreen', x: 200, y: 200, width: 40, height: 40, isNew: true },
      { uuid: 'old-visible', x: 20, y: 20, width: 40, height: 40 },
      { uuid: 'new-partial', x: 90, y: 20, width: 40, height: 40, isNew: true },
    ]
    expect(visibleNewCardIds(cards, { left: 0, top: 0, right: 100, bottom: 100 })).toEqual([
      'new-visible',
      'new-partial',
    ])
    expect(visibleNewCardIds(cards, null)).toEqual([])
    expect(visibleNewCardIds([cards[1]], { left: 0, top: 0, right: 100, bottom: 100 })).toEqual([])
  })
})
