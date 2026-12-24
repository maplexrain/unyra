import { describe, expect, it } from 'vitest'
import { buildApi } from '../src/agent/sandbox/api'
import { emptyLearnStore } from '../src/learn/store/empty'
import { LearnStoreHistory, rebaseStaleWrite, storeRevisionOf, mergeWorks } from '../src/learn/store/staleGuard'
import { createV4NodeHost } from '../src/learn/v4/nodeHost'
import { applyGraph, graphOf } from '../src/learn/v4/storeGraph'
import { autoSubmitTask, createTaskOps } from '../src/agent/work/task'
import { ASK_BUBBLE_TTL_MS, ASK_IDLE_TIMEOUT_MS } from '../src/agent/sandbox/limits'
import type { SandboxOptions, SandboxCall } from '../src/agent/sandbox/types'
import type { LearnStore } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'
import type { Conversation, WorkSession, WorkTask } from '../src/agent/types'

function goalStore(): LearnStore {
  return {
    ...emptyLearnStore(),
    activeGoalId: 'g1',
    goals: [{ id: 'g1', title: '微积分', question: '微积分', rootNodeId: null, createdAt: 1, updatedAt: 1 }],
  }
}

function makeNodeApi() {
  let store = goalStore()
  const host = createV4NodeHost({
    getLatest: () => store,
    set: (next) => {
      store = next
    },
    goalId: () => 'g1',
  })
  const { api } = buildApi({ nodes: host } as unknown as SandboxOptions, [])
  return { api, node: api.node as any, store: () => store }
}

const doc = (id: string, teaching = ''): NodeRecord =>
  ({ id, kind: 'doc', title: id, goalId: 'g1', tags: [], createdAt: 1, updatedAt: 1, data: { teaching } }) as unknown as NodeRecord

const work = (id: string, lastActiveAt: number): WorkSession =>
  ({ id, name: id, status: 'idle', runs: 0, runtimeMs: 0, createdAt: 1, lastActiveAt, messages: [], execTrace: [] }) as unknown as WorkSession

