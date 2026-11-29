import { describe, expect, it } from 'vitest'
import { normalizeLearnStore } from '../src/learn/store/normalize'
import { emptyLearnStore } from '../src/learn/store/empty'
import { normalizeStructure } from '../src/learn/structure'
import { outlineUuid } from '../src/learn/outlineId'
import { deriveCanvas } from '../src/components/learn/structure/structureView'
import type { LearnStore } from '../src/learn/types'
import { docNode, noteNode } from './v4/storeFixture'

/* ---------- 夹具 ---------- */

function fixture(): LearnStore {
  const base = emptyLearnStore()
  const root = docNode('r', '微积分', 'g1', '# 微积分')
  return {
    ...base,
    goals: [{ id: 'g1', title: '微积分', rootNodeId: 'r', question: '学微积分', createdAt: 1, updatedAt: 1 }],
    nodes: {
      r: root,
      a: docNode('a', '极限', 'g1', '正文'),
      'o:r': { id: 'o:r', goalId: 'g1', kind: 'outline', title: '微积分大纲', createdAt: 1, updatedAt: 1, data: { intro: '', children: [{ key: 'jixian', title: '极限', summary: '' }] } },
      'note-uuid-1': noteNode('note-uuid-1', '错题本', '内容'),
      'sdoc-uuid-1': { id: 'sdoc-uuid-1', goalId: 'g1', kind: 'superdoc', title: '实验', createdAt: 1, updatedAt: 1, data: { html: '<p>x</p>' } },
    },
    edges: [
      { from: 'r', to: 'a', createdAt: 1 },
      { from: 'r', to: 'o:r', createdAt: 1 },
      { from: 'r', to: 'note-uuid-1', createdAt: 1 },
      { from: 'r', to: 'sdoc-uuid-1', createdAt: 1 },
    ],
  }
}
describe('落盘往返（v2）：坐标表原样进出，笔记与超级文档的 uuid 一起活着回来', () => {
  it('归一化往返不丢坐标：structure 位置与便条原样保留', () => {
    const store = fixture()
    const withStructure: LearnStore = {
      ...store,
      structure: { g1: { version: 2, positions: { r: { x: 10, y: 20, note: '便条' }, 'note-uuid-1': { x: 30, y: 40 } }, edgeStyle: 'curved' } },
    }
    const back = normalizeLearnStore(JSON.parse(JSON.stringify(withStructure)))
    expect(back?.structure?.g1.positions).toEqual({ r: { x: 10, y: 20, note: '便条' }, 'note-uuid-1': { x: 30, y: 40 } })
  })
  it('笔记与超级文档作为独立节点，id 与标题稳定', () => {
    const back = normalizeLearnStore(JSON.parse(JSON.stringify(fixture())))
    expect(back?.nodes['note-uuid-1']).toMatchObject({ id: 'note-uuid-1', kind: 'note', title: '错题本' })
    expect(back?.nodes['sdoc-uuid-1']).toMatchObject({ id: 'sdoc-uuid-1', kind: 'superdoc', title: '实验' })
  })
})
describe('实体先行（全图化定稿）：卡片的存在性一律由 store 派生', () => {
  it('实体长出来卡就在、连线跟着事实走；不需要任何「意图卡」与对账', () => {
    const store = fixture()
    const view = deriveCanvas(store, 'g1', undefined)
    // 树边 r→a 表达为「根的大纲 → 子文档」；挂件与大纲挂在归属文档下游
    const keys = view.edges.map((e) => `${e.from}>${e.to}`)
    expect(keys).toContain('r>a')
    expect(keys).toContain(`r>${outlineUuid('r')}`)
    expect(keys).toContain('r>note-uuid-1')
  })

  it('v1 存量（卡片表）读盘折成 v2 坐标表：d:/e: 剥前缀、o:/entry: 原样、n:/s: 放弃坐标', () => {
    const v1 = {
      version: 1,
      nodes: [
        { id: 'd:r', kind: 'doc', x: 1, y: 2, ref: 'r' },
        { id: 'o:r', kind: 'outline', x: 3, y: 4, ref: 'r' },
        { id: 'd:a', kind: 'doc', x: 5, y: 6, ref: 'a' },
        { id: 'n:r:错题本', kind: 'note', x: 7, y: 8, ref: 'r:错题本' },
      ],
      edges: [
        { from: 'o:r', to: 'd:a' },
        { from: 'd:r', to: 'n:r:错题本' },
      ],
      hidden: ['d:gone'],
    }
    const map = normalizeStructure(v1)
    expect(map.positions).toEqual({
      r: { x: 1, y: 2 },
      'o:r': { x: 3, y: 4 },
      a: { x: 5, y: 6 },
    })
    // 折算后的坐标接得上派生：同一份 store，卡片一个不落
    const view = deriveCanvas(fixture(), 'g1', map)
    expect(view.cards.map((c) => c.uuid)).toEqual(expect.arrayContaining(['r', 'a', outlineUuid('r'), 'note-uuid-1']))
  })
})



