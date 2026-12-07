// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import React, { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { SelectionMenuPopup, type SelectionMenu } from '../src/components/learn/note/selectionMenu'
import { addAnnotation, removeAnnotation } from '../src/learn/v4/viewSessions'
import { docNode, makeV4Store } from './v4/storeFixture'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

describe('SelectionMenuPopup mark action & annotation persistence', () => {
  const dummyMenu: SelectionMenu = {
    anchorTop: 50,
    anchorBottom: 80,
    anchorLeft: 100,
    caretX: 100,
    caretY: 60,
    text: '高亮测试文本',
    term: '高亮测试文本',
    occurrence: 0,
    concept: true,
    loc: { start: 0, end: 6 },
    hasMark: false,
  }

  it('renders mark action button with hotkey 4', () => {
    const runAction = vi.fn()
    const menuRef = createRef<HTMLDivElement>()
    const inputRef = createRef<HTMLTextAreaElement>()
    const noteRef = createRef<HTMLTextAreaElement>()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    act(() => {
      root.render(
        React.createElement(SelectionMenuPopup, {
          menu: dummyMenu,
          pending: false,
          menuRef,
          inputRef,
          noteRef,
          asking: false,
          question: '',
          setQuestion: () => {},
          setAsking: () => {},
          noting: false,
          note: '',
          setNote: () => {},
          setNoting: () => {},
          onSaveNote: () => true,
          menuClosing: false,
          runAction,
          submitAsk: () => {},
          onClose: () => {},
        })
      )
    })

    const markBtn = container.querySelector('button[data-hotkey="4"]') as HTMLButtonElement | null
    expect(markBtn).not.toBeNull()
    expect(markBtn!.textContent).toContain('标记')
    // 数字键不再画在按钮里，只留在 title 中（与 PDF 菜单同一长相）
    expect(markBtn!.textContent).not.toContain('4')
    expect(markBtn!.title).toContain('4')

    act(() => {
      markBtn!.click()
    })
    expect(runAction).toHaveBeenCalledWith('mark')

    act(() => {
      root.unmount()
    })
    container.remove()
  })

  it('renders "取消标记" when hasMark is true', () => {
    const runAction = vi.fn()
    const menuRef = createRef<HTMLDivElement>()
    const inputRef = createRef<HTMLTextAreaElement>()
    const noteRef = createRef<HTMLTextAreaElement>()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    act(() => {
      root.render(
        React.createElement(SelectionMenuPopup, {
          menu: { ...dummyMenu, hasMark: true },
          pending: false,
          menuRef,
          inputRef,
          noteRef,
          asking: false,
          question: '',
          setQuestion: () => {},
          setAsking: () => {},
          noting: false,
          note: '',
          setNote: () => {},
          setNoting: () => {},
          onSaveNote: () => true,
          menuClosing: false,
          runAction,
          submitAsk: () => {},
          onClose: () => {},
        })
      )
    })

    const unmarkBtn = container.querySelector('button[data-hotkey="4"]') as HTMLButtonElement | null
    expect(unmarkBtn).not.toBeNull()
    expect(unmarkBtn!.textContent).toContain('取消标记')

    act(() => {
      unmarkBtn!.click()
    })
    expect(runAction).toHaveBeenCalledWith('mark')

    act(() => {
      root.unmount()
    })
    container.remove()
  })

  it('renders inline note editor when noting, saves without opening a dialog', () => {
    const onSaveNote = vi.fn(() => true)
    const menuRef = createRef<HTMLDivElement>()
    const inputRef = createRef<HTMLTextAreaElement>()
    const noteRef = createRef<HTMLTextAreaElement>()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    act(() => {
      root.render(
        React.createElement(SelectionMenuPopup, {
          menu: dummyMenu,
          pending: false,
          menuRef,
          inputRef,
          noteRef,
          asking: false,
          question: '',
          setQuestion: () => {},
          setAsking: () => {},
          noting: true,
          note: '测试注解',
          setNote: () => {},
          setNoting: () => {},
          onSaveNote,
          menuClosing: false,
          runAction: () => {},
          submitAsk: () => {},
          onClose: () => {},
        })
      )
    })

    const save = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === '保存')!
    expect(save).toBeDefined()
    expect(container.querySelector('textarea')).not.toBeNull()
    act(() => {
      save.click()
    })
    expect(onSaveNote).toHaveBeenCalledWith('测试注解')

    act(() => {
      root.unmount()
    })
    container.remove()
  })

  it('allows adding empty body annotation for mark note and removing it without stacking', () => {
    const initialStore = makeV4Store([docNode('n1', '测试节点', 'g1', '高亮测试文本')], [])

    // 1. 添加标记
    const updated = addAnnotation(initialStore, 'n1', '高亮测试文本', '', 'note', undefined, 0)
    let node = updated.nodes.n1
    expect(node).toBeDefined()
    expect(((node.data as { annotations: { term: string; body: string; kind: string }[] }).annotations).length).toBe(1)
    expect(((node.data as { annotations: { term: string; body: string; kind: string }[] }).annotations)[0].term).toBe('高亮测试文本')
    expect(((node.data as { annotations: { term: string; body: string; kind: string }[] }).annotations)[0].body).toBe('')
    expect(((node.data as { annotations: { term: string; body: string; kind: string }[] }).annotations)[0].kind).toBe('note')

    // 2. 取消标记
    const cancelled = removeAnnotation(updated, 'n1', '高亮测试文本')
    node = cancelled.nodes.n1
    expect(((node.data as { annotations: { term: string; body: string; kind: string }[] }).annotations).length).toBe(0)
  })
})



