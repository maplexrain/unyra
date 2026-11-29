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
    data: { teaching: '# ' + title, description: '', status: 'learning', annotations: [], origin: 'user' },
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
    expect(String(res.error)).toContain('没有 id 为「entry:」的节点')
    // 值通道：回执是纯 JSON，没有可调用的成员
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
      workspaceIo: { list: async () => ({ ok: true, entries: [] }), read: async () => ({ ok: true, content: '' }), write: async () => ({ ok: true }) },
      projectIo: { send: async () => ({ ok: true, op: 'list', path: '', entries: [] } as any) },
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

    // 直接传 raw UUID
    const res1 = await ui.point(docId)
    expect(res1.ok).toBe(true)
    expect(pointedTarget?.nodeId).toBe(docId)

    // 传带选项的字符串
    const res2 = await ui.point(docId, { line: 2 })
    expect(res2.ok).toBe(true)
    expect(pointedTarget?.nodeId).toBe(docId)

    // 传对象写法
    const res3 = await ui.point({ path: docId, line: 1 })
    expect(res3.ok).toBe(true)
    expect(pointedTarget?.nodeId).toBe(docId)
  })

  it('5. resolveDoc 与 chip.build 支持处理形如 "文档/笔记" 的寻址路径，且返回 deliveryPath 与 nodeId', () => {
    const node = makeNode('doc-2', '力学基础', 'g5')
    const store: LearnStore = {
      ...makeGoal(emptyLearnStore(), 'g5', '物理', 'doc-2'),
      nodes: {
        [node.id]: node,
        'n-1': { id: 'n-1', goalId: 'g5', kind: 'note', title: '牛顿三定律笔记', createdAt: 1, updatedAt: 1, data: { content: '加速度与力成正比' } },
      },
      edges: [{ from: node.id, to: 'n-1', createdAt: 1 }],
    }
    const goalId = 'g5'

    const r = resolveDoc(store, { goalId, currentNodeId: node.id }, '力学基础/笔记/牛顿三定律笔记')
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value.node.title).toBe('力学基础')
      expect(r.value.kind).toBe('note')
      expect(r.value.note).toBe('牛顿三定律笔记')
    }

    // chip.build 测试
    const ops = createAgentOps({
      getLatest: () => store,
      set: () => {},
      goalId: () => goalId,
      nodeId: () => node.id,
      workspaceIo: { list: async () => ({ ok: true, entries: [] }), read: async () => ({ ok: true, content: '' }), write: async () => ({ ok: true }) },
      projectIo: { send: async () => ({ ok: true, op: 'list', path: '', entries: [] } as any) },
    })

    const builtNote = ops.chip!.build({
      type: 'note',
      path: '力学基础/笔记/牛顿三定律笔记',
    }) as { ok: boolean; nodeId?: string; deliveryPath?: string }
    expect(builtNote.ok).toBe(true)
    expect(builtNote.nodeId).toBe(node.id)
    expect(builtNote.deliveryPath).toBeTruthy()

    // 优先认 direct nodeId
    const builtDoc = ops.chip!.build({
      type: 'doc',
      nodeId: node.id,
    }) as { ok: boolean; nodeId?: string; deliveryPath?: string }
    expect(builtDoc.ok).toBe(true)
    expect(builtDoc.nodeId).toBe(node.id)
  })
})





