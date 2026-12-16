// @vitest-environment happy-dom
/**
 * Topology document card: a concept list hangs below the summary; clicking hands "current document + concept + host" back to the host.
 * Card-height formula is tested elsewhere (learnConceptIndex.test.tsx); here only the card-face wiring is pinned down.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { setLocale } from '../src/i18n'
import { DocBody } from '../src/components/learn/structure/cards/DocBody'
import type { CardView } from '../src/components/learn/structure/structureView'
import type { LearnLinkEntry } from '../src/lib/nodeLink'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: ReturnType<typeof createRoot> | null = null

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
})

beforeAll(() => setLocale('zh'))

const learn: LearnLinkEntry[] = [
  { term: '极限', hint: '从数列到函数', at: '', count: 1 },
  { term: '导数', hint: '变化率', at: '第一章', count: 1 },
]

function render(cardLearn: LearnLinkEntry[] | undefined, onLearnConcept = vi.fn()) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const card = {
    uuid: 'doc-1',
    kind: 'doc',
    title: '学习路线',
    subtitle: '120 字',
    excerpt: '先看极限，再看导数。',
    ...(cardLearn ? { learn: cardLearn } : {}),
  } as CardView
  act(() => root!.render(createElement(DocBody, { card, knownConceptKeys: new Set<string>(), onLearnConcept })))
  return { host, onLearnConcept }
}

describe('拓扑文档卡概念列表', () => {
  it('正文摘要下方渲染紧凑列表', () => {
    const { host } = render(learn)
    expect(host.textContent).toContain('先看极限，再看导数。')
    expect(host.querySelector('.moji-learn-index--topo')).not.toBeNull()
    expect(host.querySelectorAll('.moji-learn-index--topo button')).toHaveLength(2)
  })

  it('点击固定用这张卡作为父节点，并带出 hint / at', () => {
    const { host, onLearnConcept } = render(learn)
    act(() => {
      ;(host.querySelectorAll('.moji-learn-index--topo button')[1] as HTMLButtonElement).click()
    })
    expect(onLearnConcept).toHaveBeenCalledWith('doc-1', '导数', '变化率', '第一章')
  })

  it('没有 learn 链接时不留列表区域', () => {
    const { host } = render(undefined)
    expect(host.querySelector('.moji-learn-index')).toBeNull()
  })
})
