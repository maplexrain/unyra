/**
 * 页签高亮条的溢出裁剪：和页签一样只露出滚动区可视范围内的那一段。
 * 典型 bug 是横向滚动后，页签被裁掉一截，glider 却还画到固定页签 / 栏首按钮上。
 */
import { describe, expect, it } from 'vitest'
import { tabGliderClipPath } from '../src/components/learn/tabbar/tabGliderClip'

const base = {
  rootLeft: 0,
  stripLeft: 700,
  stripClientLeft: 0,
  stripClientWidth: 400,
  tabLeft: 700,
  tabWidth: 130,
}

describe('tabGliderClipPath', () => {
  it('页签完整露在滚动区里：不挂裁剪', () => {
    expect(tabGliderClipPath(base)).toBe('')
  })

  it('页签被滚动区左边缘裁掉一截：glider 同样从左侧裁掉那一段', () => {
    expect(tabGliderClipPath({ ...base, tabLeft: 628, tabWidth: 210 })).toBe('inset(0 0 0 72px)')
  })

  it('页签被滚动区右边缘裁掉一截：glider 同样裁右侧', () => {
    expect(
      tabGliderClipPath({ ...base, tabLeft: 800, tabWidth: 150, stripClientWidth: 200 }),
    ).toBe('inset(0 50px 0 0)')
  })

  it('两边都被裁：左右两段一起裁', () => {
    expect(
      tabGliderClipPath({ ...base, tabLeft: 620, tabWidth: 300, stripClientWidth: 200 }),
    ).toBe('inset(0 20px 0 80px)')
  })

  it('页签整条滚出可视区：不留下孤零零的一条线', () => {
    expect(tabGliderClipPath({ ...base, tabLeft: 600, tabWidth: 50 })).toBe('inset(0 0 0 100%)')
  })

  it('滚动区有边框时按 client 边界算，不把边框算进可视区', () => {
    expect(tabGliderClipPath({ ...base, stripClientLeft: 5, tabLeft: 700 })).toBe('inset(0 0 0 5px)')
  })
})
