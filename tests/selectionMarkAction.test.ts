// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import React, { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { SelectionMenuPopup, type SelectionMenu } from '../src/components/learn/note/selectionMenu'
import { addAnnotation, removeAnnotation } from '../src/learn/v4/viewSessions'
import { annotationsOfNode } from '../src/learn/knowledgeAnnotations'
import { docNode, makeV4Store } from './v4/storeFixture'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

describe('SelectionMenuPopup mark action & annotation persistence', () => {
  const dummyMenu: SelectionMenu = {
    kind: 'doc',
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
    anchor: { type: 'doc', start: 0, end: 6, quote: '高亮测试文本' },
    targets: [],
    hasMark: false,
  }

  const render = (menu: SelectionMenu, runAction: (k: 'understand' | 'note' | 'mark') => void) => {
    const menuRef = createRef<HTMLDivElement>()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => {
      root.render(
        React.createElement(SelectionMenuPopup, {
          menu,
          menuRef,
          menuClosing: false,
          runAction,
          onClose: () => {},
        }),
      )
    })
    return { container, root }
  }

  it('renders understand / note / mark with hotkeys 1–3', () => {
    const runAction = vi.fn()
    const { container, root } = render(dummyMenu, runAction)

    const buttons = Array.from(container.querySelectorAll('button[data-hotkey]')) as HTMLButtonElement[]
    expect(buttons.map((b) => b.textContent)).toEqual(['了解', '注解', '标记'])
    expect(buttons.map((b) => b.getAttribute('data-hotkey'))).toEqual(['1', '2', '3'])
    const markBtn = container.querySelector('button[data-hotkey="3"]') as HTMLButtonElement | null
    expect(markBtn).not.toBeNull()
    // The number key is no longer drawn inside the button, kept only in the title (same appearance as the PDF menu)
    expect(markBtn!.textContent).not.toContain('3')
    expect(markBtn!.title).toContain('3')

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
    const { container, root } = render({ ...dummyMenu, hasMark: true }, runAction)

    const unmarkBtn = container.querySelector('button[data-hotkey="3"]') as HTMLButtonElement | null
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

  it('renders 了解 / 注解 entries as shared follow-up actions', () => {
    const runAction = vi.fn()
    const { container, root } = render(dummyMenu, runAction)
    const understand = container.querySelector('button[data-hotkey="1"]') as HTMLButtonElement
    const note = container.querySelector('button[data-hotkey="2"]') as HTMLButtonElement
    expect(understand.textContent).toContain('了解')
    expect(note.textContent).toContain('注解')
    act(() => understand.click())
    expect(runAction).toHaveBeenCalledWith('understand')
    act(() => note.click())
    expect(runAction).toHaveBeenCalledWith('note')
    act(() => {
      root.unmount()
    })
    container.remove()
  })

  it('allows adding an empty mark and removing it without stacking', () => {
    const initialStore = makeV4Store([docNode('n1', '测试节点', 'g1', '高亮测试文本')], [])

    // 1. Add the mark
    const updated = addAnnotation(initialStore, 'n1', {
      term: '高亮测试文本',
      body: '',
      kind: 'note',
      anchor: { type: 'doc', start: 0, end: 6, quote: '高亮测试文本' },
    })
    const node = updated.nodes.n1
    expect(node).toBeDefined()
    const annotations = annotationsOfNode(updated, 'n1')
    expect(annotations.length).toBe(1)
    expect(annotations[0].term).toBe('高亮测试文本')
    expect(annotations[0].body).toBe('')
    expect(annotations[0].kind).toBe('note')
    expect(annotations[0].id).toBeTruthy()

    // 2. Remove the mark: delete precisely by id, no longer guessing by term
    const cancelled = removeAnnotation(updated, 'n1', annotations[0].id!)
    expect(cancelled.nodes.n1).toBeDefined()
    expect(annotationsOfNode(cancelled, 'n1').length).toBe(0)
  })
})