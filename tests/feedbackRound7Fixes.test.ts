import { describe, expect, it } from 'vitest'
import { markWorkDeleted, markWorkWrite, markWorksUpdate, mergeWorks } from '../src/learn/store/staleGuard'
import { collectNodeWrite } from '../src/agent/work/nodeMutation'
import { createWorkHostApi } from '../src/agent/work/hostApi'
import { createChatOps } from '../src/learn/ops/chat'
import { builtinWorkflowsOfVoice } from '../src/agent/workflow/registry'
import { WORK_BASE_GUIDE } from '../src/learn/ai/workBase'
import { ROLE_WORK_GUIDE } from '../src/learn/ai/roleWorkGuide'
import { buildApi } from '../src/agent/sandbox/api'
import { emptyLearnStore } from '../src/learn/store/empty'
import { createV4NodeHost } from '../src/learn/v4/nodeHost'
import type { SandboxOptions } from '../src/agent/sandbox/types'
import type { LearnStore } from '../src/learn/types'
import type { ChannelMessage, Conversation, WorkSession } from '../src/agent/types'
import type { WorkNodeWrite } from '../src/agent/work/types'

function makeWork(overrides: Partial<WorkSession> = {}): WorkSession {
  return {
    id: 'w1',
    name: '高数学习路线规划',
    roleId: 'tutor',
    roleConversationId: 'c1',
    status: 'idle',
    runs: 0,
    createdAt: 1_000,
    lastActiveAt: 1_000,
    runtimeMs: 0,
    systemPrompt: '',
    messages: [],
    execTrace: [],
    ...overrides,
  }
}

describe('work 运行状态归并回归', () => {
  it('同一毫秒内 startLoop 的 running 补丁不被旧 idle 快照吞掉', () => {
    const idle = markWorkWrite(
      makeWork({
        lastActiveAt: 2_000,
        messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: '开始' }], ts: 2_000 }],
      }),
    )
    // Same lastActiveAt/messages/runs: score ties exactly, only the monotonic write stamp differs.
    const running = markWorkWrite({ ...idle, status: 'running', runningSince: 2_000 })
    const merged = mergeWorks({ sessions: [idle] }, { sessions: [running] }, undefined)
    expect(merged?.sessions[0].status).toBe('running')
    expect(merged?.sessions[0].runningSince).toBe(2_000)
  })

  it('tool 轨迹补丁比旧 running 快照新；旧 role 快照不能回退 running 状态', () => {
    const running = markWorkWrite(makeWork({ status: 'running', runningSince: 2_000, lastActiveAt: 2_000 }))
    const traced = markWorkWrite({
      ...running,
      execCount: 1,
      execTrace: [{ at: 2_100, title: 'choose_workflow', callId: 'call-1' }],
    })
    const fromTraced = mergeWorks({ sessions: [traced] }, { sessions: [running] }, undefined)
    expect(fromTraced?.sessions[0].execCount).toBe(1)
    expect(fromTraced?.sessions[0].execTrace[0].callId).toBe('call-1')
    expect(fromTraced?.sessions[0].status).toBe('running')

    // Stale role snapshot recorded before startLoop: even if its numeric score were higher, the
    // unmarked snapshot must not overwrite a work object written later by the manager.
    const stale = makeWork({ status: 'idle', lastActiveAt: 9_999, messages: [] })
    const fromStale = mergeWorks({ sessions: [running] }, { sessions: [stale] }, undefined)
    expect(fromStale?.sessions[0].status).toBe('running')
    expect(fromStale?.sessions[0].lastActiveAt).toBe(2_000)
  })

  it('manager 补丁经 markWorksUpdate 标记后，旧会话快照的迟到 persist 不覆盖 running 与 execTrace', () => {
    // Initial work ledger after work.create.
    const created = markWorkWrite(makeWork({ lastActiveAt: 1_100 }))
    // appendMessage in the same millisecond, then startLoop creates a new object (not stamped yet).
    const idleWithTask = { ...created, lastActiveAt: 1_500, messages: [{ id: 'm1', role: 'user' as const, parts: [], ts: 1_500 }] }
    const markedIdle = markWorksUpdate([created], [idleWithTask])
    const runningPatch = { ...markedIdle[0], status: 'running' as const, runningSince: 1_500 }
    const markedRunning = markWorksUpdate(markedIdle, [runningPatch])
    const ledger = { sessions: markedRunning }

    // An old role-stream snapshot still holds the pre-run idle object; persisting it must keep running.
    const staleRoleConv = { sessions: [created] }
    const kept = mergeWorks(ledger, staleRoleConv, undefined)
    expect(kept?.sessions[0].status).toBe('running')
    expect(kept?.sessions[0].runningSince).toBe(1_500)

    // A later tool-call patch has identical lastActiveAt and message count, yet must survive a merge.
    const withTrace = { ...kept!.sessions[0], execCount: 1, execTrace: [{ at: 1_600, title: 'choose_workflow', callId: 'c1' }] }
    const markedTrace = markWorksUpdate(kept!.sessions, [withTrace])
    const merged = mergeWorks({ sessions: markedTrace }, { sessions: kept!.sessions }, undefined)
    expect(merged?.sessions[0].execCount).toBe(1)
    expect(merged?.sessions[0].execTrace[0].title).toBe('choose_workflow')
  })

  it('已删除的 work 不会被迟到的旧会话快照复活', () => {
    const old = markWorkWrite(makeWork())
    markWorkDeleted('w1')
    expect(mergeWorks({ sessions: [] }, { sessions: [old] }, undefined)).toBeUndefined()

    // Re-creating the same id through an authoritative write clears the tombstone.
    const recreated = markWorkWrite(makeWork({ name: '重建' }))
    expect(mergeWorks({ sessions: [] }, { sessions: [recreated] }, undefined)?.sessions[0].name).toBe('重建')
  })
})

