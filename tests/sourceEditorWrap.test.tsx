// @vitest-environment happy-dom
/**
 * Text editor default wrapping: per the 2026-12-14 user spec, "all text files wrap
 * automatically while in edit mode". This verifies a real CodeMirror instance: lineWrapping
 * is on by default at mount (:nowrap can still turn it off, see SourceEditor).
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import SourceEditor from '../src/components/learn/SourceEditor'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

async function mount(value: string, ext: string) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => {
    root.render(
      createElement(SourceEditor, { value, onChange: vi.fn(), state: 'saved', label: 'C:/tmp/a' + ext, ext }),
    )
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return { host, root }
}

describe('源码编辑器默认换行', () => {
  it.each(['.md', '.tex', '.txt'])('%s 挂载后自动换行', async (ext) => {
    const long = '第一行 '.repeat(40)
    const { host, root } = await mount(long, ext)
    const content = host.querySelector('.cm-content')
    expect(content).toBeTruthy()
    expect(content!.className).toContain('cm-lineWrapping')
    act(() => root.unmount())
    host.remove()
  })
})
