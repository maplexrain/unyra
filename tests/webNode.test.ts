// Persistence rules for web nodes (kind:'web'): see learn/v4/kinds/web and learn/web/webNode
// —— what gets built is a web card (url binding is fixed once set); the tab attaches to
//    the card but its identity stays unchanged.
import { describe, expect, it } from 'vitest'
import { emptyDocs } from '../src/learn/groups'
import { makeWebNode } from '../src/learn/web/webNode'
import type { LearnStore, LearnTab } from '../src/learn/types'
import { createNodeInStore } from '../src/learn/v4/storeOps'
import { updateNodeInStore } from '../src/learn/v4/storeOps'
import { updateWebNode } from '../src/learn/v4/view'
import { docNode, goalRecord, makeV4Store } from './v4/storeFixture'

type WebRef = Extract<LearnTab['ref'], { kind: 'web' }>

function webTab(ref: Partial<WebRef> = {}): LearnTab {
  return {
    id: 'w:k1',
    ref: { kind: 'web', url: 'https://example.com/a', key: 'k1', ...ref },
    createdAt: 0,
  }
}

/** One goal + one root doc + this single web tab in the doc area */
function storeWith(tab: LearnTab, opts: { activeGoalId?: string | null } = {}): LearnStore {
  const base = makeV4Store([docNode('root', '根', 'g1')], [goalRecord('g1', '目标', 'root')])
  const docs = emptyDocs()
  return {
    ...base,
    activeGoalId: opts.activeGoalId === undefined ? 'g1' : opts.activeGoalId,
    docArea: { ...docs, groups: docs.groups.map((g) => ({ ...g, tabs: [tab], active: tab.id })) },
  }
}

const tabOf = (store: LearnStore, id = 'w:k1'): LearnTab | undefined =>
  store.docArea.groups.flatMap((g) => g.tabs).find((t) => t.id === id)

describe('网页页签 → 节点', () => {
  it('建一张网页卡，挂在目标根节点下，并把页签接到卡上（页签身份不变）', () => {
    const store = storeWith(webTab())
    const r = makeWebNode(store, { tab: { id: 'w:k1', ref: webTab().ref as WebRef }, title: '示例文章' })
    expect(r.ok).toBe(true)
    if (!r.ok) return

    expect(r.created).toBe(true)
    expect(r.goalId).toBe('g1')
    const node = r.store.nodes[r.nodeId]
    expect(node.kind).toBe('web')
    expect(node.goalId).toBe('g1')
    expect(node.title).toBe('示例文章')
    expect(node.data).toMatchObject({ url: 'https://example.com/a' })
    // It has a position in the tree, so canvas auto-layout has an anchor
    expect(r.store.edges.some((e) => e.from === 'root' && e.to === r.nodeId)).toBe(true)

    const tab = tabOf(r.store)
    expect(tab?.id).toBe('w:k1') // Not rewritten to w:fn:<id>: webMeta and the keep-alive slot are unaffected
    expect(tab?.ref.kind === 'web' ? tab.ref.cacheNodeId : undefined).toBe(r.nodeId)
    expect(tab?.ref.kind === 'web' ? tab.ref.fileNodeId : undefined).toBeUndefined()
  })

  it('同一页签再点一次不会长出第二张卡', () => {
    const store = storeWith(webTab())
    const first = makeWebNode(store, { tab: { id: 'w:k1', ref: webTab().ref as WebRef }, title: '示例文章' })
    expect(first.ok).toBe(true)
    if (!first.ok) return

    const again = makeWebNode(first.store, { tab: { id: 'w:k1', ref: webTab().ref as WebRef }, title: '示例文章' })
    expect(again.ok).toBe(true)
    if (!again.ok) return
    expect(again.created).toBe(false)
    expect(again.nodeId).toBe(first.nodeId)
    expect(Object.values(again.store.nodes).filter((n) => n.kind === 'web')).toHaveLength(1)
    // When the tab is already a node tab, nothing changes; return the original store (the host skips an unnecessary write accordingly)
    expect(again.store).toBe(first.store)
  })

  it('本来就是节点的那一页（fileNodeId）复用那张卡', () => {
    const store = storeWith(webTab({ fileNodeId: 'w1' }))
    const withNode: LearnStore = {
      ...store,
      nodes: {
        ...store.nodes,
        w1: {
          id: 'w1', goalId: 'g1', kind: 'web', title: '老卡', createdAt: 0, updatedAt: 0,
          data: { url: 'https://example.com/a' },
        },
      },
    }
    const r = makeWebNode(withNode, { tab: { id: 'w:k1', ref: webTab({ fileNodeId: 'w1' }).ref as WebRef }, title: '示例文章' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.created).toBe(false)
    expect(r.nodeId).toBe('w1')
  })

  it('没有归属目标、页签也没地址：都拒绝，并说清为什么', () => {
    const noGoal = storeWith(webTab(), { activeGoalId: null })
    const r1 = makeWebNode(noGoal, { tab: { id: 'w:k1', ref: webTab().ref as WebRef }, title: '示例文章' })
    expect(r1.ok).toBe(false)
    if (!r1.ok) expect(r1.error).toContain('study goal')

    const blank = storeWith(webTab({ url: '' }))
    const r2 = makeWebNode(blank, { tab: { id: 'w:k1', ref: webTab({ url: '' }).ref as WebRef }, title: '起始页' })
    expect(r2.ok).toBe(false)
  })
})

describe('网页节点：url 绑定后不可改，其余字段随页面长出来', () => {
  const seed = () => {
    const base = makeV4Store([docNode('root', '根', 'g1')], [goalRecord('g1', '目标', 'root')])
    const made = createNodeInStore(base, {
      kind: 'web',
      goalId: 'g1',
      title: '示例文章',
      parentId: 'root',
      data: { url: 'https://example.com/a' },
    })
    expect(made.ok).toBe(true)
    if (!made.ok) throw new Error(made.error)
    return { store: made.store, id: made.node.id }
  }

  it('改 url 被拒：换一页应该新建节点', () => {
    const { store, id } = seed()
    const r = updateNodeInStore(store, id, { data: { url: 'https://example.com/b' } } as never)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('cannot change')
  })

  it('标题 / logo / 截图 / 正文快照都能写进去', () => {
    const { store, id } = seed()
    const r = updateWebNode(store, id, {
      title: '真标题',
      icon: 'data:image/png;base64,AAA',
      shot: 'data:image/jpeg;base64,BBB',
      shotAt: 123,
      cachedContent: '正文',
      cachedAt: 456,
    })
    expect('error' in r).toBe(false)
    if ('error' in r) return
    const node = r.store.nodes[id]
    expect(node.title).toBe('真标题')
    expect(node.data).toMatchObject({
      url: 'https://example.com/a',
      icon: 'data:image/png;base64,AAA',
      shot: 'data:image/jpeg;base64,BBB',
      shotAt: 123,
      cachedContent: '正文',
      cachedAt: 456,
    })
  })

  it('updateWebNode 不认文件节点（不会把网页字段写串）', () => {
    const base = makeV4Store([docNode('root', '根', 'g1')], [goalRecord('g1', '目标', 'root')])
    const r = updateWebNode(base, 'root', { title: 'x' })
    expect('error' in r).toBe(true)
  })
})
