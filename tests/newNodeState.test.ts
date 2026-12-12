/**
 * 新节点状态：创建时带 isNew，用户选中后只清标记、不改节点内容时间。
 * 旧数据没有这个字段，按「不是新节点」处理。
 */
import { describe, expect, it } from 'vitest'
import { createNode } from '../src/learn/v4/ops'
import { markNodeSeenInStore } from '../src/learn/v4/view'
import { hasNewNodes } from '../src/learn/v4/selectors'
import { normalizeLearnStore } from '../src/learn/store/normalize'
import { docNode, makeV4Store } from './v4/storeFixture'
import { sliceWithGoal } from './v4/helpers'

describe('新节点状态', () => {
  it('创建节点带 isNew，选中一次后清掉且不动 updatedAt', () => {
    const made = createNode(sliceWithGoal('g1'), {
      kind: 'doc',
      title: '刚创建的节点',
      goalId: 'g1',
      data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' },
    })
    expect(made.ok).toBe(true)
    if (!made.ok) return

    const store = makeV4Store(Object.values(made.state.nodes), made.state.goals, made.state.edges)
    const before = store.nodes[made.node.id]
    expect(before.isNew).toBe(true)
    expect(hasNewNodes(store, 'g1')).toBe(true)

    const next = markNodeSeenInStore(store, made.node.id)
    expect(next).not.toBe(store)
    expect(next.nodes[made.node.id].isNew).toBe(false)
    expect(next.nodes[made.node.id].updatedAt).toBe(before.updatedAt)
    expect(hasNewNodes(next, 'g1')).toBe(false)

    // 落盘再读回：新节点标记必须保留；清掉之后再读回就是普通旧节点
    const restored = normalizeLearnStore(JSON.parse(JSON.stringify(store)))
    expect(restored?.nodes[made.node.id]?.isNew).toBe(true)
    const restoredSeen = normalizeLearnStore(JSON.parse(JSON.stringify(next)))
    expect(restoredSeen?.nodes[made.node.id]?.isNew).toBeUndefined()

    // 已经看过之后重复选中：返回原 store，不制造无意义写入
    expect(markNodeSeenInStore(next, made.node.id)).toBe(next)
  })

  it('旧节点没有 isNew 字段，不会被当成新节点', () => {
    const store = makeV4Store([docNode('old', '旧节点')])
    expect(store.nodes.old.isNew).toBeUndefined()
    expect(hasNewNodes(store, 'g1')).toBe(false)
    expect(markNodeSeenInStore(store, 'old')).toBe(store)
  })
})

