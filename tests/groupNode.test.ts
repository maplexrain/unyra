import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'
import { deriveCanvas } from '../src/components/learn/structure/structureView'
import { getV4Graph } from '../src/learn/v4/selectors'
import { addGroupMember } from '../src/learn/v4/ops'
import { canConnect } from '../src/learn/v4/graph'
import { groupCardHeight } from '../src/learn/v4/canvasMetrics'
import { GroupBody } from '../src/components/learn/structure/cards/GroupBody'

const now = 1
const docData = () => ({
  teaching: '',
  description: '',
  status: 'learning' as const,
  annotationIds: [],
  origin: 'user' as const,
})

function makeStore(): LearnStore {
  return {
    ...emptyLearnStore(),
    goals: [{ id: 'g1', title: '目标', rootNodeId: 'r', question: '', createdAt: now, updatedAt: now }],
    nodes: {
      r: { id: 'r', goalId: 'g1', kind: 'doc', title: '根文档', createdAt: now, updatedAt: now, data: docData() },
      a: { id: 'a', goalId: 'g1', kind: 'doc', title: '子文档', createdAt: now, updatedAt: now, data: docData() },
      note1: { id: 'note1', goalId: 'g1', kind: 'note', title: '笔记一', createdAt: now, updatedAt: now, data: { content: '' } },
      note2: { id: 'note2', goalId: 'g1', kind: 'note', title: '笔记二', createdAt: now, updatedAt: now, data: { content: '' } },
      note3: { id: 'note3', goalId: 'g1', kind: 'note', title: '笔记三', createdAt: now, updatedAt: now, data: { content: '' } },
      'o:r': { id: 'o:r', goalId: 'g1', kind: 'outline', title: '大纲', createdAt: now, updatedAt: now, data: { intro: '', children: [] } },
      group1: { id: 'group1', goalId: 'g1', kind: 'group', title: '归纳', createdAt: now, updatedAt: now, data: { memberIds: ['note1'] } },
    },
    edges: [
      { from: 'r', to: 'a', createdAt: now },
      { from: 'r', to: 'note1', createdAt: now },
      { from: 'r', to: 'note2', createdAt: now },
      { from: 'r', to: 'group1', createdAt: now },
      { from: 'note1', to: 'note3', createdAt: now },
      { from: 'r', to: 'o:r', createdAt: now },
    ],
  }
}

