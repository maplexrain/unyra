/**
 * Regression case for the cleanup that closes superdoc tabs pointing to dead targets.
 *
 * Real incident (user clicked a superdoc node, the tab opened then immediately closed):
 * the cleanup only recognized the old `kind:'superdoc'` node shape, while superdocs
 * are now file cards of `kind:'file'` + `data.viewer:'superdoc'` — so a freshly opened
 * tab was treated by its own code as "document deleted" and closed right away, with
 * focus falling back to the tab on the left.
 *
 * The rule must share the same authority as opening (tabRefForNode in learn/nodeTab):
 * as long as the node still exists and can open a super tab, it must not be closed.
 */
// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'

import type { LearnStore } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'
import { emptyLearnStore } from '../src/learn/store/empty'
import { deadSuperTabIds } from '../src/learn/nodeTab'
import { makeTab } from '../src/learn/tabs'

const SD_ID = 'fc78c3ab-278b-4400-a504-a48d919a00ad'
const LEGACY_ID = 'legacy-sd'
const DOC_ID = 'f3d2d021-0c04-4dec-bea8-72c376c7a218'

function fileSuper(): NodeRecord<'file'> {
  return {
    id: SD_ID,
    title: '函数与初等运算：输入边界实验室',
    goalId: 'gA',
    kind: 'file',
    createdAt: 0,
    updatedAt: 0,
    data: { fileKind: 'local', url: '@files/函数与初等运算：输入边界实验室.html', viewer: 'superdoc', pathBound: true },
  }
}

function legacySuper(): NodeRecord<'superdoc'> {
  return {
    id: LEGACY_ID,
    title: '老实验',
    goalId: 'gA',
    kind: 'superdoc',
    createdAt: 0,
    updatedAt: 0,
    data: { html: '<html></html>' },
  }
}

function doc(): NodeRecord<'doc'> {
  return {
    id: DOC_ID,
    title: '函数与初等运算',
    goalId: 'gA',
    kind: 'doc',
    createdAt: 0,
    updatedAt: 0,
    data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' },
  }
}

function storeWith(nodes: NodeRecord[]): LearnStore {
  const map: Record<string, NodeRecord> = {}
  for (const n of nodes) map[n.id] = n
  return { ...emptyLearnStore(), nodes: map, goals: [], activeGoalId: 'gA', activeNodeId: DOC_ID }
}

function areaWith(superNodeIds: string[]): LearnStore['docArea'] {
  const tabs = superNodeIds.map((id) => makeTab({ kind: 'super', nodeId: id }, 0))
  const base = emptyLearnStore().docArea
  return {
    ...base,
    layout: { kind: 'group', group: 'g0' },
    focus: 'g0',
    groups: [{ id: 'g0', tabs, active: tabs.length ? tabs[0].id : null }],
  }
}

describe('死掉的超级文档页签清理 (dead super tabs)', () => {
  it('file + viewer:superdoc 的超级文档：页签不是死的（这次被误关的就是它）', () => {
    const store = storeWith([doc(), fileSuper()])
    expect(deadSuperTabIds(store, areaWith([SD_ID]))).toEqual([])
  })

  it('老 kind:superdoc 节点：同样不是死的', () => {
    const store = storeWith([doc(), legacySuper()])
    expect(deadSuperTabIds(store, areaWith([LEGACY_ID]))).toEqual([])
  })

  it('节点真的被删了：剪掉', () => {
    const store = storeWith([doc()])
    expect(deadSuperTabIds(store, areaWith([SD_ID]))).toEqual([`s:${SD_ID}`])
  })

  it('节点还在但已经开不出 super 页签（变成了普通文档）：剪掉', () => {
    const store = storeWith([{ ...doc(), id: SD_ID }])
    expect(deadSuperTabIds(store, areaWith([SD_ID]))).toEqual([`s:${SD_ID}`])
  })

  it('文件卡丢了 viewer（退回普通文件）：剪掉', () => {
    const node = fileSuper()
    const store = storeWith([doc(), { ...node, data: { ...node.data, viewer: undefined } } as NodeRecord])
    expect(deadSuperTabIds(store, areaWith([SD_ID]))).toEqual([`s:${SD_ID}`])
  })

  it('同一格里新旧两枚超级文档页签：一个都不剪', () => {
    const store = storeWith([doc(), fileSuper(), legacySuper()])
    expect(deadSuperTabIds(store, areaWith([SD_ID, LEGACY_ID]))).toEqual([])
  })
})