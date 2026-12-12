/**
 * 网页卡的尺寸口径（2026-12-05 需求）：比普通卡宽 1/5 —— 标题行要装得下站点 logo
 * 与一整句网页标题，208 只放得下域名。数值同时喂碰撞检测、命中选择与实际渲染，
 * 所以锁在这里。
 */
import { describe, expect, it } from 'vitest'
import { CARD_W, WEB_CARD_H, WEB_CARD_W, webShotHeight } from '../src/learn/v4/canvasMetrics'

describe('网页卡尺寸', () => {
  it('宽度是普通卡的 1.2 倍（宽 1/5）', () => {
    expect(WEB_CARD_W).toBe(288)
    expect(WEB_CARD_W).toBe(Math.round(CARD_W * 1.2))
  })

  it('高度 = 边框 + 标题行 + 元信息行 + 截图（按比例，不固定裁高） + 底部留白', () => {
    expect(WEB_CARD_H).toBe(2 + 44 + 18 + webShotHeight() + 8)
    expect(webShotHeight(1.5)).toBeGreaterThan(webShotHeight())
  })
})