describe('归纳节点：只做渲染层收纳', () => {
  it('被内嵌节点不单独出卡，行里保存真实 uuid 引用', () => {
    const view = deriveCanvas(makeStore(), 'g1', undefined)
    const group = view.cards.find((c) => c.uuid === 'group1')!
    expect(group.kind).toBe('group')
    expect(group.members?.map((m) => m.uuid)).toEqual(['note1'])
    expect(group.members?.[0].title).toBe('笔记一')
    // 成员卡本身不出现，但组卡还在
    expect(view.cards.some((c) => c.uuid === 'note1')).toBe(false)
    expect(view.cards.some((c) => c.uuid === 'note2')).toBe(true)
    expect(view.cards.some((c) => c.uuid === 'note3')).toBe(true)
  })

  it('成员的出边从归纳卡对应行画出（via 记住真实起点），入边折叠到组卡', () => {
    const view = deriveCanvas(makeStore(), 'g1', undefined)
    const out = view.edges.find((e) => e.to === 'note3')!
    expect(out).toMatchObject({ from: 'group1', via: 'note1' })
    // r → note1 是成员的入边：组卡已经有 r → group1，不再重复画一条进成员卡
    expect(view.edges.some((e) => e.from === 'r' && e.to === 'note1')).toBe(false)
    expect(view.edges.some((e) => e.from === 'r' && e.to === 'group1')).toBe(true)
  })

  it('归纳卡高度按合法成员行数长高', () => {
    const store = makeStore()
    store.nodes.group1 = { ...store.nodes.group1, data: { memberIds: ['note1', 'a'] } } as never
    const card = deriveCanvas(store, 'g1', undefined).cards.find((c) => c.uuid === 'group1')!
    expect(card.members).toHaveLength(2)
    expect(groupCardHeight(2)).toBeGreaterThan(groupCardHeight(1))
  })

  it('归纳列表按名称→类型→创建时间排序，文件成员带文件名给图标与后缀', () => {
    const store = makeStore()
    store.nodes.note1 = { ...store.nodes.note1, title: 'Beta', createdAt: 20 }
    store.nodes.note2 = { ...store.nodes.note2, title: 'Alpha', createdAt: 30 }
    store.nodes.f1 = {
      id: 'f1',
      goalId: 'g1',
      kind: 'file',
      title: 'Lecture',
      createdAt: 10,
      updatedAt: 10,
      data: { fileKind: 'local', url: '@files/课程/Lecture.pptx' },
    } as never
    store.nodes.group1 = {
      ...store.nodes.group1,
      data: { memberIds: ['note1', 'f1', 'note2'] },
    } as never
    const card = deriveCanvas(store, 'g1', undefined).cards.find((c) => c.uuid === 'group1')!
    expect(card.members?.map((m) => m.title)).toEqual(['Alpha', 'Beta', 'Lecture'])
    expect(card.members?.find((m) => m.uuid === 'f1')?.fileUrl).toBe('@files/课程/Lecture.pptx')
  })

  it('卡面每行是一个真实节点的下游接入点，不是归归纳节点自己的出线', () => {
    const card = deriveCanvas(makeStore(), 'g1', undefined).cards.find((c) => c.uuid === 'group1')!
    const html = renderToStaticMarkup(React.createElement(GroupBody, { card, onRemoveFromGroup: () => {} }))
    expect(html).toContain('data-group-member="note1"')
    expect(html).toContain('data-group-member-dot="note1"')
    expect(html).toContain('data-group-member-dot-parent="group1"')
    // 行尾圆点同时是测量锚（data-slot-dot），canvasPointer 里 group-dot 优先接管
    expect(html).toContain('data-slot-dot="note1"')
    expect(html).toContain('aria-label="从归纳卡移除 笔记一"')
  })
})

describe('addGroupMember：同父级才收', () => {
  it('同父级直接收，重复收是幂等', () => {
    const state = getV4Graph(makeStore())
    const r = addGroupMember(state, 'group1', 'note2')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect((r.state.nodes.group1.data as { memberIds: string[] }).memberIds).toEqual(['note1', 'note2'])
    const again = addGroupMember(r.state, 'group1', 'note2')
    expect(again.ok).toBe(true)
    if (again.ok) expect((again.state.nodes.group1.data as { memberIds: string[] }).memberIds).toEqual(['note1', 'note2'])
  })

  it('父级不同拒绝，不偷偷搬家', () => {
    const state = getV4Graph(makeStore())
    const r = addGroupMember(state, 'group1', 'note3')
    expect(r).toEqual({ ok: false, error: expect.stringContaining('父级不同') })
  })

  it('大纲节点与目标根节点不能收', () => {
    const state = getV4Graph(makeStore())
    expect(addGroupMember(state, 'group1', 'o:r').ok).toBe(false)
    const root = addGroupMember(state, 'group1', 'r')
    expect(root.ok).toBe(false)
  })

  it('归纳节点本身不能当连线端点，但可以有父级', () => {
    const state = getV4Graph(makeStore())
    expect(canConnect(state, 'group1', 'a').ok).toBe(false)
    const freeGroup = {
      ...state,
      nodes: {
        ...state.nodes,
        group2: { ...state.nodes.group1, id: 'group2', data: { memberIds: [] } },
      },
    }
    expect(canConnect(freeGroup, 'r', 'group2').ok).toBe(true)
  })
})
