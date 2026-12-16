// @vitest-environment happy-dom
/**
 * Annotation input box (2026-12-07 requirement): keeps only a clean plain-text input;
 * the text-effect menu no longer appears.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { setLocale } from '../src/i18n'
import NoteDialog from '../src/components/learn/NoteDialog'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: ReturnType<typeof createRoot> | null = null

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
})

beforeAll(() => setLocale('zh'))

describe('注解输入框', () => {
  it('没有粗体 / 字色 / 底色菜单，只有正文输入', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() =>
      root!.render(
        createElement(NoteDialog, {
          term: '极限',
          initial: '原有内容',
          editing: true,
          onSubmit: () => {},
          onCancel: () => {},
        }),
      ),
    )
    expect(host.querySelector('textarea')).toBeTruthy()
    expect(host.querySelector('textarea')!.value).toBe('原有内容')
    expect(host.querySelector('button[title="粗体"]')).toBeNull()
    expect(host.querySelector('button[title="字色：蓝"]')).toBeNull()
    expect(host.textContent).not.toContain('字色')
    expect(host.textContent).not.toContain('底色')
  })

  it('保存时把正文交回去；旧样式原样保留', () => {
    vi.useFakeTimers()
    const onSubmit = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() =>
      root!.render(
        createElement(NoteDialog, {
          term: '极限',
          initial: '原有内容',
          initialStyle: { bold: true },
          editing: true,
          onSubmit,
          onCancel: () => {},
        }),
      ),
    )
    const save = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === '保存')!
    act(() => save.click())
    act(() => vi.advanceTimersByTime(250))
    expect(onSubmit).toHaveBeenCalledWith('原有内容', { bold: true })
    vi.useRealTimers()
  })
})
