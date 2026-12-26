/**
 * End-to-end tests for the role-work layer: the fake stream drives work.create → work.send →
 * background execution → delivery back to the role.
 *
 * Pinned down: name validation and uniqueness, send starting a turn, auto delivery (when there is no
 * host.send), explicit host.send, status returning only the execute title, kill deletion, the works
 * ledger and delivery-channel hooks.
 */
import { describe, expect, it } from 'vitest'
import { createWorkManager, WORK_CONTEXT_LIMIT, type WorkManagerDeps } from '../src/agent/work/manager'
import type { ConversationMessage, MessageUsage, WorkSession } from '../src/agent/types'
import { conversationMessageById } from '../src/learn/roleWork/channels'
import type { SandboxOptions, SandboxRequest, SandboxReply } from '../src/agent/sandbox/types'
import type { DeliveryRecord } from '../src/agent/delivery'
import type { WorkCallResult } from '../src/agent/roleWork/types'
import { emptyLearnStore } from '../src/learn/store/empty'
import { workMemories } from '../src/learn/memory'
import type { ResolvedProvider } from '../src/ai/client'
import { AiRequestError } from '../src/ai/types'
import type { ChatMessage, StreamChatOptions, StreamChatResult } from '../src/ai/types'

const provider = { id: 't', label: 'T', baseUrl: 'http://localhost', apiKey: 'k' } as ResolvedProvider

interface Hop {
  content: string
  toolCalls?: Array<{ id: string; name: string; arguments: string }>
}

function scriptedStream(routes: Array<{ match: string; hops: Hop[] }>) {
  const requests: ChatMessage[][] = []
  const stream = async (opts: StreamChatOptions): Promise<StreamChatResult> => {
    requests.push(JSON.parse(JSON.stringify(opts.messages)))
    const lastUser = [...opts.messages].reverse().find((m) => m.role === 'user')
    const text = typeof lastUser?.content === 'string' ? lastUser.content : JSON.stringify(lastUser?.content ?? '')
    const route = routes.find((h) => text.includes(h.match))
    if (!route) throw new Error('没有匹配的剧本：' + text.slice(0, 80))
    const hop = route.hops.shift()
    if (!hop) throw new Error('剧本用完了：' + text.slice(0, 80))
    if (hop.content) opts.onDelta?.({ content: hop.content })
    return { content: hop.content, reasoning: '', toolCalls: hop.toolCalls ?? [], finishReason: 'stop' }
  }
  return { requests, stream }
}

