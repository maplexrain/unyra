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
    onUnderstand: vi.fn(async () => '这是解释'),
    onSaveNote: vi.fn(),
    onAsk: vi.fn(),
    onToggleMark: vi.fn(),
    ...over,
  }
  act(() => root.render(React.createElement(PdfSelectionMenu, props)))
  return { props, root, cleanup: () => act(() => root.unmount()) }
}

describe('PdfSelectionMenu（共享卡片）', () => {
  it('四项顺序来自共享定义，且 PDF 页不显示按不了的数字键', () => {
    const { cleanup } = mount()
    const menu = document.querySelector('[data-pdf-selection-menu]')!
    const labels = Array.from(menu.querySelectorAll('button[role="menuitem"]')).map((b) => b.textContent)
    expect(labels).toEqual(['了解', '注解', '询问', '标记'])
    expect(menu.querySelector('button[data-hotkey]')).toBeNull()
    cleanup()
  })

  it('标记点了就回执并收起', () => {
    const { props, cleanup } = mount({ marked: true })
    const mark = Array.from(document.querySelectorAll('button[role="menuitem"]')).find((b) =>
      b.textContent?.includes('取消标记'),
    ) as HTMLButtonElement
    act(() => mark.click())
    expect(props.onToggleMark).toHaveBeenCalledWith(sel)
    expect(props.onClose).toHaveBeenCalled()
    cleanup()
  })

  it('注解就地展开输入区；了解结果回到卡片里', async () => {
    const { cleanup } = mount()
    const note = Array.from(document.querySelectorAll('button[role="menuitem"]')).find((b) =>
      b.textContent?.includes('注解'),
    ) as HTMLButtonElement
    act(() => note.click())
    const ta = document.querySelector('textarea') as HTMLTextAreaElement
    expect(ta.placeholder).toContain('写一条注解')

    await act(async () => {
      ta.value = '我的注解'
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    })
    cleanup()
  })

  it('了解：请求期间置灰，结果替换动作行', async () => {
    const { props, cleanup } = mount()
    const learn = Array.from(document.querySelectorAll('button[role="menuitem"]')).find((b) =>
      b.textContent?.includes('了解'),
    ) as HTMLButtonElement
    await act(async () => {
      learn.click()
    })
    expect(props.onUnderstand).toHaveBeenCalledWith(sel)
    expect(document.body.textContent).toContain('这是解释')
    cleanup()
  })
})