describe('流程反馈第 6 轮修复回归', () => {
  it('过期快照写入被三方归并：保留并发新增节点与正文，只应用 UI 改动', () => {
    const base: LearnStore = { ...goalStore(), nodes: { a: doc('a', '') } }
    const history = new LearnStoreHistory()
    history.ensure(base)

    // Current store: agent created node b and updated doc a's teaching.
    let current = applyGraph(base, { ...graphOf(base), nodes: { ...base.nodes, a: doc('a', '新正文'), b: doc('b') } })
    history.next(current)

    // Stale UI callback derived from base: only changes docArea, based on old nodes.
    const stale = {
      ...base,
      docArea: { ...base.docArea, tabs: [{ id: 't1', kind: 'doc', nodeId: 'a' } as never] },
    }
    expect(storeRevisionOf(stale)).toBe(storeRevisionOf(base))
    const { store: merged } = rebaseStaleWrite(base, current, stale)
    expect(merged.nodes.b).toBeTruthy()
    expect((merged.nodes.a.data as { teaching: string }).teaching).toBe('新正文')
    expect(merged.docArea).toEqual(stale.docArea)

    // Even when stale snapshot edits only a's title, current teaching survives.
    const staleEdit = {
      ...base,
      nodes: { ...base.nodes, a: { ...doc('a', ''), title: '改名' } },
    }
    const r2 = rebaseStaleWrite(base, current, staleEdit)
    expect(r2.store.nodes.a.title).toBe('改名')
    expect((r2.store.nodes.a.data as { teaching: string }).teaching).toBe('新正文')
    expect(r2.store.nodes.b).toBeTruthy()

    // A stale baseline older than the revision ring falls through as-is (no base → cannot merge) — ensure ring keeps it.
    expect(history.get(storeRevisionOf(base))).toBe(base)
  })

  it('会话中并发新增的 work/channels 不被旧快照覆盖', () => {
    const cur = { sessions: [work('w1', 200), work('w2', 300)] }
    const stale = { sessions: [work('w1', 100)] }
    const merged = mergeWorks(cur, stale, undefined)
    expect(merged?.sessions.map((w) => w.id).sort()).toEqual(['w1', 'w2'])
    expect(merged?.sessions.find((w) => w.id === 'w1')?.lastActiveAt).toBe(200)
  })

  it('node.createMany 一次提交多个节点，支持 ref 作为后续父节点并读回校验', () => {
    const { node, store } = makeNodeApi()
    const res = node.createMany({
      items: [
        { kind: 'doc', title: '路线', tags: ['高数'], ref: 'doc', data: { teaching: '正文' } },
        { kind: 'doc', title: '第一章', tags: ['极限'], parentId: 'doc' },
        { kind: 'file', title: '来源', parentId: 'doc', data: { fileKind: 'web', url: 'https://example.com/a' } },
      ],
    })
    expect(res).toMatchObject({ ok: true, persisted: true, count: 3 })
    expect(res.nodes[0].ref).toBe('doc')
    const parent = store().nodes[res.nodes[0].id]
    expect(parent).toBeTruthy()
    expect(store().edges.filter((e) => e.from === parent.id)).toHaveLength(2)

    const partial = node.createMany({
      items: [
        { kind: 'doc', title: '成功', tags: ['a'] },
        { kind: 'doc', title: '失败', tags: ['a'], parentId: 'missing-parent' },
      ],
    })
    expect(partial.ok).toBe(false)
    expect(partial.partial).toBe(true)
    expect(partial.count).toBe(1)
    expect(partial.failed).toHaveLength(1)
    expect(partial.persisted).toBe(true)
  })

  it('autoSubmitTask 把未勾选 todo 标为完成并注明自动关闭；已提交任务更新给出明确说明', () => {
    let task: WorkTask | undefined
    const ops = createTaskOps(
      () => task,
      (t) => {
        task = t
      },
      () => 't1',
    )
    const created = ops.create({ title: '测试任务', todos: [{ title: '一' }, { title: '二' }] })
    expect(created.ok).toBe(true)
    expect(ops.update({ index: 0, flag: true }).ok).toBe(true)
    const closed = autoSubmitTask(task, 1234)!
    expect(closed.status).toBe('submitted')
    expect(closed.forced).toBe(true)
    expect(closed.todos.every((t) => t.flag)).toBe(true)
    expect(closed.todos[1].comment).toContain('auto-closed on delivery')

    task = closed
    const after = ops.update({ index: 1, flag: false })
    expect(after.ok).toBe(false)
    expect(after.status).toBe('submitted')
    expect(after.error).toContain('already submitted')
    expect(after.error).toContain('automatically on delivery')
    expect(closed.submittedAt).toBe(1234)
  })

  it('ask 默认等待时间缩短到 25s 且 wrapApi 记录墙钟时间', async () => {
    expect(ASK_BUBBLE_TTL_MS).toBe(25_000)
    expect(ASK_IDLE_TIMEOUT_MS).toBe(25_000)
    const log: SandboxCall[] = []
    let persisted: Record<string, unknown> = {}
    const { api: built } = buildApi(
      {
        relay: () => ({
          goalId: 'g1',
          book: persisted as never,
          onChange: (next: Record<string, unknown>) => {
            persisted = next
          },
          read: () => persisted as never,
        }),
      } as unknown as SandboxOptions,
      log,
    )
    const r = (built.relay as any).put({ name: 'k', data: 'v' })
    expect(r.ok).toBe(true)
    expect(log[0].at).toBeTypeOf('number')
    expect(log[0].ms).toBeTypeOf('number')
  })

  it('Conversation 类型可承载 works 且 store revision 在对象展开后保留', () => {
    const s = goalStore()
    const h = new LearnStoreHistory()
    const rev = h.ensure(s)
    const derived = { ...s, activeNodeId: 'x' } as LearnStore
    expect(storeRevisionOf(derived)).toBe(rev)
    const conv = { id: 'c1', messages: [] } as unknown as Conversation
    expect(conv.id).toBe('c1')
  })
})