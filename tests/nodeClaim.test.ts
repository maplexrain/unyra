import { describe, expect, it } from 'vitest'
import { buildApi } from '../src/agent/sandbox/api'
import { emptyLearnStore } from '../src/learn/store/empty'
import { createV4NodeHost } from '../src/learn/v4/nodeHost'
import { normalizeLearnStore } from '../src/learn/store/normalize'
import type { SandboxOptions } from '../src/agent/sandbox/types'
import type { LearnStore } from '../src/learn/types'
import { systemClaimNodeInStore, type ClaimActor } from '../src/learn/v4/claims'

function goalStore(): LearnStore {
  return {
    ...emptyLearnStore(),
    activeGoalId: 'g1',
    goals: [{ id: 'g1', title: '微积分', question: '微积分', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
  }
}

function makeApi(initial: LearnStore) {
  let store = initial
  let actor: ClaimActor | null = null
  const host = createV4NodeHost({
    getLatest: () => store,
    set: (next) => {
      store = next
    },
    goalId: () => 'g1',
    actor: () => actor,
  })
  const { api } = buildApi({ nodes: host } as unknown as SandboxOptions, [])
  return {
    node: api.node as any,
    store: () => store,
    setActor: (next: ClaimActor | null) => {
      actor = next
    },
  }
}

describe('node claim', () => {
  it('写前必须认领；其他 agent 读写都被挡住；释放后恢复', () => {
    const { node, store, setActor } = makeApi(goalStore())
    const created = node.create({ kind: 'doc', title: '极限', data: { teaching: 'ε-δ 语言' } })
    expect(created.ok).toBe(true)
    expect(store().nodes[created.id].claim).toBeUndefined()

    setActor({ id: 'designer', name: '设计师' })
    const noClaim = node.update(created.id, { title: '未认领' })
    expect(noClaim.ok).toBe(false)
    expect(noClaim.error).toContain('api.node.claim')

    const claimed = node.claim(created.id)
    expect(claimed.ok).toBe(true)
    expect(claimed.claim).toMatchObject({ agentId: 'designer', agentName: '设计师', claimMode: 'agent' })
    expect(node.update(created.id, { title: '已认领' }).ok).toBe(true)

    setActor({ id: 'examiner', name: '出题人' })
    const denied = node.get(created.id)
    expect(denied).toMatchObject({ ok: false, code: 'NODE_CLAIMED' })
    expect(denied.claimedBy).toMatchObject({ claimMode: 'agent', claimedByCurrentWork: false })
    const blocked = node.update(created.id, { title: '抢写' })
    expect(blocked).toMatchObject({ ok: false, code: 'NODE_CLAIMED' })
    expect(blocked.error).toContain('设计师')
    expect(node.search('ε-δ').count).toBe(0)

    setActor({ id: 'designer', name: '设计师' })
    expect(node.release(created.id).ok).toBe(true)
    setActor({ id: 'examiner', name: '出题人' })
    expect(node.get(created.id).ok).toBe(true)
    expect(node.update(created.id, { title: '自由写' }).ok).toBe(false) // now unclaimed: must claim
  })

  it('父节点被其他 agent 认领时，不能在里面新建子节点', () => {
    const { node, setActor } = makeApi(goalStore())
    const parent = node.create({ kind: 'doc', title: '极限' })
    expect(parent.ok).toBe(true)

    setActor({ id: 'designer', name: '设计师' })
    expect(node.claim(parent.id).ok).toBe(true)

    setActor({ id: 'examiner', name: '出题人' })
    const child = node.create({ kind: 'doc', title: '子文档', parentId: parent.id })
    expect(child).toMatchObject({ ok: false, code: 'NODE_CLAIMED' })
    expect(child.error).toContain('设计师')
  })

  it('认领信息在重新加载后仍保留', () => {
    const { node, store, setActor } = makeApi(goalStore())
    const created = node.create({ kind: 'doc', title: '极限' })
    setActor({ id: 'designer', name: '设计师', avatarId: 'turtle-designer' })
    expect(node.claim(created.id).ok).toBe(true)

    const back = normalizeLearnStore(JSON.parse(JSON.stringify(store())))
    expect(back?.nodes[created.id].claim).toMatchObject({
      agentId: 'designer',
      agentName: '设计师',
      claimMode: 'agent',
      avatarId: 'turtle-designer',
    })
  })

  it('createMany 回执带 ids / nodes；release 接受数组一次放完（收尾不再一轮一个）', () => {
    const { node, store, setActor } = makeApi(goalStore())
    setActor({ id: 'designer', name: '设计师' })
    const many = node.createMany({
      items: [
        { kind: 'doc', title: '路线' },
        { kind: 'file', title: '教材', data: { fileKind: 'web', url: 'https://example.com/book' } },
        { kind: 'group', title: '参考资料' },
      ],
    })
    if (!many.ok) console.error('DEBUG-many', JSON.stringify(many))
    expect(many.ok).toBe(true)
    expect(many.ids).toHaveLength(3)
    expect(many.ids).toEqual(many.nodes.map((n: { id: string }) => n.id))
    // 每个新建节点都被本次 agent 认领
    for (const id of many.ids) expect(store().nodes[id].claim?.agentId).toBe('designer')

    const released = node.release(many.ids)
    expect(released).toMatchObject({ ok: true, releasedCount: 3 })
    expect(released.released).toEqual(many.ids)
    for (const id of many.ids) expect(store().nodes[id].claim).toBeUndefined()
  })

  it('数组释放部分失败时回 ok:false 并列出失败 id，成功项照旧释放', () => {
    const { node, store, setActor } = makeApi(goalStore())
    setActor({ id: 'designer', name: '设计师' })
    const a = node.create({ kind: 'doc', title: 'A' })
    const b = node.create({ kind: 'doc', title: 'B' })
    const res = node.release([a.id, 'missing-id', b.id])
    expect(res.ok).toBe(false)
    expect(res.released).toEqual([a.id, b.id])
    expect(res.failed).toEqual([{ id: 'missing-id', error: expect.stringContaining('No node with id') }])
    expect(store().nodes[a.id].claim).toBeUndefined()
    expect(store().nodes[b.id].claim).toBeUndefined()
  })

  it('系统派发预置 claim 标记为 system，当前执行者可写并识别归属', () => {
    const first = makeApi(goalStore())
    const created = first.node.create({ kind: 'doc', title: '函数与极限' })
    expect(created.ok).toBe(true)

    const claimed = systemClaimNodeInStore(first.store(), created.id, { id: 'tutor', name: '导师龟' })
    expect(claimed.ok).toBe(true)
    if (!claimed.ok) return
    expect(claimed.store.nodes[created.id].claim).toMatchObject({ agentId: 'tutor', claimMode: 'system' })

    const api = makeApi(claimed.store)
    api.setActor({ id: 'tutor', name: '导师龟' })
    const got = api.node.get(created.id)
    expect(got.ok).toBe(true)
    expect(got.claim).toMatchObject({
      agentId: 'tutor',
      agentName: '导师龟',
      claimMode: 'system',
      claimedByCurrentWork: true,
    })
    expect(api.node.update(created.id, { title: '函数与极限（已写）' }).ok).toBe(true)
  })
})