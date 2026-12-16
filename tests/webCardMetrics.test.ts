/**
 * Web card sizing rules (2026-12-05 requirement): 1/5 wider than a normal card — the
 * title row must fit the site logo plus a full web page title; 208 only fits the domain.
 * The values feed collision detection, hit selection, and actual rendering, so they are
 * locked here.
 */
import { describe, expect, it } from 'vitest'
import { CARD_W, webCardHeight, WEB_CARD_W, webShotHeight } from '../src/learn/v4/canvasMetrics'

describe('网页卡尺寸', () => {
  it('宽度是普通卡的 1.2 倍（宽 1/5）', () => {
    expect(WEB_CARD_W).toBe(288)
    expect(WEB_CARD_W).toBe(Math.round(CARD_W * 1.2))
  })

  it('有截图时高度 = 边框 + 标题行 + 元信息行 + 截图（按比例，不固定裁高） + 底部留白', () => {
    expect(webCardHeight()).toBe(2 + 44 + 18 + webShotHeight() + 8)
    expect(webShotHeight(1.5)).toBeGreaterThan(webShotHeight())
    expect(webCardHeight(1.5)).toBeGreaterThan(webCardHeight())
  })
})
