// @vitest-environment happy-dom
/**
 * SourceEditor external sync boundary:
 * when the upper layer hands CRLF body text to the editor, CodeMirror normalizes it to LF;
 * this normalization must not flow back through onChange as a "user change". This verifies a
 * real CodeMirror instance.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import SourceEditor from '../src/components/learn/SourceEditor'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function mount(value: string, onChange: (next: string) => void) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const render = (next: string) => {
    root.render(
      createElement(SourceEditor, {
        value: next,
        onChange,
        state: 'saved',
        label: 'C:/tmp/note.txt',
        ext: '.txt',
      }),
    )
  }
  act(() => render(value))
  return { host, root, render }
}

describe('SourceEditor 外部同步', () => {
  it('CRLF 正文挂载不会把规范化当成用户编辑', async () => {
    const onChange = vi.fn()
    const { host, root, render } = mount('第一行\r\n第二行', onChange)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(onChange).not.toHaveBeenCalled()

    // Same content, pushed down only as LF: still not a user edit
    act(() => render('第一行\n第二行'))
    expect(onChange).not.toHaveBeenCalled()

    act(() => root.unmount())
    host.remove()
  })

  it('外部正文真的变了，只同步内容，不产生暂存', async () => {
    const onChange = vi.fn()
    const { host, root, render } = mount('旧正文\r\n第二行', onChange)
    act(() => render('新正文\n第二行'))
    expect(onChange).not.toHaveBeenCalled()

    act(() => root.unmount())
    host.remove()
  })

  it('用户发起的程序化改动（格式化 / Vim 命令）仍然会交回 onChange', async () => {
    const onChange = vi.fn()
    const { host, root } = mount('abc', onChange)
    const content = host.querySelector<HTMLElement>('.cm-content')
    expect(content).toBeTruthy()
    const view = EditorView.findFromDOM(content!)
    expect(view).toBeTruthy()
    act(() => {
      view!.dispatch({ changes: { from: 3, insert: '!' } })
    })
    expect(onChange).toHaveBeenCalledWith('abc!')

    act(() => root.unmount())
    host.remove()
  })
})
