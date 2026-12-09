// @vitest-environment happy-dom
/**
 * 笔记的 Typora 实时编辑器也走 CodeMirror：外部 content 同步必须与用户输入分开。
 * 否则撤销暂存 / 外部写入推一份正文下来，就会被记成一条新的未保存草稿。
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import { TyporaLiveEditor } from '../src/components/learn/note/TyporaLiveEditor'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function mount(content: string, onChange: (next: string) => void) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const render = (next: string) => {
    root.render(createElement(TyporaLiveEditor, { content: next, onChange }))
  }
  act(() => render(content))
  return { host, root, render }
}

describe('TyporaLiveEditor 外部同步', () => {
  it('CRLF 首次挂载与只换行的外部更新都不回传 onChange', () => {
    const onChange = vi.fn()
    const { host, root, render } = mount('第一行\r\n第二行', onChange)
    act(() => render('第一行\n第二行'))
    expect(onChange).not.toHaveBeenCalled()

    act(() => root.unmount())
    host.remove()
  })

  it('外部正文真的变了也不同步成用户编辑', () => {
    const onChange = vi.fn()
    const { host, root, render } = mount('旧正文', onChange)
    act(() => render('新正文'))
    expect(onChange).not.toHaveBeenCalled()

    act(() => root.unmount())
    host.remove()
  })

  it('用户发起的程序化改动仍然回传', () => {
    const onChange = vi.fn()
    const { host, root } = mount('abc', onChange)
    const content = host.querySelector<HTMLElement>('.cm-content')
    const view = content ? EditorView.findFromDOM(content) : null
    expect(view).toBeTruthy()
    act(() => {
      view!.dispatch({ changes: { from: 3, insert: '!' } })
    })
    expect(onChange).toHaveBeenCalledWith('abc!')

    act(() => root.unmount())
    host.remove()
  })
})
