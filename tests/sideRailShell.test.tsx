// @vitest-environment happy-dom
/**
 * 统一侧边工具栏外壳：三种摆放（浮层 / 列 / 覆盖）共用一份宽度与直角按钮，
 * 各页自己的 data-* 标记要能透传（拖拽几何、测试锚点都认它）。
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { RailButton, SideRail } from '../src/components/learn/surface/SideRail'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function mount(node: ReturnType<typeof createElement>) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => root.render(node))
  return { host, root }
}

describe('SideRail', () => {
  it('float：浮在页签左上，不占正文一列，data 标记透传', () => {
    const { host, root } = mount(
      createElement(SideRail, {
        variant: 'float',
        attrs: { 'data-doc-float': '' },
        children: createElement('span', null, 'x'),
      }),
    )
    const rail = host.querySelector('[data-doc-float]') as HTMLElement
    expect(rail).toBeTruthy()
    expect(rail.getAttribute('data-side-rail')).toBe('float')
    expect(rail.className).toContain('absolute')
    expect(rail.className).toContain('left-3')
    // 浮层不占宽度：没有写死 width
    expect(rail.style.width).toBe('')
    act(() => root.unmount())
    host.remove()
  })

  it('column：占一列，40px，带右描边与纸底', () => {
    const { host, root } = mount(
      createElement(SideRail, {
        attrs: { 'data-annot-rail': '' },
        children: createElement('span', null, 'y'),
      }),
    )
    const rail = host.querySelector('[data-annot-rail]') as HTMLElement
    expect(rail.getAttribute('data-side-rail')).toBe('column')
    expect(rail.style.width).toBe('40px')
    expect(rail.className).toContain('border-r')
    expect(rail.className).toContain('shrink-0')
    act(() => root.unmount())
    host.remove()
  })

  it('overlay：贴页面左缘覆盖，不参与布局宽度', () => {
    const { host, root } = mount(
      createElement(SideRail, {
        variant: 'overlay',
        width: 40,
        attrs: { 'data-pdf-ocr-rail': '' },
        children: createElement('span', null, 'z'),
      }),
    )
    const rail = host.querySelector('[data-pdf-ocr-rail]') as HTMLElement
    expect(rail.className).toContain('absolute')
    expect(rail.className).toContain('left-0')
    act(() => root.unmount())
    host.remove()
  })
})

describe('RailButton', () => {
  it('按下态与禁用态是两套明确样式，title/aria 都来自同一句提示', () => {
    const { host, root } = mount(
      createElement(RailButton, {
        title: '打开分栏',
        pressed: true,
        active: true,
        children: createElement('span', null, 'i'),
      }),
    )
    const btn = host.querySelector('button')!
    expect(btn.getAttribute('aria-label')).toBe('打开分栏')
    expect(btn.getAttribute('aria-pressed')).toBe('true')
    expect(btn.className).toContain('border-seal/50')
    act(() => root.unmount())
    host.remove()
  })
})
