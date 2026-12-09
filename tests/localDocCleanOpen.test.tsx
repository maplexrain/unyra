// @vitest-environment happy-dom
/**
 * 外部 txt 打开即「未保存」的回归：磁盘上是 CRLF，编辑器内部会规范成 LF。
 * 这里走完整的 LocalDoc 读取 → SourceEditor 挂载链，确认没有 onDraft 回流，
 * 底部状态是「已保存」。
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../src/lib/localFiles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/localFiles')>()),
  readLocalFile: async () => ({ ok: true, content: '第一行\r\n第二行\r\n' }),
  readLocalMediaFile: async () => ({ ok: false, error: 'not media' }),
}))

import LocalDoc from '../src/components/learn/LocalDoc'

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function renderDoc(
  root: ReturnType<typeof createRoot>,
  onDraft: (text: string | null) => void,
  draft?: string,
) {
  act(() => {
    root.render(
      createElement(LocalDoc, {
        path: 'C:/tmp/note.txt',
        view: 'source',
        scale: 1,
        draft,
        onDraft,
        saving: false,
        onMissing: () => {},
      }),
    )
  })
}

describe('LocalDoc 打开 CRLF txt', () => {
  it('不产生暂存，状态显示已保存', async () => {
    const onDraft = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    renderDoc(root, onDraft)
    await flush()

    expect(onDraft).not.toHaveBeenCalled()
    expect(host.textContent).toContain('已保存')
    expect(host.textContent).toContain('第一行')

    act(() => root.unmount())
    host.remove()
  })

  it('暂存区里只差换行风格的旧假草稿会被清掉', async () => {
    const onDraft = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    renderDoc(root, onDraft, '第一行\n第二行\n')
    await flush()

    expect(onDraft).toHaveBeenCalledWith(null)
    // 真实父组件会把 null 写回 store，再以 draft=undefined 重渲染
    renderDoc(root, onDraft)
    await flush()
    expect(host.textContent).toContain('已保存')

    act(() => root.unmount())
    host.remove()
  })
})
