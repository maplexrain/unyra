// @vitest-environment happy-dom
/**
 * 正文下方的概念索引：展示顺序、已创建状态与点击转发。
 * 「已有就跳 / 没有就建」由 openConcept 负责，这里只钉住点击参数原样交回去。
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { setLocale } from '../src/i18n'
import { LearnConceptIndex } from '../src/components/learn/note/LearnConceptIndex'
import type { LearnLinkEntry } from '../src/lib/nodeLink'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: ReturnType<typeof createRoot> | null = null

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
})

beforeAll(() => setLocale('zh'))

function render(entries: LearnLinkEntry[], known: string[], onOpen = vi.fn()) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() =>
    root!.render(
      createElement(LearnConceptIndex, {
        entries,
        knownConceptKeys: new Set(known),
        onOpen,
      }),
    ),
  )
  return { host, onOpen }
}

const entries: LearnLinkEntry[] = [
  { term: '极限', hint: '从数列到函数', at: '', count: 1 },
  { term: '导数', hint: '变化率', at: '第一章', count: 2 },
]

describe('概念索引', () => {
  it('为空时完全不渲染', () => {
    const { host } = render([], [])
    expect(host.querySelector('.moji-learn-index')).toBeNull()
  })

  it('按正文顺序列出概念、说明与重复次数，并标出已创建状态', () => {
    const { host } = render(entries, ['极限'])
    const buttons = [...host.querySelectorAll('.moji-learn-index button')]
    expect(buttons).toHaveLength(2)
    expect(buttons[0].textContent).toContain('极限')
    expect(buttons[0].textContent).toContain('从数列到函数')
    expect(buttons[0].textContent).toContain('已创建')
    expect(buttons[1].textContent).toContain('导数')
    expect(buttons[1].textContent).toContain('×2')
    expect(buttons[1].textContent).toContain('待创建')
  })

  it('点击把整条入口（含 at 与 hint）交给上层', () => {
    const onOpen = vi.fn()
    const { host } = render(entries, [], onOpen)
    act(() => {
      ;(host.querySelectorAll('.moji-learn-index button')[1] as HTMLButtonElement).click()
    })
    expect(onOpen).toHaveBeenCalledWith(entries[1])
  })
})
