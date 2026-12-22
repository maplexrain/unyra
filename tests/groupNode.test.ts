import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'
import { deriveCanvas } from '../src/components/learn/structure/structureView'
import { getV4Graph } from '../src/learn/v4/selectors'
import { addGroupMember, linkNodes, reorderGroupMember, unlinkNodes } from '../src/learn/v4/ops'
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

const fileData = (name: string) => ({ fileKind: 'local' as const, url: `@files/${name}`, pathBound: true })

function makeStore(): LearnStore {
  return {
    ...emptyLearnStore(),
    goals: [{ id: 'g1', title: '目标', rootNodeId: 'r', question: '', createdAt: now, updatedAt: now }],
    nodes: {
      r: { id: 'r', goalId: 'g1', kind: 'doc', title: '根文档', createdAt: now, updatedAt: now, data: docData() },
      a: { id: 'a', goalId: 'g1', kind: 'doc', title: '子文档', createdAt: now, updatedAt: now, data: docData() },
      note1: { id: 'note1', goalId: 'g1', kind: 'file', title: '笔记一', createdAt: now, updatedAt: now, data: fileData('笔记一.md') },
      note2: { id: 'note2', goalId: 'g1', kind: 'file', title: '笔记二', createdAt: now, updatedAt: now, data: fileData('笔记二.md') },
      note3: { id: 'note3', goalId: 'g1', kind: 'file', title: '笔记三', createdAt: now, updatedAt: now, data: fileData('笔记三.md') },
      group1: { id: 'group1', goalId: 'g1', kind: 'group', title: '归纳', createdAt: now, updatedAt: now, data: { memberIds: ['note1'] } },
    },
    edges: [
      { from: 'r', to: 'a', createdAt: now },
      { from: 'r', to: 'note1', createdAt: now },
      { from: 'r', to: 'note2', createdAt: now },
      { from: 'r', to: 'group1', createdAt: now },
      { from: 'note1', to: 'note3', createdAt: now },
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
    // The member card itself does not appear, but the group card stays
    expect(view.cards.some((c) => c.uuid === 'note1')).toBe(false)
    expect(view.cards.some((c) => c.uuid === 'note2')).toBe(true)
    expect(view.cards.some((c) => c.uuid === 'note3')).toBe(true)
  })

  it('成员的出边从归纳卡对应行画出（via 记住真实起点），入边折叠到组卡', () => {
    const view = deriveCanvas(makeStore(), 'g1', undefined)
    const out = view.edges.find((e) => e.to === 'note3')!
    expect(out).toMatchObject({ from: 'group1', via: 'note1' })
    // r → note1 is the member's inbound edge: the group card already has r → group1, so no second edge into the member card is drawn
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

  it('归纳列表按归纳先后顺序排序，文件成员带文件名给图标与后缀', () => {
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
    expect(card.members?.map((m) => m.title)).toEqual(['Beta', 'Lecture', 'Alpha'])
    expect(card.members?.find((m) => m.uuid === 'f1')?.fileUrl).toBe('@files/课程/Lecture.pptx')
  })

  it('归纳列表里的网页成员携带网址与网站图标，行与悬停提示都支持 favicon', () => {
    const store = makeStore()
    const icon = 'data:image/png;base64,iVBORw0KGgo='
    store.nodes.web1 = {
      id: 'web1',
      goalId: 'g1',
      kind: 'web',
      title: '网页一',
      createdAt: 5,
      updatedAt: 5,
      data: { url: 'https://example.test/a', icon },
    } as never
    store.nodes.web2 = {
      id: 'web2',
      goalId: 'g1',
      kind: 'web',
      title: '网页二',
      createdAt: 6,
      updatedAt: 6,
      data: { url: 'https://example.test/b' },
    } as never
    store.nodes.group1 = { ...store.nodes.group1, data: { memberIds: ['web1', 'web2'] } } as never
    const card = deriveCanvas(store, 'g1', undefined).cards.find((c) => c.uuid === 'group1')!
    expect(card.members?.find((m) => m.uuid === 'web1')?.web).toEqual({ url: 'https://example.test/a', icon })
    expect(card.members?.find((m) => m.uuid === 'web2')?.web).toEqual({ url: 'https://example.test/b' })
    const html = renderToStaticMarkup(React.createElement(GroupBody, { card }))
    expect(html.match(/data-site-favicon="1"/g)?.length).toBe(2) // row + hover tip of web1
    expect(html).toContain(`src="${icon}"`)
    // web2 has no cached icon yet: falls back to the hand-drawn default web glyph in both slots
    expect(html.match(/topo-group-kind/g)?.length).toBeGreaterThanOrEqual(4)
  })

  it('卡面每行是一个真实节点的下游接入点，不是归纳节点自己的出线', () => {
    const card = deriveCanvas(makeStore(), 'g1', undefined).cards.find((c) => c.uuid === 'group1')!
    const html = renderToStaticMarkup(React.createElement(GroupBody, { card, onRemoveFromGroup: () => {} }))
    expect(html).toContain('data-group-member="note1"')
    expect(html).toContain('data-group-member-dot="note1"')
    expect(html).toContain('data-group-member-dot-parent="group1"')
    // Members with children get a filled attachment dot
    expect(html).toContain('topo-group-dot is-filled')
    // Skeleton and type info of the row hover tip
    expect(html).toContain('topo-group-tip')
    expect(html).toContain('文件')
    // Tip default width = 4/5 of the doc card
    expect(html).toContain('width:192px')
    // The row-end dot is the measurement anchor; in canvasPointer the group-dot takes over first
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
    expect(r).toEqual({ ok: false, error: expect.stringContaining('different parents') })
  })

  it('目标根节点与归纳节点自己不能收', () => {
    const state = getV4Graph(makeStore())
    expect(addGroupMember(state, 'group1', 'group1').ok).toBe(false)
    const root = addGroupMember(state, 'group1', 'r')
    expect(root.ok).toBe(false)
  })

  it('归纳节点只能作为下游挂载，不能向下游出线', () => {
    const state = getV4Graph(makeStore())
    const withFree = {
      ...state,
      nodes: {
        ...state.nodes,
        free: { ...state.nodes.a, id: 'free', title: '游离文档' },
      },
    }
    expect(canConnect(withFree, 'group1', 'free').ok).toBe(false)
    const freeGroup = {
      ...withFree,
      nodes: {
        ...withFree.nodes,
        group2: { ...state.nodes.group1, id: 'group2', data: { memberIds: [] } },
      },
    }
    expect(canConnect(freeGroup, 'r', 'group2').ok).toBe(true)
  })
})

describe('reorderGroupMember：手动排序只动 memberIds', () => {
  it('把成员拖到指定下标，节点与边都不变', () => {
    const store = makeStore()
    store.nodes.group1 = { ...store.nodes.group1, data: { memberIds: ['note1', 'note2', 'note3'] } } as never
    const state = getV4Graph(store)
    const r = reorderGroupMember(state, 'group1', 'note3', 0)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect((r.state.nodes.group1.data as { memberIds: string[] }).memberIds).toEqual(['note3', 'note1', 'note2'])
    expect(r.state.edges).toEqual(state.edges)
  })

  it('下标越界夹到首尾，拖回原位是幂等', () => {
    const store = makeStore()
    store.nodes.group1 = { ...store.nodes.group1, data: { memberIds: ['note1', 'note2', 'note3'] } } as never
    const state = getV4Graph(store)
    const end = reorderGroupMember(state, 'group1', 'note1', 99)
    expect(end.ok).toBe(true)
    if (!end.ok) return
    expect((end.state.nodes.group1.data as { memberIds: string[] }).memberIds).toEqual(['note2', 'note3', 'note1'])
    const same = reorderGroupMember(state, 'group1', 'note2', 1)
    expect(same.ok).toBe(true)
    if (same.ok) expect(same.state).toBe(state)
  })

  it('不在归纳卡里的成员报错', () => {
    const state = getV4Graph(makeStore())
    expect(reorderGroupMember(state, 'group1', 'note2', 0)).toEqual({
      ok: false,
      error: expect.stringContaining('This node is not in this group card'),
    })
  })
})

describe('连到归纳卡：成员一起换父级', () => {
  it('父节点连到归纳卡时，所有成员都把该父节点绑定为父级', () => {
    const state = getV4Graph(makeStore())
    // First detach the group card from r (simulating a free-floating group card); member note1 stays under r
    const freeGroup = {
      ...state,
      edges: state.edges.filter((e) => !(e.from === 'r' && e.to === 'group1')),
    }
    const r = linkNodes(freeGroup, 'a', 'group1')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.state.edges.some((e) => e.from === 'a' && e.to === 'group1')).toBe(true)
    expect(r.state.edges.some((e) => e.from === 'a' && e.to === 'note1')).toBe(true)
    // The member's original upstream is replaced; it still has only one parent
    expect(r.state.edges.some((e) => e.from === 'r' && e.to === 'note1')).toBe(false)
    expect(r.state.edges.filter((e) => e.to === 'note1')).toHaveLength(1)
  })

  it('拆掉归纳卡的父边时，成员的同源父边一起摘掉', () => {
    const state = getV4Graph(makeStore())
    const freeGroup = {
      ...state,
      edges: state.edges.filter((e) => !(e.from === 'r' && e.to === 'group1')),
    }
    const linked = linkNodes(freeGroup, 'a', 'group1')
    expect(linked.ok).toBe(true)
    if (!linked.ok) return
    const unlinked = unlinkNodes(linked.state, 'a', 'group1')
    expect(unlinked.edges.some((e) => e.from === 'a' && e.to === 'group1')).toBe(false)
    expect(unlinked.edges.some((e) => e.from === 'a' && e.to === 'note1')).toBe(false)
  })
})
