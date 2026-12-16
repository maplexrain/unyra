// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { PdfSelectionMenu, type PdfSelection } from '../src/components/learn/pdf/PdfSelectionMenu'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const sel: PdfSelection = { text: '选中的一段文字', pageNum: 1, rects: [], x: 20, y: 30 }

function mount(over: Partial<React.ComponentProps<typeof PdfSelectionMenu>> = {}) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const props = {
    open: true,
    selection: sel,
    marked: false,
    onClose: vi.fn(),
    onAction: vi.fn(),
    ...over,
  }
  act(() => root.render(React.createElement(PdfSelectionMenu, props)))
  return { props, root, cleanup: () => act(() => root.unmount()) }
}

describe('PdfSelectionMenu（共享卡片）', () => {
  it('与文档页共享三项菜单，并显示 1–3 数字键', () => {
    const { cleanup } = mount()
    const menu = document.querySelector('[data-pdf-selection-menu]')!
    const buttons = Array.from(menu.querySelectorAll('button[role="menuitem"]')) as HTMLButtonElement[]
    expect(buttons.map((b) => b.textContent)).toEqual(['了解', '注解', '标记'])
    expect(buttons.map((b) => b.getAttribute('data-hotkey'))).toEqual(['1', '2', '3'])
    cleanup()
  })

  it('已有标记时显示「取消标记」，点了回执并收起', () => {
    const { props, cleanup } = mount({ marked: true })
    const mark = Array.from(document.querySelectorAll('button[role="menuitem"]')).find((b) =>
      b.textContent?.includes('取消标记'),
    ) as HTMLButtonElement
    act(() => mark.click())
    expect(props.onAction).toHaveBeenCalledWith(sel, true, 'mark')
    expect(props.onClose).toHaveBeenCalled()
    cleanup()
  })

  it('没有标记时显示「标记」，点了回执并收起', () => {
    const { props, cleanup } = mount()
    const mark = Array.from(document.querySelectorAll('button[role="menuitem"]')).find((b) =>
      b.textContent?.includes('标记'),
    ) as HTMLButtonElement
    act(() => mark.click())
    expect(props.onAction).toHaveBeenCalledWith(sel, false, 'mark')
    expect(props.onClose).toHaveBeenCalled()
    cleanup()
  })

  it('了解 / 注解走统一的 onAction 回执，不在菜单内就地输入', () => {
    const { props, cleanup } = mount()
    const buttons = Array.from(document.querySelectorAll('button[role="menuitem"]')) as HTMLButtonElement[]
    act(() => buttons[0].click())
    expect(props.onAction).toHaveBeenCalledWith(sel, false, 'understand')
    act(() => buttons[1].click())
    expect(props.onAction).toHaveBeenCalledWith(sel, false, 'note')
    expect(document.querySelector('textarea')).toBeNull()
    cleanup()
  })
})