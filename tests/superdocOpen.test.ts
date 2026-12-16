/**
 * Regression case for "superdoc cannot be opened".
 *
 * Real incident: the tutor delivered an interactive HTML; the delivery record wrote the **superdoc's own uuid**
 *  (`files: [{ path: '<sd uuid>', nodeId: '<sd uuid>' }]`). The superdoc is no longer
 * a standalone `kind:'superdoc'` node; it is a `.html` file node in files with `viewer:'superdoc'`
 * — code that only recognized the old form could not identify it, falling through to "plain node document",
 * and opening it showed a **blank teaching document**: it looked like it would not open.
 *
 * Three things are pinned down:
 * 1. The delivery record (uuid / title path) recognizes the superdoc; the payload carries the host nodeId + title;
 * 2. Regardless of whether the registered chip type is doc or super, **what opens is decided by the node's own form**
 *    (one rule in learn/nodeTab); historical records open even without migration;
 * 3. Legacy `kind:'superdoc'` nodes still open (pre-migration data must not break due to generalization).
 */
// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'

import type { LearnStore } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'
import { emptyLearnStore } from '../src/learn/store/empty'
import { setLiveLearnStore } from '../src/learn/store/live'
import { chipResolveProblem, tabRefFromChip } from '../src/learn/chipRef'
import { tabRefForNode } from '../src/learn/nodeTab'
import { deliveryChipOf } from '../src/components/agent/panel/deliveryChip'
import { refreshStorageRoot, setUserScope } from '../src/lib/storage'

const SD_TITLE = '函数与初等运算：输入边界实验室'
const SD_ID = 'fc78c3ab-278b-4400-a504-a48d919a00ad'
const HOST_ID = 'f3d2d021-0c04-4dec-bea8-72c376c7a218'

function fixtureStore(): LearnStore {
  const now = 0
  const doc = (id: string, title: string): NodeRecord<'doc'> => ({
    id,
    title,
    goalId: 'gA',
    kind: 'doc',
    createdAt: now,
    updatedAt: now,
    data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' },
  })
  const superFile: NodeRecord<'file'> = {
    id: SD_ID,
    title: SD_TITLE,
    goalId: 'gA',
    kind: 'file',
    createdAt: now,
    updatedAt: now,
    data: {
      fileKind: 'local',
      url: `@files/${SD_TITLE}.html`,
      viewer: 'superdoc',
      pathBound: true,
    },
  }
  // Pre-migration legacy superdoc: no file, body attached directly to the node
  const legacySuper: NodeRecord<'superdoc'> = {
    id: 'legacy-sd',
    title: '老实验',
    goalId: 'gA',
    kind: 'superdoc',
    createdAt: now,
    updatedAt: now,
    data: { html: '<html><body>老实验</body></html>' },
  }
  const nodes: Record<string, NodeRecord> = {}
  for (const n of [doc('rootA', '高等数学'), doc(HOST_ID, '函数与初等运算'), superFile, legacySuper]) nodes[n.id] = n
  return {
    ...emptyLearnStore(),
    nodes,
    edges: [
      { from: 'rootA', to: HOST_ID, createdAt: now },
      { from: HOST_ID, to: SD_ID, createdAt: now },
      { from: HOST_ID, to: 'legacy-sd', createdAt: now },
    ],
    goals: [{ id: 'gA', title: '高等数学', rootNodeId: 'rootA', question: '高等数学', createdAt: now, updatedAt: now }],
    activeGoalId: 'gA',
    activeNodeId: HOST_ID,
  }
}

const store = fixtureStore()

afterEach(() => setLiveLearnStore(null))

describe('超级文档能打开 (superdoc opens)', () => {
  it('节点形态 → 页签形态：文档开教学、超级文档（两种形态）开 super', () => {
    expect(tabRefForNode(store, store.nodes[HOST_ID])).toEqual({ kind: 'teach', nodeId: HOST_ID })
    expect(tabRefForNode(store, store.nodes[SD_ID])).toEqual({ kind: 'super', nodeId: SD_ID })
    expect(tabRefForNode(store, store.nodes['legacy-sd'])).toEqual({ kind: 'super', nodeId: 'legacy-sd' })
  })

  it('交付账只写超级文档 uuid：认出它是超级文档，payload 带宿主与标题', () => {
    setLiveLearnStore(store)
    const chip = deliveryChipOf({ path: SD_ID, nodeId: SD_ID, action: 'updated' })
    expect(chip).toEqual({ type: 'super', nodeId: HOST_ID, name: SD_TITLE, goalId: 'gA' })
    expect(chip && chipResolveProblem(store, chip)).toBeNull()
    expect(chip && tabRefFromChip(store, chip)).toEqual({ kind: 'super', nodeId: SD_ID })
  })

  it('交付账按标题路径指到超级文档：同样开 super', () => {
    setLiveLearnStore(store)
    const chip = deliveryChipOf({ path: `高等数学/函数与初等运算/${SD_TITLE}`, action: 'updated' })
    expect(chip?.type).toBe('super')
    expect(chip && tabRefFromChip(store, chip)).toEqual({ kind: 'super', nodeId: SD_ID })
  })

  it('历史账把超级文档登记成 doc：仍按节点形态开 super，不再开空白教学文档', () => {
    // Chips already stored in old sessions look like this (the tutor only knew the node id, registered as a doc)
    expect(tabRefFromChip(store, { type: 'doc', nodeId: SD_ID })).toEqual({ kind: 'super', nodeId: SD_ID })
    // Real documents are unaffected
    expect(tabRefFromChip(store, { type: 'doc', nodeId: HOST_ID })).toEqual({ kind: 'teach', nodeId: HOST_ID })
  })

  it('宿主 + 名字的老写法：新旧两种超级文档都能按名字找到', () => {
    expect(tabRefFromChip(store, { type: 'super', nodeId: HOST_ID, name: SD_TITLE })).toEqual({
      kind: 'super',
      nodeId: SD_ID,
    })
    expect(tabRefFromChip(store, { type: 'super', nodeId: HOST_ID, name: '老实验' })).toEqual({
      kind: 'super',
      nodeId: 'legacy-sd',
    })
    // A wrong name means it genuinely does not exist — no empty tab opens
    expect(tabRefFromChip(store, { type: 'super', nodeId: HOST_ID, name: '不存在的实验' })).toBeNull()
  })

  it('超级文档自己当 nodeId 的 super chip（新写法）直接开它自己', () => {
    expect(tabRefFromChip(store, { type: 'super', nodeId: SD_ID })).toEqual({ kind: 'super', nodeId: SD_ID })
  })

  it('交付账写的是超级文档的源文件（@files/x.html）：开查看器，而不是把源码摊进编辑器', async () => {
    const win = globalThis as unknown as { mojiNative?: unknown }
    const prev = win.mojiNative
    win.mojiNative = { storage: { info: async () => ({ root: 'C:/data' }) } }
    setUserScope('u1')
    await refreshStorageRoot()
    setLiveLearnStore(store)
    try {
      const chip = deliveryChipOf({ path: `@files/${SD_TITLE}.html`, goalId: 'gA', action: 'updated' })
      expect(chip).toEqual({ type: 'super', nodeId: HOST_ID, name: SD_TITLE, goalId: 'gA' })
      expect(chip && tabRefFromChip(store, chip)).toEqual({ kind: 'super', nodeId: SD_ID })
    } finally {
      setUserScope(null)
      win.mojiNative = prev
    }
  })
})