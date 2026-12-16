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
    onToggleMark: vi.fn(),
    ...over,
  }
  act(() => root.render(React.createElement(PdfSelectionMenu, props)))
  return { props, root, cleanup: () => act(() => root.unmount()) }
}

describe('PdfSelectionMenu（共享卡片）', () => {
  it('只有「标记」一项（来自共享定义），且 PDF 页不显示按不了的数字键', () => {
    const { cleanup } = mount()
    const menu = document.querySelector('[data-pdf-selection-menu]')!
    const labels = Array.from(menu.querySelectorAll('button[role="menuitem"]')).map((b) => b.textContent)
    expect(labels).toEqual(['标记'])
    expect(menu.querySelector('button[data-hotkey]')).toBeNull()
    cleanup()
  })

  it('已有标记时显示「取消标记」，点了回执并收起', () => {
    const { props, cleanup } = mount({ marked: true })
    const mark = Array.from(document.querySelectorAll('button[role="menuitem"]')).find((b) =>
      b.textContent?.includes('取消标记'),
    ) as HTMLButtonElement
    act(() => mark.click())
    expect(props.onToggleMark).toHaveBeenCalledWith(sel, true)
    expect(props.onClose).toHaveBeenCalled()
    cleanup()
  })

  it('没有标记时显示「标记」，点了回执并收起', () => {
    const { props, cleanup } = mount()
    const mark = document.querySelector('button[role="menuitem"]') as HTMLButtonElement
    expect(mark.textContent).toContain('标记')
    act(() => mark.click())
    expect(props.onToggleMark).toHaveBeenCalledWith(sel, false)
    cleanup()
  })

  it('不再有「了解」「注解」入口，也没有就地输入区', () => {
    const { cleanup } = mount()
    const texts = Array.from(document.querySelectorAll('button[role="menuitem"]')).map((b) => b.textContent ?? '')
    expect(texts.some((s) => s.includes('了解'))).toBe(false)
    expect(texts.some((s) => s.includes('注解'))).toBe(false)
    expect(document.querySelector('textarea')).toBeNull()
    cleanup()
  })
})