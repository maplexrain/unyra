import { describe, expect, it } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'
import { outlineUuid } from '../src/learn/outlineId'
import { CARD_H, CARD_W, COL_GAP, emptyStructure } from '../src/learn/structure'
import { deriveCanvas, edgeElbow, edgePathD } from '../src/components/learn/structure/structureView'
import { replaceNodeAnnotations } from '../src/learn/knowledgeAnnotations'

function makeStore(): LearnStore {
  const now = 1
  const data = (text = '') => ({ teaching: text, description: '', status: 'learning' as const, annotationIds: [], origin: 'user' as const })
  return {
    ...emptyLearnStore(),
    goals: [{ id: 'g1', title: '微积分', rootNodeId: 'r', question: '学微积分', createdAt: now, updatedAt: now }],
    nodes: {
      r: { id: 'r', goalId: 'g1', kind: 'doc', title: '微积分', createdAt: now, updatedAt: now, data: data('# 微积分') },
      a: { id: 'a', goalId: 'g1', kind: 'doc', title: '极限', createdAt: 2, updatedAt: 2, data: data() },
      'o:r': { id: 'o:r', goalId: 'g1', kind: 'outline', title: '微积分大纲', createdAt: now, updatedAt: now, data: { intro: '', children: [{ key: 'jixian', title: '极限', summary: '' }] } },
      note1: { id: 'note1', goalId: 'g1', kind: 'note', title: '错题本', createdAt: now, updatedAt: now, data: { content: '第一题' } },
      sdoc1: { id: 'sdoc1', goalId: 'g1', kind: 'superdoc', title: '实验', createdAt: now, updatedAt: now, data: { html: '' } },
      exam1: { id: 'exam1', goalId: 'g1', kind: 'exam', title: '小测', createdAt: now, updatedAt: now, data: { examKind: 'quiz', level: 'easy', minutes: 0, questions: [], attempts: [] } },
    },
    edges: [
      { from: 'r', to: 'a', createdAt: now },
      { from: 'r', to: 'o:r', createdAt: now },
      { from: 'r', to: 'note1', createdAt: now },
      { from: 'r', to: 'sdoc1', createdAt: now },
      { from: 'a', to: 'exam1', createdAt: now },
    ],
  }
}

describe('deriveCanvas：卡片由 V4 节点表派生', () => {
  it('每份实体一张卡，uuid 就是节点 id', () => {
    const view = deriveCanvas(makeStore(), 'g1', undefined)
    const kinds = Object.fromEntries(view.cards.map((c) => [c.uuid, c.kind]))
    expect(kinds.r).toBe('doc')
    expect(kinds[outlineUuid('r')]).toBe('outline')
    expect(kinds[outlineUuid('a')]).toBeUndefined()
    expect(kinds.note1).toBe('note')
    expect(kinds.sdoc1).toBe('superdoc')
    expect(kinds.exam1).toBe('exam')
    expect(view.cards).toHaveLength(6)
  })

  it('空坐标表等价于没存过坐标', () => {
    const store = makeStore()
    expect(deriveCanvas(store, 'g1', emptyStructure()).cards).toEqual(deriveCanvas(store, 'g1', undefined).cards)
  })

  it('教学文档卡把知识库里的注解带给拓扑视图（供注解统计列表使用）', () => {
    const base = makeStore()
    const store = replaceNodeAnnotations(base, 'a', [
      { term: '极限', body: '', kind: 'note' },
      { term: 'ε-δ', body: '严格定义', kind: 'understand' },
    ])
    const card = deriveCanvas(store, 'g1', undefined).cards.find((c) => c.uuid === 'a')!
    expect(card.annotations?.map((a) => a.term)).toEqual(['极限', 'ε-δ'])
  })

  it('没有父边的节点也在画布上，且不凭空连线', () => {
    const store = makeStore()
    const free = { id: 'free-note', goalId: 'g1', kind: 'note' as const, title: '散记', createdAt: 1, updatedAt: 1, data: { content: '独立' } }
    const withFree = { ...store, nodes: { ...store.nodes, [free.id]: free } }
    const view = deriveCanvas(withFree, 'g1', undefined)
    expect(view.cards.find((c) => c.uuid === 'free-note')?.kind).toBe('note')
    expect(view.edges.some((e) => e.to === 'free-note')).toBe(false)
  })

  it('认领接口的文档卡：占位名用接口标题，断线回落自己的标题', () => {
    const store = makeStore()
    const free = { id: 'free1', goalId: 'g1', kind: 'doc' as const, title: '新文档', createdAt: 1, updatedAt: 1, data: { teaching: '', description: '', status: 'learning' as const, annotationIds: [], origin: 'user' as const } }
    const linked = { ...store, nodes: { ...store.nodes, [free.id]: free }, edges: [...store.edges, { from: 'r', to: 'free1', createdAt: 1, slot: 'jixian' }] }
    expect(deriveCanvas(linked, 'g1', undefined).cards.find((c) => c.uuid === 'free1')?.title).toBe('极限')
    // 派生边要带上 slot：连线锚点优先读它，首帧靠反查 childId 会落空
    expect(deriveCanvas(linked, 'g1', undefined).edges.find((e) => e.to === 'free1')?.slot).toBe('jixian')
    const severed = { ...linked, edges: linked.edges.filter((e) => e.to !== 'free1') }
    expect(deriveCanvas(severed, 'g1', undefined).cards.find((c) => c.uuid === 'free1')?.title).toBe('新文档')
  })
})

describe('连线几何（与画布共用一份口径）', () => {
  it('同高度的直线不绕弯', () => {
    expect(edgeElbow({ x: 0, y: 0 }, { x: 100, y: 0 })).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }])
  })

  it('折线按点列拼，曲线按贝塞尔拼', () => {
    expect(edgePathD([{ x: 0, y: 0 }, { x: 10, y: 10 }])).toBe('M0 0 L10 10')
    expect(edgePathD([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }, { x: 10, y: 10 }], 'curved')).toBe('M0 0 C10 0, 0 10, 10 10')
  })

  it('列距常量还在', () => {
    expect(COL_GAP).toBe(CARD_W + 112)
    expect(CARD_H).toBeGreaterThan(0)
  })
})

