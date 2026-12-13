/**
 * `unyra:learn?at=<标题>` 的宿主解析：at 指的是节点标题，不是节点 id。
 *
 * 这条链路曾经从 `node.data.key` 读，而 v4 的 key 在 `viewOf` 里由标题生成、位于顶层，
 * 于是所有 at 都静默失效并把新文档挂到当前文档下。这里同时覆盖命中、非 doc、缺失三种情况。
 */

import { describe, expect, it } from 'vitest'
import { alignConceptInStore } from '../src/learn/v4/storeOps'
import { resolveLearnHost } from '../src/components/learn/workspace/learnConceptAlign'
import { docNode, fileNode, goalRecord, makeV4Store } from './v4/storeFixture'

function storeWithTargets() {
  return makeV4Store(
    [docNode('d1', '根文档'), docNode('d2', '函数与极限'), fileNode('f1', '附件')],
    [goalRecord('g1', '目标', 'd1')],
  )
}

describe('unyra:learn 的 at 宿主解析', () => {
  it('按顶层 key 命中同目标下的 doc 节点', () => {
    const store = storeWithTargets()
    expect(resolveLearnHost(store, 'd1', '函数与极限')).toEqual({ hostId: 'd2', atMissed: null })
    // 标题里的空格会被 normalizeKey 抹平，AI 多写空格也能命中
    expect(resolveLearnHost(store, 'd1', ' 函数 与 极限 ')).toEqual({ hostId: 'd2', atMissed: null })
  })

  it('at 指向非 doc 节点时回落到当前文档并标记未命中', () => {
    const store = storeWithTargets()
    expect(resolveLearnHost(store, 'd1', '附件')).toEqual({ hostId: 'd1', atMissed: '附件' })
  })

  it('at 找不到时回落到当前文档并标记未命中', () => {
    const store = storeWithTargets()
    expect(resolveLearnHost(store, 'd1', '不存在的章节')).toEqual({ hostId: 'd1', atMissed: '不存在的章节' })
  })

  it('新建概念文档实际挂在 at 指定的宿主下，而不是当前文档下', () => {
    const store = storeWithTargets()
    const host = resolveLearnHost(store, 'd1', '函数与极限')
    expect(host.hostId).toBe('d2')

    const res = alignConceptInStore(store, host.hostId, '极限')
    expect(res.ok).toBe(true)
    if (!res.ok) return

    expect(res.createdDoc).toBe(true)
    expect(res.store.nodes[res.nodeId]?.title).toBe('极限')
    expect(res.store.edges.some((e) => e.from === 'd2' && e.to === res.nodeId)).toBe(true)
    expect(res.store.edges.some((e) => e.from === 'd1' && e.to === res.nodeId)).toBe(false)
  })
})
