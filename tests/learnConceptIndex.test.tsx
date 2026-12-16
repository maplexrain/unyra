// @vitest-environment happy-dom
/**
 * Concept index below the body: display order, created state, and click forwarding.
 * "Jump if it exists / create if not" is handled by openConcept; this only pins that
 * the click parameters are passed back unchanged.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { setLocale } from '../src/i18n'
import { LearnConceptIndex } from '../src/components/learn/note/LearnConceptIndex'
import { docCardHeight, topoLearnListHeight } from '../src/learn/v4/canvasMetrics'
import type { LearnLinkEntry } from '../src/lib/nodeLink'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: ReturnType<typeof createRoot> | null = null

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
})

beforeAll(() => setLocale('zh'))

function render(
  entries: LearnLinkEntry[],
  known: string[],
  onOpen = vi.fn(),
  variant: 'doc' | 'topo' = 'doc',
) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() =>
    root!.render(
      createElement(LearnConceptIndex, {
        entries,
        knownConceptKeys: new Set(known),
        onOpen,
        variant,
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

  it('拓扑卡变体走紧凑列表，仍保留点击转发与已创建状态', () => {
    const onOpen = vi.fn()
    const { host } = render(entries, ['极限'], onOpen, 'topo')
    const section = host.querySelector('.moji-learn-index--topo') as HTMLElement
    expect(section).not.toBeNull()
    expect(section.textContent).toContain('概念')
    expect(section.textContent).toContain('2')
    expect(section.querySelectorAll('button')).toHaveLength(2)
    expect(section.textContent).not.toContain('已创建')
    act(() => {
      ;(section.querySelectorAll('button')[1] as HTMLButtonElement).click()
    })
    expect(onOpen).toHaveBeenCalledWith(entries[1])
  })

  it('拓扑卡高度把列表行数算进去，空列表不额外占高', () => {
    expect(topoLearnListHeight(0)).toBe(0)
    expect(topoLearnListHeight(2)).toBe(63)
    expect(docCardHeight(true, 2)).toBe(docCardHeight(true, 0) + topoLearnListHeight(2) - 8)
    expect(docCardHeight(false, 2)).toBe(docCardHeight(false, 0))
  })
})
