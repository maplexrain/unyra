/**
 * 「超级文档点不开」的回归用例。
 *
 * 真实事故：导师交付一份可交互 HTML，交付账里写的是**超级文档自己的 uuid**
 * （`files: [{ path: '<sd uuid>', nodeId: '<sd uuid>' }]`）。超级文档现在不是
 * `kind:'superdoc'` 的独立节点，而是 files 里带 `viewer:'superdoc'` 的 `.html`
 * 文件节点——只认老形态的地方就认不出它，一路落到「普通节点文档」，
 * 点开是一张**空白教学文档**：看着像打不开。
 *
 * 钉三件事：
 * 1. 交付账（uuid / 标题路径）认出超级文档，payload 带宿主的 nodeId + 标题；
 * 2. 不管 chip 登记的 type 是 doc 还是 super，**打开什么由节点自己的形态决定**
 *    （learn/nodeTab 一份规则），历史账不迁移也能开；
 * 3. 老 `kind:'superdoc'` 节点继续能开（迁移前的数据不能因为泛化而坏掉）。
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
  // 迁移前的老形态超级文档：没有文件，正文直接挂在节点上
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
    // 老会话里已经存下的 chip 就是这样（导师只认得节点 id，按文档登记）
    expect(tabRefFromChip(store, { type: 'doc', nodeId: SD_ID })).toEqual({ kind: 'super', nodeId: SD_ID })
    // 真正的文档不受影响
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
    // 名字打错就是真的没有——不开空页签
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