describe('交付账回执与提示词回归（16:45 反馈）', () => {
  it('collectNodeWrite 只记录成功的节点写入并保留创建/更新语义', () => {
    const ledger = new Map<string, WorkNodeWrite>()
    collectNodeWrite(ledger, 'node.create', { ok: true, id: 'doc-1', node: { id: 'doc-1', title: '高等数学学习路线' } })
    collectNodeWrite(ledger, 'node.update', { ok: true, node: { id: 'doc-1', title: '改名' } })
    collectNodeWrite(ledger, 'node.createMany', {
      ok: false,
      partial: true,
      nodes: [
        { id: 'src-1', title: '来源一', reused: false },
        { id: 'src-2', title: '旧来源', reused: true },
      ],
    })
    collectNodeWrite(ledger, 'node.update', { ok: false, error: 'boom' })
    collectNodeWrite(ledger, 'node.delete', { ok: true, deletedId: 'src-2' })
    expect(ledger.get('doc-1')).toEqual({ id: 'doc-1', action: 'created', title: '高等数学学习路线' })
    expect(ledger.get('src-1')).toEqual({ id: 'src-1', action: 'created', title: '来源一' })
    expect(ledger.get('src-2')).toEqual({ id: 'src-2', action: 'deleted', title: '旧来源' })
  })

  it('work 创建了 doc 节点却省略 delivery 时：回执 attached=false + missingNodeWrites + 明确警告；带上后警告消失', () => {
    let work = makeWork({ status: 'running' })
    const writes = new Map<string, WorkNodeWrite>()
    let resolveNodePath = false
    const api = createWorkHostApi('w1', {
      getWork: () => work,
      markDelivered: () => {},
      patch: (_id, fn) => {
        work = fn(work)
      },
      deliverToRole: () => {},
      nodeWrites: () => [...writes.values()],
      nodePath: (id) => (resolveNodePath ? `@docs/${id}` : undefined),
    })
    collectNodeWrite(writes, 'node.create', {
      ok: true,
      id: 'doc-1',
      node: { id: 'doc-1', title: '高等数学学习路线' },
    })
    const res = api.send({ text: '路线已经写好' }) as Record<string, any>
    expect(res.ok).toBe(true)
    expect(res.deliveryAccepted).toMatchObject({ attached: false, files: 0, sources: 0 })
    expect(res.deliveryAccepted.missingNodeWrites).toEqual([
      { id: 'doc-1', action: 'created', title: '高等数学学习路线' },
    ])
    expect(String(res.warnings?.join(' '))).toContain('Delivery ledger omitted node artifacts')

    resolveNodePath = true
    const res2 = api.send({
      text: '补上交付清单',
      delivery: {
        files: [{ path: '@docs/doc-1', action: 'created' }],
        sources: [{ title: '来源', url: 'https://example.com/a' }],
      },
    }) as Record<string, any>
    expect(res2.deliveryAccepted).toMatchObject({ attached: true, files: 1, sources: 1 })
    expect(res2.deliveryAccepted.missingNodeWrites).toBeUndefined()
    expect(res2.warnings).toBeUndefined()
  })

  it('chat.send 回显 deliveryAccepted；deliveryFrom 指向空账消息时给出 fromMissing 与警告', async () => {
    const appended: ChannelMessage[] = []
    const conv = { id: 'c1', messages: [], channels: [] } as unknown as Conversation
    const chat = createChatOps({
      roleId: 'tutor',
      roleName: '导师龟',
      conversationId: 'c1',
      goalId: 'g1',
      getConversation: () => conv,
      appendChannel: (_cid, msg) => appended.push(msg),
      userPeer: () => ({ kind: 'user', id: 'u1', name: '学习者' }),
      resolveRoleConversation: () => null,
      ensureRoleConversation: () => 'c2',
      roleNameOf: () => '助教',
      messageOf: () => null,
      deliveryOf: () => undefined,
      deliveryIds: () => ['msg-with-ledger'],
      resolveAttachments: () => ({}),
      sendToWork: () => ({ ok: true }),
      sendToGroup: () => ({ ok: true }),
    })
    const missing = (await chat.send({ channel: 'user', text: '讲完了', deliveryFrom: 'g-empty' })) as Record<string, any>
    expect(missing.ok).toBe(true)
    expect(missing.deliveryAccepted).toEqual({ attached: false, files: 0, sources: 0, fromMissing: true })
    expect(String(missing.warning)).toContain('carries no delivery ledger')
    expect(appended).toHaveLength(1)
  })

  it('node.list 行带 parentId；rootPolicy 明确 detached 在无根目标里是正常顶层节点', () => {
    const base = { ...emptyLearnStore(), activeGoalId: 'g1', goals: [{ id: 'g1', title: '高数', question: '高数', rootNodeId: null, createdAt: 1, updatedAt: 1 }] } as LearnStore
    let store = base
    const host = createV4NodeHost({
      getLatest: () => store,
      set: (next) => {
        store = next
      },
      goalId: () => 'g1',
    })
    const { api } = buildApi({ nodes: host } as unknown as SandboxOptions, [])
    const node = api.node as any
    const doc = node.create({ kind: 'doc', title: '路线', data: { teaching: '正文' } })
    const child = node.create({ kind: 'doc', title: '章节', parentId: doc.id })
    const list = node.list()
    expect(list.rootPolicy).toContain('detached=true')
    expect(list.rootPolicy).toContain('normal top-level node')
    expect(list.nodes.find((n: any) => n.id === doc.id)).toMatchObject({ parentId: null, parentIds: [], detached: true })
    expect(list.nodes.find((n: any) => n.id === child.id)).toMatchObject({ parentId: doc.id, parentIds: [doc.id] })
  })

  it('提示词要求：有节点/来源必须传 delivery；learning-path todo 写明 ledger；role 先查账再下结论', () => {
    expect(WORK_BASE_GUIDE).not.toContain('you may simply omit it')
    expect(WORK_BASE_GUIDE).toContain('MUST pass `delivery`')
    expect(WORK_BASE_GUIDE).toContain('deliveryAccepted')
    const path = builtinWorkflowsOfVoice('tutor').find((w) => w.id === 'learning-path')!
    expect(path.todoList.at(-1)).toContain('delivery: { files')
    expect(path.todoList.at(-1)).toContain('deliveryAccepted.attached')
    const teach = builtinWorkflowsOfVoice('tutor').find((w) => w.id === 'teach-doc')!
    expect(teach.todoList.at(-1)).toContain('delivery: { files')
    expect(ROLE_WORK_GUIDE).toContain('deliveryAccepted')
    expect(ROLE_WORK_GUIDE).toContain('detached:true')
  })
})