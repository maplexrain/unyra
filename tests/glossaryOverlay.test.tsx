// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import GlossaryOverlay from '../src/components/learn/workspace/GlossaryOverlay'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'

function store(): LearnStore {
  return {
    ...emptyLearnStore(),
    activeGoalId: 'g1',
    goals: [{ id: 'g1', title: '微积分', question: '微积分', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
    knowledge: {
      g1: [
        {
          id: 'k1',
          term: '极限',
          summary: '',
          createdAt: 1,
          annotation: { id: 'a1', term: '极限', body: '数列逼近的那个值', kind: 'understand' },
        },
      ],
    },
  }
}

describe('GlossaryOverlay（释义窗口）', () => {
  it('使用与拓扑图相同的 topo-overlay / topo-window 尺寸并渲染释义内容', () => {
    const s = store()
    const html = renderToStaticMarkup(
      <GlossaryOverlay
        goalId="g1"
        store={s}
        getLatest={() => s}
        set={() => {}}
        openTab={() => {}}
        onToast={() => {}}
        canvasChannel={{} as never}
        onClose={() => {}}
      />,
    )
    expect(html).toContain('data-floating-window="glossary"')
    expect(html).toContain('topo-overlay')
    expect(html).toContain('topo-window')
    expect(html).toContain('h-[85vh]')
    expect(html).toContain('w-[90vw]')
    expect(html).toContain('释义')
    expect(html).toContain('极限')
    expect(html).toContain('微积分')
  })
})
