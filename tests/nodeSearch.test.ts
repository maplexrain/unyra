import { describe, expect, it } from 'vitest'
import { buildApi } from '../src/agent/sandbox/api'
import { emptyLearnStore } from '../src/learn/store/empty'
import { createV4NodeHost } from '../src/learn/v4/nodeHost'
import type { SandboxOptions } from '../src/agent/sandbox/types'
import type { LearnStore } from '../src/learn/types'

function goalStore(): LearnStore {
  return {
    ...emptyLearnStore(),
    activeGoalId: 'g1',
    goals: [{ id: 'g1', title: '微积分', question: '微积分', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
  }
}

function makeApi(initial: LearnStore) {
  let store = initial
  const host = createV4NodeHost({
    getLatest: () => store,
    set: (next) => {
      store = next
    },
    goalId: () => 'g1',
  })
  const { api } = buildApi({ nodes: host } as unknown as SandboxOptions, [])
  return {
    node: api.node as unknown as {
      list: () => any
      search: (pattern: unknown, opts?: unknown) => any
      create: (input: unknown) => any
      update: (id: string, patch: unknown) => any
      groupAdd: (groupId: string, memberId: string) => any
      groupRemove: (groupId: string, memberId: string) => any
    },
    store: () => store,
  }
}

describe('node tags 与 node.search', () => {
  it('create / list / update 都能带上 tags 数组，空数组可以清除', () => {
    const { node, store } = makeApi(goalStore())
    const created = node.create({
      kind: 'doc',
      title: '极限',
      tags: [' 数学 ', '数学', '待复习'],
      data: { teaching: 'ε-δ 语言' },
    })
    expect(created.ok).toBe(true)
    expect(created.node.tags).toEqual(['数学', '待复习'])
    expect(store().nodes[created.id].tags).toEqual(['数学', '待复习'])

    expect(node.list().nodes[0].tags).toEqual(['数学', '待复习'])

    const updated = node.update(created.id, { tags: ['核心'] })
    expect(updated.ok).toBe(true)
    expect(updated.node.tags).toEqual(['核心'])
    expect(node.list().nodes[0].tags).toEqual(['核心'])

    node.update(created.id, { tags: [] })
    expect(store().nodes[created.id].tags).toBeUndefined()
    expect(node.list().nodes[0].tags).toBeUndefined()
  })

  it('按标题、正文、tags 正则过滤，并给命中字段与片段', () => {
    const { node } = makeApi(goalStore())
    const doc = node.create({
      kind: 'doc',
      title: '极限与连续',
      tags: ['数学', '重点'],
      data: { teaching: '函数在一点连续的定义，以及求导前的准备。' },
    })
    node.create({
      kind: 'file',
      title: '导数笔记.md',
      tags: ['数学'],
      data: { fileKind: 'local', url: '@files/导数笔记.md', cachedContent: '求导法则：乘积法则与链式法则。' },
    })
    node.create({
      kind: 'file',
      title: '英语单词.md',
      tags: ['语言'],
      data: { fileKind: 'local', url: '@files/英语单词.md', cachedContent: 'derivative' },
    })

    const byTitle = node.search('极限')
    expect(byTitle.ok).toBe(true)
    expect(byTitle.count).toBe(1)
    expect(byTitle.nodes[0].id).toBe(doc.id)
    expect(byTitle.nodes[0].matchedFields).toEqual(['title'])

    const byContent = node.search('链式法则')
    expect(byContent.count).toBe(1)
    expect(byContent.nodes[0].matchedFields).toEqual(['content'])
    expect(byContent.nodes[0].snippet).toContain('链式法则')

    const byTag = node.search('^数学$')
    expect(byTag.count).toBe(2)
    expect(byTag.nodes.every((n: any) => n.matchedFields.includes('tags'))).toBe(true)

    const bySecondTag = node.search('^重点$')
    expect(bySecondTag.count).toBe(1)
    expect(bySecondTag.nodes[0].id).toBe(doc.id)

    const onlyFiles = node.search('法则', { kind: 'file' })
    expect(onlyFiles.count).toBe(1)
    expect(onlyFiles.nodes[0].kind).toBe('file')
  })

  it('非法正则回结构化错误；g / y 不参与状态化匹配', () => {
    const { node } = makeApi(goalStore())
    node.create({ kind: 'doc', title: '极限', data: { teaching: '正文' } })
    const bad = node.search('[')
    expect(bad.ok).toBe(false)
    expect(bad.error).toContain('Invalid regex')

    const all = node.search('极限', { flags: 'gi' })
    expect(all.ok).toBe(true)
    expect(all.flags).toBe('i')
    expect(all.count).toBe(1)
  })
})

describe('node.groupAdd：归纳节点收纳同父兄弟', () => {
  it('group 挂在父级下，成员仍是同父兄弟，成员原有父子边不变', () => {
    const { node, store } = makeApi(goalStore())
    const parent = node.create({ kind: 'doc', title: '父级', tags: ['父'], data: { teaching: '' } })
    const a = node.create({ kind: 'doc', title: '子 A', parentId: parent.id, tags: ['子'], data: { teaching: '' } })
    const b = node.create({ kind: 'doc', title: '子 B', parentId: parent.id, tags: ['子'], data: { teaching: '' } })
    const group = node.create({
      kind: 'group',
      title: '归纳',
      parentId: parent.id,
      tags: ['归纳'],
      data: { memberIds: [] },
    })
    expect(group.ok).toBe(true)

    expect(node.groupAdd(group.id, a.id).ok).toBe(true)
    expect(node.groupAdd(group.id, b.id).ok).toBe(true)
    const state = store()
    expect((state.nodes[group.id].data as { memberIds: string[] }).memberIds).toEqual([a.id, b.id])
    // The group and both members hang directly under the parent (siblings); members are not re-parented under the group
    const childIds = state.edges.filter((e) => e.from === parent.id).map((e) => e.to)
    expect(childIds).toEqual(expect.arrayContaining([group.id, a.id, b.id]))
    expect(state.edges.some((e) => e.from === group.id)).toBe(false)

    expect(node.groupRemove(group.id, a.id).ok).toBe(true)
    expect((store().nodes[group.id].data as { memberIds: string[] }).memberIds).toEqual([b.id])
    expect(store().edges.some((e) => e.from === parent.id && e.to === a.id)).toBe(true)
  })
})