function sandboxBase(calls: string[]): SandboxOptions {
  return {
    nodeId: () => null,
    resolveNode: () => ({ ok: false, message: '没有节点' }),
    resolveDoc: () => ({ ok: false, message: '没有文档' }),
    docOps: {} as never,
    nodeOps: {} as never,
    runSandbox: async (req: SandboxRequest): Promise<SandboxReply> => {
      const host = /host\.send\(([\s\S]*)\)/.exec(req.body)
      const memory = /memory\.create\(([\s\S]*)\)/.exec(req.body)
      const search = /web\.search\(([^)]*)\)/.exec(req.body)
      const wait = /api\.wait\(([^)]*)\)/.exec(req.body)
      const name = host ? 'host.send' : memory ? 'memory.create' : search ? 'web.search' : wait ? 'wait' : 'unknown'
      calls.push(name)
      try {
        return {
          ok: true,
          value: host
            ? await req.callApi('host.send', [{ text: '显式交付' }])
            : memory
              ? await req.callApi('memory.create', [{ type: 'work', content: 'work 记的' }])
              : search
                ? await req.callApi('web.search', [search[1]!.replace(/['"]/g, '')])
                : wait
                  ? await req.callApi('wait', [Number(wait[1])])
                  : null,
          ms: 1,
        }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  } as SandboxOptions
}

function makeManager(
  stream: WorkManagerDeps['stream'],
  calls: string[] = [],
  roleMessage: WorkManagerDeps['roleMessage'] = () => null,
  extra: Partial<WorkManagerDeps> = {},
  sandbox: (calls: string[]) => SandboxOptions = sandboxBase,
) {
  let works: WorkSession[] = []
  const deliveries: Array<{ text: string; auto?: boolean; delivery?: DeliveryRecord }> = []
  const outbound: string[] = []
  const manager = createWorkManager({
    roleId: 'tutor',
    roleConversationId: 'c1',
    getWorks: () => works,
    setWorks: (update) => {
      works = update(works)
    },
    buildSystem: () => 'WORK SYSTEM',
    roleMessage,
    appendOutbound: (_w, text) => outbound.push(text),
    deliverToRole: (_w, text, meta) =>
      deliveries.push({
        text,
        ...(meta.auto ? { auto: true } : {}),
        ...(meta.delivery ? { delivery: meta.delivery } : {}),
      }),
    stream,
    onEvent: () => {},
    onRunEnd: () => {},
    ...extra,
  })
  manager.setTurn({ sandbox: sandbox(calls), provider, model: 'test-model', contextWindow: 100_000 })
  return { manager, works: () => works, deliveries, outbound }
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0))

const usageAt = (contextTokens: number): MessageUsage => ({
  contextTokens,
  contextWindow: 200_000,
  totalTokens: contextTokens + 100,
  outputTokens: 100,
  cacheReadTokens: 0,
  cacheMissTokens: 0,
  estimated: false,
})

describe('work.create / list / kill', () => {
  it('创建时绑定 nodeId，list / status 能回读', async () => {
    const { manager } = makeManager(scriptedStream([]).stream)
    const created = manager.api.create({ name: '出卷', nodeId: 'node-10142dc2' }) as WorkCallResult
    expect(created.ok).toBe(true)
    const listed = manager.api.list() as Array<{ name: string; nodeId?: string }>
    expect(listed[0]).toMatchObject({ name: '出卷', nodeId: 'node-10142dc2' })
    expect(manager.api.status(created.id!) as { nodeId?: string }).toMatchObject({ nodeId: 'node-10142dc2' })
  })

  it('账本没有落库时不得假成功：create 回 WORK_CREATE_FAILED', async () => {
    let works: WorkSession[] = []
    const manager = createWorkManager({
      roleId: 'tutor',
      roleConversationId: 'missing-conversation',
      getWorks: () => works,
      // Simulate the silent no-op when persist cannot find the conversation: create still returned ok:true back then
      setWorks: () => {},
      buildSystem: () => 'WORK SYSTEM',
      roleMessage: () => null,
      appendOutbound: () => {},
      deliverToRole: () => {},
      onEvent: () => {},
      onRunEnd: () => {},
      stream: scriptedStream([]).stream,
    })
    manager.setTurn({ sandbox: sandboxBase([]), provider, model: 'test-model', contextWindow: 100_000 })
    const created = manager.api.create({ name: '出卷' })
    expect(created).toMatchObject({ ok: false, code: 'WORK_CREATE_FAILED' })
    expect(manager.api.list()).toEqual([])
  })

  it('名称校验、重名拒绝、缺省 work-N、kill 删除', async () => {
    const { manager, works } = makeManager(scriptedStream([]).stream)
    expect(await manager.api.create({ name: 'bad/name' })).toMatchObject({ ok: false })
    const a = await manager.api.create()
    expect(a.ok).toBe(true)
    expect((await manager.api.list()).map((w) => w.name)).toEqual(['work-1'])
    expect(await manager.api.create({ name: 'work-1' })).toMatchObject({ ok: false })
    const b = await manager.api.create({ name: '调研-1' })
    expect(b.ok).toBe(true)
    expect(works()).toHaveLength(2)
    expect(await manager.api.kill('missing')).toMatchObject({ ok: false })
    // Display names are no longer addressable: status / kill passing a name never resolves
    expect(await manager.api.kill('调研-1')).toMatchObject({ ok: false })
    expect(manager.api.status('调研-1')).toMatchObject({ error: expect.stringContaining('No work with id') })
    expect(await manager.api.kill(b.id!)).toMatchObject({ ok: true })
    expect(works().map((w) => w.name)).toEqual(['work-1'])
  })
})

describe('work.send 与交付', () => {
  it('任务正文里的 node=… 会绑定到 work；role 没开放的 exam 组不会混进门面', async () => {
    const { stream } = scriptedStream([
      {
        match: '内容生成',
        hops: [
          {
            content: '',
            toolCalls: [
              {
                id: 't1',
                name: 'execute',
                arguments: JSON.stringify({ description: '看考试面', body: 'return true' }),
              },
            ],
          },
          { content: '完成' },
        ],
      },
    ])
    let names: string[] | undefined
    const sandbox = (calls: string[]): SandboxOptions =>
      ({
        ...sandboxBase(calls),
        runSandbox: async (req: SandboxRequest): Promise<SandboxReply> => {
          names = req.apiNames
          return { ok: true, value: true, ms: 1 }
        },
      }) as SandboxOptions
    const { manager, works } = makeManager(stream, [], undefined, {}, sandbox)
    const nodeId = '10142dc2-dba8-4c72-b47e-ebccaf71c1e1'
    manager.setTurn({
      sandbox: sandbox([]),
      provider,
      model: 'test-model',
      contextWindow: 100_000,
      examFor: () => ({ create: () => ({ ok: true }), read: () => ({ ok: true }) }) as never,
    })
    const created = manager.api.create({ name: '出卷' }) as WorkCallResult
    manager.api.send({ id: created.id!, text: '【内容生成】spec=exam node=' + nodeId })
    await new Promise((r) => setTimeout(r, 80))
    await tick()
    expect(works()[0]!.nodeId).toBe(nodeId)
    // The tutor's work capability plane does not include exam by design; even with an exam instance assembled, it must not be pushed into the plane.
    // This is the flip side of "help has it, api does not": the facade is built only per apiAllow.
    expect(names).not.toContain('exam.read')
    expect(names).toContain('design.component.list')
  })

  it('send 起一轮，结束后自动把正文回传 role（auto），账本与 status 齐全', async () => {
    const { requests, stream } = scriptedStream([{ match: '查勾股', hops: [{ content: '勾股定理的结论与来源。' }] }])
    const { manager, works, deliveries } = makeManager(stream)
    const created = manager.api.create({ name: '调研-1' }) as { id?: string }
    const r = manager.api.send({ id: created.id!, text: '查勾股定理' })
    expect(r).toMatchObject({ ok: true, mode: 'started' })
    await tick()
    await tick()
    const w = works()[0]!
    expect(w.runs).toBe(1)
    expect(w.status).toBe('idle')
    expect(w.messages.some((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text' && p.text.includes('查勾股')))).toBe(true)
    expect(w.messages.some((m) => m.role === 'assistant')).toBe(true)
    expect(deliveries).toEqual([{ text: '勾股定理的结论与来源。', auto: true }])
    expect(requests).toHaveLength(1)
    const short = manager.api.status(created.id!) as { runs: number; recentExecutes: unknown[] }
    expect(short.runs).toBe(1)
    expect(short.recentExecutes).toEqual([])
  })

  it('work 沙箱不再持有 memory：记忆只在 role 层', async () => {
    const { stream } = scriptedStream([
      {
        match: '记一下',
        hops: [
          {
            content: '',
            toolCalls: [
              {
                id: 't1',
                name: 'execute',
                arguments: JSON.stringify({
                  description: '尝试记一条工作记忆',
                  body: 'await api.memory.create({ type: "work", content: "work 记的" })',
                }),
              },
            ],
          },
          { content: '记不了。' },
        ],
      },
    ])
    let store = emptyLearnStore()
    const { manager } = makeManager(stream)
    manager.setTurn({
      sandbox: sandboxBase([]),
      provider,
      model: 'test-model',
      contextWindow: 100_000,
    })
    const created = manager.api.create({ name: '记忆' }) as { id?: string }
    manager.api.send({ id: created.id!, text: '记一下' })
    await new Promise((r) => setTimeout(r, 80))
    await tick()
    // work no longer injects memory; under any agentId this entry must not appear
    expect(workMemories(store, 'g1', created.id!)).toHaveLength(0)
    expect(workMemories(store, 'g1', 'tutor')).toHaveLength(0)
  })

  it('role 用群聊抬头 id 引用带图消息：work.send 能解析并把附件引用落进 work', async () => {
    const groupMessage: ConversationMessage = {
      id: 'm-internal',
      role: 'user',
      ts: 1,
      parts: [{ type: 'text', text: '看这张图' }],
      channel: {
        channel: 'group',
        from: { kind: 'user', id: 'u1', name: 'Maxwell' },
        to: { kind: 'role', id: 'tutor', name: '导师龟' },
        ts: 1,
        envelopeId: 'g-abc',
      },
      images: [
        { id: 'img-1', name: 'shot.png', rel: 'docs/高等数学/static/shot.png', mime: 'image/png', bytes: 10 },
      ],
    }
    const { stream } = scriptedStream([{ match: '读附件', hops: [{ content: '完成' }] }])
    const { manager, works } = makeManager(stream, [], (id) => conversationMessageById([groupMessage], id))
    const created = manager.api.create({ name: '看图' }) as { id?: string }
    const r = manager.api.send({ id: created.id!, messageId: 'g-abc', text: '读附件' })
    expect(r).toMatchObject({ ok: true, mode: 'started' })
    const task = works()[0]!.messages.at(-1)!
    expect(task.images?.map((i) => i.id)).toEqual(['img-1'])
    // The original words pass through verbatim as a protocol block (see roleWork/inboundBody); the role's words start a separate <from_role>
    const body = task.parts[0]!.type === 'text' ? task.parts[0]!.text : ''
    expect(body).toContain('<referenced_user_messages>')
    expect(body).toContain('[1] id:m-internal')
    expect(body).toContain('看这张图')
    expect(body).toContain('<from_role>')
    expect(body).toContain('读附件')
    await tick()
    await tick()
  })

  it('显式 host.send：不再自动回传；status 的 recentExecutes 只记 execute 标题', async () => {
    const { stream } = scriptedStream([
      {
        match: '工具单',
        hops: [
          {
            content: '',
            toolCalls: [
              {
                id: 't1',
                name: 'execute',
                arguments: JSON.stringify({
                  description: '回传结果',
                  body: '((api) => api.host.send({ text: "显式交付" }))',
                }),
              },
            ],
          },
          { content: '收尾正文。' },
        ],
      },
    ])
    const calls: string[] = []
    const { manager, works, deliveries } = makeManager(stream, calls)
    const created = manager.api.create({ name: '工具活儿' }) as { id?: string }
    manager.api.send({ id: created.id!, text: '工具单' })
    await tick()
    await tick()
    const w = works()[0]!
    expect(w.execTrace.map((x) => x.title)).toEqual(['回传结果'])
    expect(deliveries).toEqual([{ text: '显式交付' }])
    expect(calls).toContain('host.send')
  })

  it('host.send 携带 delivery：账随消息回 role，正文追加交付清单，work 累计合并', async () => {
    const { stream } = scriptedStream([
      {
        match: '带账',
        hops: [
          {
            content: '',
            toolCalls: [
              {
                id: 't1',
                name: 'execute',
                arguments: JSON.stringify({
                  description: '带账交付',
                  body: '((api) => api.host.send({ text: "带账交付" }))',
                }),
              },
            ],
          },
          { content: '收尾正文。' },
        ],
      },
    ])
    const delivery = {
      files: [{ path: '@files/brief.md', action: 'created', note: '简报' }],
      sources: [{ title: '官方文档', url: 'https://example.com/spec' }],
    }
    const calls: string[] = []
    const sandbox = (c: string[]): SandboxOptions =>
      ({
        ...sandboxBase(c),
        runSandbox: async (req: SandboxRequest): Promise<SandboxReply> => {
          c.push('host.send')
          return { ok: true, value: await req.callApi('host.send', [{ text: '带账交付', delivery }]), ms: 1 }
        },
      }) as SandboxOptions
    const { manager, works, deliveries } = makeManager(stream, calls, () => null, {}, sandbox)
    const created = manager.api.create({ name: '带账活儿' }) as { id?: string }
    manager.api.send({ id: created.id!, text: '带账' })
    await tick()
    await tick()

    const w = works()[0]!
    expect(w.delivery).toEqual(delivery)
    expect(w.lastDelivery).toBe('带账交付')
    expect(deliveries).toHaveLength(1)
    expect(deliveries[0]!.delivery).toEqual(delivery)
    expect(deliveries[0]!.text).toContain('带账交付')
    expect(deliveries[0]!.text).toContain('[Delivery manifest]')
    expect(deliveries[0]!.text).toContain('@files/brief.md')
    expect(deliveries[0]!.text).toContain('deliveryFrom')
  })

  it('第二次交付只把本次新增文件挂到消息，累计账仍保留', async () => {
    const { stream } = scriptedStream([
      {
        match: '第一次',
        hops: [
          {
            content: '',
            toolCalls: [
              {
                id: 't1',
                name: 'execute',
                arguments: JSON.stringify({
                  description: '第一次交付',
                  body: '((api) => api.host.send({ text: "第一次交付" }))',
                }),
              },
            ],
          },
          { content: '第一轮收尾。' },
        ],
      },
      {
        match: '第二次',
        hops: [
          {
            content: '',
            toolCalls: [
              {
                id: 't2',
                name: 'execute',
                arguments: JSON.stringify({
                  description: '第二次交付',
                  body: '((api) => api.host.send({ text: "第二次交付" }))',
                }),
              },
            ],
          },
          { content: '第二轮收尾。' },
        ],
      },
    ])
    const calls: string[] = []
    const sandbox = (c: string[]): SandboxOptions =>
      ({
        ...sandboxBase(c),
        runSandbox: async (req: SandboxRequest): Promise<SandboxReply> => {
          c.push('host.send')
          const second = req.body.includes('第二次交付')
          const delivery = second
            ? {
                files: [
                  { path: '@files/a.md', action: 'created' as const },
                  { path: '@files/b.md', action: 'created' as const },
                ],
                sources: [],
              }
            : { files: [{ path: '@files/a.md', action: 'created' as const }], sources: [] }
          return { ok: true, value: await req.callApi('host.send', [{ text: second ? '第二次交付' : '第一次交付', delivery }]), ms: 1 }
        },
      }) as SandboxOptions
    const { manager, works, deliveries } = makeManager(stream, calls, () => null, {}, sandbox)
    const created = manager.api.create({ name: '分段交付' }) as { id?: string }
    manager.api.send({ id: created.id!, text: '第一次' })
    await tick()
    await tick()
    manager.api.send({ id: created.id!, text: '第二次' })
    await tick()
    await tick()

    expect(works()[0]!.delivery?.files.map((f) => f.path)).toEqual(['@files/a.md', '@files/b.md'])
    expect(deliveries).toHaveLength(2)
    expect(deliveries[0]!.delivery?.files.map((f) => f.path)).toEqual(['@files/a.md'])
    expect(deliveries[1]!.delivery?.files.map((f) => f.path)).toEqual(['@files/b.md'])
    expect(deliveries[1]!.text).toContain('@files/b.md')
    expect(deliveries[1]!.text).not.toContain('@files/a.md')
  })

  it('运行中补任务：任务消息排在当前 assistant 之后，不会改写已有前缀', async () => {
    const { requests, stream } = scriptedStream([
      {
        match: '第一棒',
        hops: [
          {
            content: '先跑一段。',
            toolCalls: [
              {
                id: 'w1',
                name: 'execute',
                arguments: JSON.stringify({
                  description: '等一会',
                  body: '((api) => api.wait(30))',
                }),
              },
            ],
          },
        ],
      },
      { match: '第二棒', hops: [{ content: '第二棒收尾。' }] },
    ])
    const { manager, works } = makeManager(stream)
    const created = manager.api.create({ name: '接力' }) as { id?: string }
    expect(manager.api.send({ id: created.id!, text: '第一棒' })).toMatchObject({ ok: true, mode: 'started' })
    // The first turn is still in wait: a supplementary task at this point may only queue, and must not land in work.messages ahead of the assistant
    expect(manager.api.send({ id: created.id!, text: '第二棒' })).toMatchObject({ ok: true, mode: 'queued' })
    await new Promise((r) => setTimeout(r, 80))
    await tick()
    const messages = works()[0]!.messages
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(messages[0]!.parts.some((p) => p.type === 'text' && p.text.includes('第一棒'))).toBe(true)
    expect(messages[1]!.parts.some((p) => p.type === 'tool' && p.name === 'execute')).toBe(true)
    expect(messages[2]!.parts.some((p) => p.type === 'text' && p.text.includes('第二棒'))).toBe(true)
    expect(messages[3]!.parts.some((p) => p.type === 'text' && p.text.includes('第二棒收尾'))).toBe(true)
    // The history seen by the second request must be [第一棒, assistant tool hop, 第二棒], not the task inserted ahead of the assistant
    expect(requests[1]!.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'user'])
    expect(requests[1]![2]!.content).toContain('先跑一段')
    expect(typeof requests[1]![4]!.content === 'string' ? requests[1]![4]!.content : '').toContain('第二棒')
  })

  it('work 异常终止：系统自动把状态与原因上报给 role', async () => {
    const { manager, works, deliveries } = makeManager(async () => {
      throw new AiRequestError('模型连接断开', 401)
    })
    const created = manager.api.create({ name: '会掉线' }) as { id?: string }
    manager.api.send({ id: created.id!, text: '跑一下' })
    await new Promise((r) => setTimeout(r, 100))
    await tick()
    expect(works()[0]!.status).toBe('error')
    expect(works()[0]!.lastIssue).toContain('模型连接断开')
    expect(deliveries.at(-1)?.text).toContain('terminated abnormally')
    expect(deliveries.at(-1)?.text).toContain('会掉线')
    expect(deliveries.at(-1)?.text).toContain('模型连接断开')
    expect(deliveries.at(-1)?.auto).toBe(true)
  })

  it('work.send 传 history 时渲染进 prior_context，回执带 canonical workId', async () => {
    const { stream } = scriptedStream([{ match: '做反馈', hops: [{ content: '反馈已整理。' }] }])
    const { manager, works } = makeManager(stream)
    const created = manager.api.create({ name: '反馈' }) as WorkCallResult
    const r = manager.api.send({
      id: created.id!,
      text: '做反馈',
      history: '12:37 已交付路径节点 dc9714c5；学习者随后要求流程反馈。',
    }) as WorkCallResult
    expect(r).toMatchObject({ ok: true, id: created.id, workId: created.id, mode: 'started' })
    await tick()
    await tick()
    const body = works()[0]!.messages[0]!.parts.map((p) => (p.type === 'text' ? p.text : '')).join('')
    expect(body).toContain('<prior_context>')
    expect(body).toContain('dc9714c5')
  })

  it('work 的 wait 由 work 自己接上，不借 role 的信号', async () => {
    const { stream } = scriptedStream([
      {
        match: '等片刻',
        hops: [
          {
            content: '',
            toolCalls: [
              {
                id: 'w1',
                name: 'execute',
                arguments: JSON.stringify({
                  description: '等待',
                  body: '((api) => api.wait(0))',
                }),
              },
            ],
          },
          { content: '等好了。' },
        ],
      },
    ])
    const calls: string[] = []
    const { manager, works } = makeManager(stream, calls)
    const created = manager.api.create({ name: '等待' }) as { id?: string }
    manager.api.send({ id: created.id!, text: '等片刻' })
    await tick()
    await tick()
    await tick()
    const w = works()[0]!
    expect(w.status).toBe('idle')
    expect(w.execTrace.map((x) => x.title)).toEqual(['等待'])
    expect(calls).toContain('wait')
  })

  it('未知 work 与空 send 都当场拒绝，不落任何东西', () => {
    const { manager, works } = makeManager(scriptedStream([]).stream)
    expect(manager.api.send({ id: 'ghost', text: '做活' })).toMatchObject({ ok: false })
    manager.api.create({ name: '闲人' })
    expect(manager.api.send({ id: 'ghost', text: '做活' })).toMatchObject({ ok: false })
    expect(works()).toHaveLength(1)
  })
})

describe('work 上下文阈值与安全回收', () => {
  it('contextTokens 少于 100k 时沿用原 work', () => {
    const { stream } = scriptedStream([{ match: '接着做', hops: [{ content: '做完了。' }] }])
    const { manager, works } = makeManager(stream)
    const created = manager.api.create({ name: '长活' }) as { id?: string }
    works()[0]!.runUsage = usageAt(WORK_CONTEXT_LIMIT - 1)
    const r = manager.api.send({ id: created.id!, text: '接着做' })
    expect(r).toMatchObject({ ok: true, id: created.id })
    expect(works()).toHaveLength(1)
  })

  it('到 100k 且空闲、无未提交 task：删旧建新，本次派单落到新 work', () => {
    const { stream } = scriptedStream([{ match: '新任务', hops: [{ content: '新 work 做完。' }] }])
    const { manager, works } = makeManager(stream)
    const created = manager.api.create({ name: '写报告' }) as { id?: string }
    works()[0]!.runUsage = usageAt(WORK_CONTEXT_LIMIT)
    const r = manager.api.send({ id: created.id!, text: '新任务' }) as WorkCallResult
    expect(r).toMatchObject({ ok: true, name: '写报告', recycledFrom: created.id })
    expect(r.id).not.toBe(created.id)
    expect(works()).toHaveLength(1)
    const fresh = works()[0]!
    expect(fresh.id).toBe(r.id)
    expect(fresh.messages.some((m) => m.parts.some((p) => p.type === 'text' && p.text.includes('新任务')))).toBe(true)
  })

  it('到 100k 但正在运行：拒绝 send，旧 work 与在跑轮都保留', () => {
    const { manager, works } = makeManager(async () => await new Promise<StreamChatResult>(() => {}))
    const created = manager.api.create({ name: '在跑' }) as { id?: string }
    expect(manager.api.send({ id: created.id!, text: '先跑' })).toMatchObject({ ok: true })
    works()[0]!.runUsage = usageAt(WORK_CONTEXT_LIMIT)
    const r = manager.api.send({ id: created.id!, text: '再加一件' })
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('still running') })
    expect(works()).toHaveLength(1)
    expect(works()[0]!.id).toBe(created.id)
    expect(works()[0]!.messages).toHaveLength(1)
  })

  it('到 100k 但还有未提交 task：拒绝 send，不丢 task', () => {
    const { manager, works } = makeManager(scriptedStream([]).stream)
    const created = manager.api.create({ name: '未收口' }) as { id?: string }
    works()[0]!.runUsage = usageAt(WORK_CONTEXT_LIMIT)
    works()[0]!.task = {
      id: 't1',
      title: '写到一半',
      description: '还没提交',
      status: 'open',
      todos: [],
      createdAt: Date.now(),
      source: 'agent',
      forceWakes: 0,
    }
    const r = manager.api.send({ id: created.id!, text: '再派一件' })
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('unsubmitted task') })
    expect(works()[0]!.task?.title).toBe('写到一半')
  })

  it('contextPressure 在 50% / 70% / 100% 分档，供 role 在硬上限前换新 work', () => {
    const { manager, works } = makeManager(scriptedStream([]).stream)
    manager.api.create({ name: '压力表' })
    const pressure = (tokens: number) => {
      works()[0]!.runUsage = usageAt(tokens)
      return (manager.api.list() as Array<{ contextPressure?: string }>)[0].contextPressure
    }
    expect(pressure(0)).toBe('low')
    expect(pressure(WORK_CONTEXT_LIMIT * 0.5)).toBe('watch')
    expect(pressure(WORK_CONTEXT_LIMIT * 0.7)).toBe('high')
    expect(pressure(WORK_CONTEXT_LIMIT)).toBe('full')
  })

  it('forceRecycle 明确丢弃卡死的旧 task，把本次派单落到新 work', () => {
    const { stream } = scriptedStream([{ match: '重开', hops: [{ content: '新 work 做完。' }] }])
    const { manager, works } = makeManager(stream)
    const created = manager.api.create({ name: '卡死' }) as { id?: string }
    works()[0]!.runUsage = usageAt(WORK_CONTEXT_LIMIT)
    works()[0]!.task = {
      id: 't-stuck',
      title: '旧任务',
      description: '上下文已满',
      status: 'open',
      todos: [],
      createdAt: Date.now(),
      source: 'agent',
      forceWakes: 0,
    }
    const r = manager.api.send({ id: created.id!, text: '重开', forceRecycle: true }) as WorkCallResult
    expect(r).toMatchObject({ ok: true, taskDiscarded: '旧任务', recycledFrom: created.id })
    expect(r.id).not.toBe(created.id)
    expect(works()[0]!.task).toBeUndefined()
  })

  it('lastRunOutcome 标记没有正文/工具的空跑，不让 idle 伪装成完成', async () => {
    const { stream } = scriptedStream([{ match: '空跑', hops: [{ content: '' }] }])
    const { manager, works } = makeManager(stream)
    const created = manager.api.create({ name: '空跑' }) as { id?: string }
    manager.api.send({ id: created.id!, text: '空跑' })
    await tick()
    await tick()
    expect(works()[0]!.status).toBe('idle')
    expect(works()[0]!.lastRunOutcome).toBe('no-output')
    expect(manager.api.status(created.id!) as { lastRunOutcome?: string }).toMatchObject({
      lastRunOutcome: 'no-output',
    })
  })

  it('删除闸门：运行中或 task 未提交都拒绝 kill，安全时才删', () => {
    const { manager, works } = makeManager(async () => await new Promise<StreamChatResult>(() => {}))
    const runningWork = manager.api.create({ name: '在跑' }) as { id?: string }
    manager.api.send({ id: runningWork.id!, text: '跑' })
    expect(manager.api.kill(runningWork.id!)).toMatchObject({ ok: false, error: expect.stringContaining('is running') })
    expect(works()[0]!.id).toBe(runningWork.id)

    const idle = manager.api.create({ name: '有task' }) as { id?: string; error?: string }
    expect(idle.id, idle.error).toBeTruthy()
    works().find((w) => w.id === idle.id)!.task = {
      id: 't2',
      title: '没提交',
      description: '',
      status: 'open',
      todos: [],
      createdAt: Date.now(),
      source: 'agent',
      forceWakes: 0,
    }
    expect(manager.api.kill(idle.id!)).toMatchObject({ ok: false, error: expect.stringContaining('unsubmitted task') })
    expect(works().some((w) => w.id === idle.id)).toBe(true)
  })
})

describe('用户暂停与继续 work', () => {
  it('暂停保留 work 与 task，记 paused；启动会补一条继续指令并重开一轮', async () => {
    let calls = 0
    const stream = async (opts: StreamChatOptions): Promise<StreamChatResult> => {
      calls += 1
      if (calls === 1) {
        return await new Promise<StreamChatResult>((_resolve, reject) => {
          const fail = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          if (opts.signal?.aborted) fail()
          else opts.signal?.addEventListener('abort', fail)
        })
      }
      return { content: '继续完成。', reasoning: '', toolCalls: [], finishReason: 'stop' }
    }
    const { manager, works, deliveries } = makeManager(stream)
    const created = manager.api.create({ name: '暂停测试' }) as { id?: string }
    expect(manager.api.send({ id: created.id!, text: '先跑一轮' })).toMatchObject({ ok: true })
    await tick()
    expect(works()[0]!.status).toBe('running')

    expect(manager.pause(created.id!)).toMatchObject({ ok: true, status: 'paused' })
    await new Promise<void>((r) => setTimeout(r, 20))
    expect(works()[0]!.status).toBe('paused')
    expect(works()[0]!.lastIssue).toContain('Paused')
    expect(deliveries).toHaveLength(0)

    expect(manager.start(created.id!)).toMatchObject({ ok: true, mode: 'started' })
    await tick()
    const messages = works()[0]!.messages
    expect(messages.some((m) => m.parts.some((p) => p.type === 'text' && p.text.includes('Continue the unfinished part from the previous round')))).toBe(true)
    expect(calls).toBe(2)
    await new Promise<void>((r) => setTimeout(r, 20))
  })
})

describe('用户终止 work', () => {
  it('空声明只能拒绝；带声明的终止会落 stopped 并把说明发给 role', () => {
    const { manager, works, deliveries } = makeManager(scriptedStream([]).stream)
    const created = manager.api.create({ name: '调研-1' }) as { id?: string }
    expect(manager.stopWithStatement('missing', '   ')).toMatchObject({ ok: false })

    const r = manager.stopWithStatement(created.id!, '方向变了，先保留材料')
    expect(r).toMatchObject({ ok: true, id: created.id, name: '调研-1', status: 'stopped' })
    expect(works()[0]!.status).toBe('stopped')
    expect(works()[0]!.lastIssue).toContain('Stopped by user')
    expect(deliveries.at(-1)?.text).toContain('User stopped work')
    expect(deliveries.at(-1)?.text).toContain('方向变了，先保留材料')
  })
})
