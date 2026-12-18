// @vitest-environment happy-dom
/**
 * GlossPanel interaction flow:
 * - saving the first manual gloss jumps straight to the level-1 reading page; with other
 *   glosses already there it returns to the level-2 manager;
 * - AI gloss creates an empty placeholder row with a loading animation, fills it on completion,
 *   and jumps to level 1 when it becomes the only gloss.
 */
import React, { act, StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Gloss, GlossKind } from '../src/learn/types'
import { createGloss } from '../src/learn/annotationModel'

const aiMock = vi.hoisted(() => ({ generateUnderstandGloss: vi.fn() }))
vi.mock('../src/learn/ai/understand', () => ({
  generateUnderstandGloss: aiMock.generateUnderstandGloss,
}))

import { GlossPanel } from '../src/components/learn/note/GlossPanel'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const tab = { kind: 'doc' as const, title: '示例文档' }

function Harness({
  initial,
  mode,
  initialLevel,
  onSave,
}: {
  initial: Gloss[]
  mode: 'browse' | 'manual' | 'ai'
  initialLevel?: 1 | 2 | 3
  onSave?: (gloss: Gloss) => void
}) {
  const [glosses, setGlosses] = useState<Gloss[]>(initial)
  return React.createElement(GlossPanel, {
    term: '术语',
    glosses,
    global: false,
    mode,
    initialLevel,
    tab,
    onSaveGloss: (gloss) => {
      onSave?.(gloss)
      setGlosses((prev) => {
        const exists = prev.some((g) => g.id === gloss.id)
        return exists ? prev.map((g) => (g.id === gloss.id ? gloss : g)) : [...prev, gloss]
      })
    },
    onDeleteGloss: () => {},
    onSetPrimary: () => {},
    onToggleGlobal: () => {},
    onFollowUp: () => {},
    onClose: () => {},
  })
}

function mount(props: React.ComponentProps<typeof Harness>) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(React.createElement(Harness, props))
  })
  return { container, root }
}

function clickButton(container: HTMLElement, text: string) {
  const btn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
    b.textContent?.includes(text),
  )
  if (!btn) throw new Error(`button not found: ${text}`)
  act(() => btn.click())
}

function typeDraft(container: HTMLElement, text: string) {
  const draft = container.querySelector<HTMLTextAreaElement>('.moji-tip-draft')!
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    setter.call(draft, text)
    draft.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

afterEach(() => {
  document.body.innerHTML = ''
  aiMock.generateUnderstandGloss.mockReset()
})

describe('GlossPanel 手动释义保存后的落点', () => {
  it('标记原本没有释义：保存第一条手动释义后直接进入一级页', () => {
    const onSave = vi.fn()
    const { container, root } = mount({ initial: [], mode: 'manual', onSave })
    const panel = container.querySelector<HTMLElement>('.moji-tip-panel')!
    expect(panel.getAttribute('data-level')).toBe('3')
    typeDraft(container, '第一条手写释义')
    clickButton(container, '保存')
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ body: '第一条手写释义' }))
    expect(container.querySelector<HTMLElement>('.moji-tip-panel')!.getAttribute('data-level')).toBe('1')
    expect(container.querySelector('.moji-tip-content')?.textContent).toContain('第一条手写释义')
    act(() => root.unmount())
    container.remove()
  })

  it('标记已有其他释义：保存后返回二级页', () => {
    const existing = createGloss({ id: 'g1', body: '已有释义', kind: 'word', source: 'manual' })
    const { container, root } = mount({ initial: [existing], mode: 'manual' })
    const panel = container.querySelector<HTMLElement>('.moji-tip-panel')!
    expect(panel.getAttribute('data-level')).toBe('3')
    typeDraft(container, '第二条手写释义')
    clickButton(container, '保存')
    expect(container.querySelector<HTMLElement>('.moji-tip-panel')!.getAttribute('data-level')).toBe('2')
    expect(container.querySelectorAll('.moji-tip-row-manage')).toHaveLength(2)
    act(() => root.unmount())
    container.remove()
  })
})

