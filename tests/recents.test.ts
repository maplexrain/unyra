/**
 * Fetching and sorting for "recently opened" (the section in the left sidebar).
 *
 * Three things are worth pinning down:
 * 1. Nodes and local files are **mixed together** — this section exists precisely to ignore type (see learn/recents);
 * 2. Never-opened nodes do not enter the list: nodes the tutor created but the user never clicked are not "recently opened";
 * 3. The "inside what" column must disambiguate same-named entries; the full path is reserved for hover.
 */
import { describe, expect, it } from 'vitest'

import { makeV4Store } from './v4/storeFixture'
import { RECENT_LIMIT, recentOpens } from '../src/learn/recents'
import { forgetRecentNode } from '../src/learn/v4/view'
import type { LearnStore } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'

const at = (min: number): number => new Date(2026, 8, 20, 10, min).getTime()

function node(id: string, title: string, lastStudiedAt?: number): NodeRecord<'doc'> {
  return {
    id, goalId: 'g1', kind: 'doc', title, createdAt: 0, updatedAt: 0,
    data: {
      teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user',
      ...(lastStudiedAt ? { lastStudiedAt } : {}),
    },
  }
}

function store(over: Partial<LearnStore> = {}): LearnStore {
  return { ...makeV4Store([], [{ id: 'g1', title: '微积分', rootNodeId: 'root', question: '微积分', createdAt: 0, updatedAt: 0 }]), ...over }
}

const nodes = (...list: NodeRecord<'doc'>[]): LearnStore['nodes'] => Object.fromEntries(list.map((n) => [n.id, n]))
describe('最近打开', () => {
  it('节点与本地文件混排，按时间倒序', () => {
    const list = recentOpens(
      store({
        nodes: nodes(node('root', '微积分', at(0))),
        localFiles: [{ path: 'C:\\notes\\极限.md', name: '极限.md', openedAt: at(30) }],
      }),
    )
    expect(list.map((x) => x.kind)).toEqual(['local', 'node'])
    expect(list.map((x) => x.title)).toEqual(['极限.md', '微积分'])
  })

  it('从没打开过的节点不算「最近打开」', () => {
    const list = recentOpens(store({ nodes: nodes(node('root', '微积分'), node('n2', '导数', at(10))) }))
    expect(list.map((x) => x.title)).toEqual(['导数'])
  })

  it('最多留 RECENT_LIMIT 条', () => {
    const manyNodes = Array.from({ length: RECENT_LIMIT + 4 }, (_, i) => node('n' + i, '节点 ' + i, at(i)))
    expect(recentOpens(store({ nodes: nodes(...manyNodes) }))).toHaveLength(RECENT_LIMIT)
    // The kept entries are the most recent (the batch with the largest timestamps)
    expect(recentOpens(store({ nodes: nodes(...manyNodes) }))[0].title).toBe('节点 ' + (RECENT_LIMIT + 3))
  })

  it('「在什么里面」与悬停说明：同名条目靠它分辨', () => {
    const list = recentOpens(
      store({
        nodes: nodes(node('root', '微积分', at(0)), node('导数', '导数', at(5))),
        edges: [{ from: 'root', to: '导数', createdAt: 0 }],
        localFiles: [{ path: 'C:\\Users\\me\\notes\\导数.md', name: '导数.md', openedAt: at(6) }],
      }),
    )
    const byTitle = new Map(list.map((x) => [x.title, x]))
    expect(byTitle.get('导数')?.hint).toBe('微积分')
    expect(byTitle.get('导数')?.tip).toBe('微积分 / 导数')
    // The root node has no parent: that column is empty, hover shows only itself
    expect(byTitle.get('微积分')?.hint).toBe('')
    expect(byTitle.get('微积分')?.tip).toBe('微积分')
    // Local files: show the containing directory name; the full path goes in the tip
    expect(byTitle.get('导数.md')?.hint).toBe('notes')
    expect(byTitle.get('导数.md')?.tip).toBe('C:\\Users\\me\\notes\\导数.md')
  })

  it('节点带上掌握状态：列表里那枚圆点与节点树同一套写法', () => {
    const mastered = { ...node('n1', '导数', at(1)), data: { ...node('n1', '导数', at(1)).data, status: 'mastered' as const } }
    expect(recentOpens(store({ nodes: nodes(mastered) }))[0].status).toBe('mastered')
  })

  it('从最近打开移除节点只清最近时间，节点与正文都还在', () => {
    const before = store({
      nodes: nodes({ ...node('n1', '导数', at(3)), data: { ...node('n1', '导数', at(3)).data, teaching: '正文不能丢' } }),
    })
    expect(recentOpens(before).map((x) => x.title)).toEqual(['导数'])

    const after = forgetRecentNode(before, 'n1')
    expect(recentOpens(after)).toHaveLength(0)
    expect(after.nodes.n1?.title).toBe('导数')
    expect((after.nodes.n1 as NodeRecord<'doc'>).data.teaching).toBe('正文不能丢')
  })
})




