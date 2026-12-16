/**
 * Overflow clipping for the tab highlight bar: like the tabs, only the segment inside
 * the scroll viewport shows. The classic bug: after horizontal scrolling the tabs are
 * clipped short, yet the glider still paints over fixed tabs / the leading button.
 */
import { describe, expect, it } from 'vitest'
import { tabGliderClipPath, tabStripClipPath } from '../src/components/learn/tabbar/tabGliderClip'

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

describe('tabStripClipPath', () => {
  const stripBase = {
    rootLeft: 0,
    rootWidth: 1000,
    stripLeft: 700,
    stripClientLeft: 0,
    stripClientWidth: 200,
  }

  it('裁剪窗口对齐滚动区：左侧留出固定区宽度', () => {
    expect(tabStripClipPath(stripBase)).toBe('inset(0 100px 0 700px)')
  })

  it('滚动区右侧超出：右边裁到栏右边界', () => {
    expect(tabStripClipPath(stripBase)).toBe('inset(0 100px 0 700px)')
  })

  it('滚动区两侧都留白：左右都裁', () => {
    expect(tabStripClipPath({ ...stripBase, stripLeft: 100, stripClientWidth: 300 })).toBe(
      'inset(0 600px 0 100px)',
    )
  })

  it('滚动区从栏左侧外开始：左边不裁，右边收口', () => {
    expect(tabStripClipPath({ ...stripBase, stripLeft: -50 })).toBe('inset(0 850px 0 0)')
  })

  it('两边都超出：左边裁到 0，右边由栏宽收口', () => {
    expect(tabStripClipPath({ ...stripBase, stripLeft: 50, stripClientWidth: 1200 })).toBe(
      'inset(0 0 0 50px)',
    )
  })

  it('滚动区完全在栏外：整窗裁光', () => {
    expect(tabStripClipPath({ ...stripBase, stripLeft: 1200 })).toBe('inset(0 0 0 100%)')
  })

  it('滚动区有边框时按 client 边界算', () => {
    expect(tabStripClipPath({ ...stripBase, stripClientLeft: 5 })).toBe('inset(0 95px 0 705px)')
  })
})