describe('GlossPanel AI 释义占位与落点', () => {
  it('等待 AI 时先显示带加载动画的空释义占位；完成后仅此一条则自动进入一级页', async () => {
    let resolveAi!: (value: { body: string; kind: GlossKind }) => void
    aiMock.generateUnderstandGloss.mockImplementation(
      () =>
        new Promise<{ body: string; kind: GlossKind }>((resolve) => {
          resolveAi = resolve
        }),
    )
    const onSave = vi.fn()
    const { container, root } = mount({ initial: [], mode: 'ai', onSave })
    const panel = () => container.querySelector<HTMLElement>('.moji-tip-panel')!
    expect(panel().getAttribute('data-level')).toBe('2')
    const pending = container.querySelector<HTMLElement>('.moji-tip-row.is-pending')
    expect(pending).not.toBeNull()
    expect(pending!.getAttribute('aria-busy')).toBe('true')
    expect(pending!.querySelector('.moji-tip-spinner')).not.toBeNull()
    expect(container.querySelector('.moji-tip-empty')).toBeNull()
    expect(onSave).not.toHaveBeenCalled()

    await act(async () => {
      resolveAi({ body: 'AI 生成的第一条释义', kind: 'word' })
      await Promise.resolve()
    })
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ id: pending!.dataset.gloss, body: 'AI 生成的第一条释义', source: 'ai' }),
    )
    expect(container.querySelector('.moji-tip-row.is-pending')).toBeNull()
    expect(panel().getAttribute('data-level')).toBe('1')
    expect(container.querySelector('.moji-tip-content')?.textContent).toContain('AI 生成的第一条释义')
    act(() => root.unmount())
    container.remove()
  })

  it('StrictMode 模拟卸载中止首次请求后，自动释义会重新发起并正常落库', async () => {
    const calls: Array<{
      signal: AbortSignal
      resolve: (value: { body: string; kind: GlossKind }) => void
      reject: (reason: unknown) => void
    }> = []
    aiMock.generateUnderstandGloss.mockImplementation(
      (opts: { signal?: AbortSignal }) =>
        new Promise<{ body: string; kind: GlossKind }>((resolve, reject) => {
          const signal = opts.signal!
          calls.push({ signal, resolve, reject })
          signal.addEventListener(
            'abort',
            () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
            { once: true },
          )
        }),
    )
    const onSave = vi.fn()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => {
      root.render(
        React.createElement(
          StrictMode,
          null,
          React.createElement(Harness, { initial: [], mode: 'ai', onSave }),
        ),
      )
    })
    await act(async () => {
      await Promise.resolve()
    })
    // StrictMode 的首次模拟挂载被 cleanup 中止，第二次 setup 必须补发一条没有被中止的请求
    expect(calls).toHaveLength(2)
    expect(calls[0].signal.aborted).toBe(true)
    expect(calls[1].signal.aborted).toBe(false)
    expect(container.querySelector('.moji-tip-row.is-pending')).not.toBeNull()

    await act(async () => {
      calls[1].resolve({ body: 'StrictMode 下生成的释义', kind: 'word' })
      await Promise.resolve()
    })
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ body: 'StrictMode 下生成的释义', source: 'ai' }),
    )
    expect(container.querySelector('.moji-tip-row.is-pending')).toBeNull()
    expect(container.querySelector<HTMLElement>('.moji-tip-panel')!.getAttribute('data-level')).toBe('1')
    act(() => root.unmount())
    container.remove()
  })

  it('已有其他释义时 AI 完成仍停在二级页并填充占位项', async () => {
    const existing = createGloss({ id: 'g1', body: '已有释义', kind: 'word', source: 'manual' })
    aiMock.generateUnderstandGloss.mockResolvedValue({ body: 'AI 补充释义', kind: 'sentence' })
    const { container, root } = mount({ initial: [existing], mode: 'ai' })
    await act(async () => {
      await Promise.resolve()
    })
    const panel = container.querySelector<HTMLElement>('.moji-tip-panel')!
    expect(panel.getAttribute('data-level')).toBe('2')
    expect(container.querySelector('.moji-tip-row.is-pending')).toBeNull()
    const rows = container.querySelectorAll('.moji-tip-row-manage')
    expect(rows).toHaveLength(2)
    expect(panel.textContent).toContain('AI 补充释义')
    act(() => root.unmount())
    container.remove()
  })

  it('AI 失败时移除占位项并提示错误', async () => {
    aiMock.generateUnderstandGloss.mockRejectedValue(new Error('网络错误'))
    const { container, root } = mount({ initial: [], mode: 'ai' })
    await act(async () => {
      await Promise.resolve()
    })
    expect(container.querySelector('.moji-tip-row.is-pending')).toBeNull()
    expect(container.querySelector('.moji-tip-panel')!.textContent).toContain('网络错误')
    act(() => root.unmount())
    container.remove()
  })
})