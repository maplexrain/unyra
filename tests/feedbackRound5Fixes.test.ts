import { describe, expect, it } from 'vitest'
import { buildApi } from '../src/agent/sandbox/api'
import { componentExampleForDoc } from '../src/agent/sandbox/api/design'
import { withAskTiming } from '../src/agent/sandbox/askReceipt'
import { TMP_VALUE_MAX_CHARS } from '../src/lib/tmpStore'
import { emptyLearnStore } from '../src/learn/store/empty'
import { rebaseSyncedNode } from '../src/learn/ops/assemble'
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

function makeNodeApi(opts?: { dropWrites?: boolean }) {
  let store = goalStore()
  const frozen = store
  const host = createV4NodeHost({
    getLatest: () => (opts?.dropWrites ? frozen : store),
    set: (next) => {
      if (!opts?.dropWrites) store = next
    },
    goalId: () => 'g1',
  })
  const { api } = buildApi({ nodes: host } as unknown as SandboxOptions, [])
  return { api, node: api.node as any, store: () => store }
}

describe('流程反馈第 5 轮修复回归', () => {
  it('node 写入回执带 persisted:true，且节点真的读得回来', () => {
    const { node, store } = makeNodeApi()
    const created = node.create({ kind: 'doc', title: '路线' })
    expect(created).toMatchObject({ ok: true, persisted: true })
    expect(store().nodes[created.id]).toBeTruthy()

    const updated = node.update(created.id, { data: { teaching: '第一版' } })
    expect(updated).toMatchObject({ ok: true, persisted: true })

    const edited = node.edit(created.id, { replace: { find: '第一版', with: '第二版' } })
    expect(edited).toMatchObject({ ok: true, persisted: true, replaced: 1 })
    expect((store().nodes[created.id].data as { teaching: string }).teaching).toBe('第二版')
  })

  it('提交后读回不到写入时拒绝伪造成功回执', () => {
    const { node } = makeNodeApi({ dropWrites: true })
    const created = node.create({ kind: 'doc', title: '路线', data: { teaching: '正文' } })
    expect(created).toMatchObject({ ok: false, code: 'NODE_WRITE_LOST', persisted: false })
    expect(created.id).toBeTruthy()
    expect(created.error).toContain('did not persist after commit')

    const missing = node.get(created.id)
    expect(missing.ok).toBe(false)
    expect(missing.error).toContain('No node with id')
    expect(missing.error).toContain('earlier write did not persist')
  })

  it('design.component.get 的 example 自动包进 component 围栏且不重复包裹', () => {
    const { api } = makeNodeApi()
    const list = (api.design as any).component.list()
    expect(list.ok).toBe(true)
    const first = list.components[0]
    const got = (api.design as any).component.get({ id: first.id })
    expect(got.ok).toBe(true)
    expect(got.component.example.startsWith('```component\n')).toBe(true)
    expect(got.component.example.endsWith('\n```')).toBe(true)

    expect(componentExampleForDoc('<Notice>hi</Notice>')).toBe('```component\n<Notice>hi</Notice>\n```')
    const fenced = '```component\n<Notice>hi</Notice>\n```'
    expect(componentExampleForDoc(fenced)).toBe(fenced)
  })

  it('tmp.set 写后校验：成功带 persisted，超限/丢失分别返回明确错误码', () => {
    let persisted: Record<string, unknown> = {}
    let drop = false
    const { api } = buildApi(
      {
        tmp: () => ({
          nodeId: 'n1',
          entries: persisted as never,
          onChange: (next: Record<string, unknown>) => {
            if (!drop) persisted = next
          },
          read: () => persisted as never,
        }),
      } as unknown as SandboxOptions,
      [],
    )
    const tmp = api.tmp as any

    const ok = tmp.set({ key: 'small', value: { a: 1 } })
    expect(ok).toMatchObject({ ok: true, persisted: true, key: 'small' })

    const tooBig = tmp.set({ key: 'big', value: 'x'.repeat(TMP_VALUE_MAX_CHARS + 1) })
    expect(tooBig).toMatchObject({ ok: false, code: 'TMP_VALUE_TOO_LARGE', key: 'big' })
    expect(tooBig.error).toContain('api.files.write')

    drop = true
    const lost = tmp.set({ key: 'lost', value: 'payload' })
    expect(lost).toMatchObject({ ok: false, code: 'TMP_NOT_PERSISTED', key: 'lost' })
    expect(lost.error).toContain('api.files.write')
  })

  it('文件同步结果只回填目标节点，不覆盖并发写入的其他节点', () => {
    const base = goalStore()
    const fileNode = {
      id: 'f1',
      kind: 'file',
      title: 'Old',
      goalId: 'g1',
      tags: [],
      createdAt: 1,
      updatedAt: 1,
      data: { url: '@files/a.lesson.xml' },
    }
    const old = { ...base, nodes: { f1: fileNode } }
    const synced = { ...old, nodes: { f1: { ...fileNode, title: 'New', updatedAt: 2 } } }
    const latest = {
      ...old,
      nodes: {
        ...old.nodes,
        b1: { id: 'b1', kind: 'doc', title: '路线', goalId: 'g1', tags: [], createdAt: 1, updatedAt: 1, data: { teaching: 'x' } },
      },
    }
    const merged = rebaseSyncedNode(latest as unknown as LearnStore, synced as unknown as LearnStore, 'f1')
    expect(merged?.nodes.f1.title).toBe('New')
    expect((merged?.nodes.b1 as { title: string }).title).toBe('路线')
    expect(rebaseSyncedNode(old as unknown as LearnStore, synced as unknown as LearnStore, 'missing')).toBeNull()
  })

  it('ask 回执附带 askId、waitedMs 与 timeoutMs', () => {
    const timedOut = withAskTiming(
      { ok: false, timedOut: true, content: 'no answer', recommendedAction: 'proceed' },
      { askId: 'ask-1', openedAt: 1000, settledAt: 61000, deadline: 61000 },
    )
    expect(timedOut).toEqual({
      ok: false,
      timedOut: true,
      content: 'no answer',
      recommendedAction: 'proceed',
      askId: 'ask-1',
      waitedMs: 60000,
      timeoutMs: 60000,
    })
    const answered = withAskTiming(
      { ok: true, content: 'yes' },
      { askId: 'ask-2', openedAt: 5000, settledAt: 9000, deadline: 65000 },
    )
    expect(answered).toMatchObject({ ok: true, askId: 'ask-2', waitedMs: 4000, timeoutMs: 60000 })
  })
})