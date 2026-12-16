import { describe, expect, it } from 'vitest'
import { createAgentOps } from '../src/learn/agentOps'
import { emptyLearnStore } from '../src/learn/store/empty'
import { buildApi } from '../src/agent/sandbox/api'
import { createV4NodeHost } from '../src/learn/v4/nodeHost'
import { resolveDoc } from '../src/learn/paths'
import type { LearnStore } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'
import type { SandboxOptions } from '../src/agent/sandbox/types'

function makeGoal(store: LearnStore, id: string, title: string, rootNodeId: string | null = null): LearnStore {
  return {
    ...store,
    activeGoalId: id,
    goals: [...store.goals, { id, title, question: title, rootNodeId, createdAt: 1, updatedAt: 1 }],
  }
}

function makeNode(id: string, title: string, goalId: string): NodeRecord<'doc'> {
  return {
    id, goalId, kind: 'doc', title, createdAt: 1, updatedAt: 1,
    data: { teaching: '# ' + title, description: '', status: 'learning', annotationIds: [], origin: 'user' },
  }
}

describe('Agent 反馈优化与摩擦点消除测试', () => {
  it('1. 目标不再绑定根文档：首个 doc 也不会自动成为目标入口', () => {
    let store = makeGoal(emptyLearnStore(), 'g1', '新课题目标')
    const host = createV4NodeHost({ getLatest: () => store, set: (n) => { store = n }, goalId: () => 'g1' })
    const api = buildApi({ nodes: host } as unknown as SandboxOptions, []).api as unknown as { node: { list: () => any; create: (i: unknown) => any } }

    expect(api.node.list().count).toBe(0)
    const r = api.node.create({ kind: 'doc', title: '主讲义' })
    expect(r.ok).toBe(true)
    expect(api.node.list().nodes[0].isRoot).toBe(false)
    expect(store.goals[0].rootNodeId ?? null).toBeNull()
  })

  it('3. node.get 遇到不存在节点时回结构化错误（不再有对象门面，也没有 .help() / .content）', () => {
    let store = makeGoal(emptyLearnStore(), 'g3', '测试目标')

    const host = createV4NodeHost({
      getLatest: () => store,
      set: (next) => {
        store = next
      },
      goalId: () => 'g3',
    })

    const opts: Partial<SandboxOptions> = {
      nodes: host,
      resolveDoc: (p) => ({ ok: true as const, ref: { id: p || 'x', kind: 'teaching' as const, label: 'x', docLabel: 'x', title: 'x' } }),
      resolveNode: (p) => ({ ok: true as const, ref: { id: p || 'x', label: 'x', title: 'x' } }),
    }
    const { api } = buildApi(opts as SandboxOptions, [])

    const nodeApi = api.node as { get: (id: string) => Record<string, unknown> }
    const res = nodeApi.get('entry:')
    expect(res).toBeTruthy()
    expect(res.ok).toBe(false)
    expect(String(res.error)).toContain('No node with id "entry:"')
    // Value channel: the receipt is pure JSON with no callable members
    expect((res as { help?: unknown }).help).toBeUndefined()
    expect((res as { content?: unknown }).content).toBeUndefined()
  })

  it('4. ui.point 接收字符串参数（UUID、标题）时不丢失路径', async () => {
    const doc = makeNode('doc-1', '勾股定理', 'g4')
    let store: LearnStore = {
      ...makeGoal(emptyLearnStore(), 'g4', '几何', 'doc-1'),
      nodes: { [doc.id]: doc },
    }
    const goalId = 'g4'
    const docId = 'doc-1'

    const ops = createAgentOps({
      getLatest: () => store,
      set: (n) => {
        store = n
      },
      goalId: () => goalId,
      nodeId: () => docId,
    })

    let pointedTarget: any = null
    const sandboxOpts: Partial<SandboxOptions> = {
      ...ops,
      ui: {
        point: async (t) => {
          pointedTarget = t
          return { located: true }
        },
      },
    }
    const { api } = buildApi(sandboxOpts as SandboxOptions, [])

    const ui = api.ui as { point: (...args: any[]) => Promise<any> }

    // Pass the raw UUID directly
    const res1 = await ui.point(docId)
    expect(res1.ok).toBe(true)
    expect(pointedTarget?.nodeId).toBe(docId)

    // Pass a string with options
    const res2 = await ui.point(docId, { line: 2 })
    expect(res2.ok).toBe(true)
    expect(pointedTarget?.nodeId).toBe(docId)

    // Pass the object form
    const res3 = await ui.point({ path: docId, line: 1 })
    expect(res3.ok).toBe(true)
    expect(pointedTarget?.nodeId).toBe(docId)
  })

  it('5. resolveDoc 能解析目标下普通文档路径', () => {
    const node = makeNode('doc-2', '力学基础', 'g5')
    const store: LearnStore = {
      ...makeGoal(emptyLearnStore(), 'g5', '物理', 'doc-2'),
      nodes: { [node.id]: node },
      edges: [],
    }
    const r = resolveDoc(store, { goalId: 'g5', currentNodeId: node.id }, '力学基础')
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.node.title).toBe('力学基础')
      expect(r.value.kind).toBe('teaching')
    }
  })
})






