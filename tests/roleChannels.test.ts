/**
 * The three channels (user / agent / work) and the dispatcher: source, timestamp, inbound
 * ledger, busy-time queuing, and boundary-injection injection.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { ChannelMessage, Conversation, ConversationMessage } from '../src/agent/types'
import type { ChatSendInput } from '../src/agent/roleWork/types'
import { installRoleWork } from '../src/agent/sandbox/api/roleWork'
import type { SandboxOptions } from '../src/agent/sandbox/types'
import { createChatOps } from '../src/learn/ops/chat'
import { toChatHistory } from '../src/learn/agent/history'
import {
  deliverInbound,
  enqueueInjection,
  flushChannelInbox,
  resetChannelRegistry,
  setRoleWorkDispatcher,
  takeChannelInjection,
  type RoleTurnRequest,
} from '../src/learn/roleWork/dispatch'
import { channelMetaLineOf, channelTextOf, formatMetaTs, stampLineOf } from '../src/learn/roleWork/channels'

const stampOf = (m: ChannelMessage) => ({
  channel: m.kind,
  from: m.from,
  to: m.to,
  ts: m.ts,
  envelopeId: m.id,
})

describe('通道时间戳与正文', () => {
  it('stampLineOf 保留旧的人读来源行；channelTextOf 用模型协议的元信息抬头', () => {
    const envelope: ChannelMessage = {
      id: 'e1',
      kind: 'agent',
      direction: 'in',
      from: { kind: 'role', id: 'dispatcher', name: '助理龟' },
      to: { kind: 'role', id: 'tutor', name: '导师龟' },
      text: '查一下极限',
      ts: 1_700_000_000_000,
    }
    const line = stampLineOf(stampOf(envelope))
    expect(line).toContain('Agent 通道')
    expect(line).toContain('助理龟')

    // Header for each user-side message in the role context: time / channel / id / roleId / roleName
    const meta = channelMetaLineOf(stampOf(envelope))
    expect(meta.startsWith('[{time:')).toBe(true)
    expect(meta).toContain('time:' + formatMetaTs(envelope.ts))
    expect(meta).toContain('channel:agent')
    expect(meta).toContain('id:e1')
    expect(meta).toContain('roleId:dispatcher')
    expect(meta).toContain('roleName:助理龟')
    expect(meta.endsWith('}]')).toBe(true)
    expect(channelTextOf(stampOf(envelope), '查一下极限')).toBe(meta + '\n查一下极限')
  })

  it('元信息里的同行协作字段叫 replyMode：与 chat.send / work.send 的参数同名', () => {
    const envelope: ChannelMessage = {
      id: 'e3',
      kind: 'agent',
      direction: 'in',
      from: { kind: 'role', id: 'dispatcher', name: '助理龟' },
      to: { kind: 'role', id: 'tutor', name: '导师龟' },
      text: '帮我核一下这份讲义的事实',
      ts: 1_700_000_000_000,
      replyMode: 'internal_assist',
    }
    const meta = channelMetaLineOf({ ...stampOf(envelope), replyMode: envelope.replyMode })
    // It is also called replyMode when reading: the model remembers one name only, not "replyMode on send, reply on read"
    expect(meta).toContain('replyMode:internal_assist')
    expect(meta).not.toContain('reply:internal_assist')
    // This field is omitted by default (the shorter the metadata, the better)
    expect(channelMetaLineOf(stampOf(envelope))).not.toContain('replyMode')
  })

  it('toChatHistory 的每条 user 侧通道消息都带同一份元信息抬头', () => {
    const envelope: ChannelMessage = {
      id: 'e2',
      kind: 'user',
      direction: 'in',
      from: { kind: 'user', id: 'u1', name: 'Maxwell' },
      to: { kind: 'role', id: 'tutor', name: '导师龟' },
      text: '我想学 Java',
      ts: 1_700_000_000_000,
    }
    const history = toChatHistory([
      {
        id: 'm1',
        role: 'user',
        parts: [{ type: 'text', text: envelope.text }],
        ts: envelope.ts,
        channel: stampOf(envelope),
      },
    ])
    expect(history[0]!.content).toBe(channelTextOf(stampOf(envelope), envelope.text))
    expect(history[0]!.content).toContain('channel:user')
    expect(history[0]!.content).toContain('roleName:Maxwell')
  })
})

describe('chat.send 三通道', () => {
  function makeChat(overrides: Partial<Parameters<typeof createChatOps>[0]> = {}) {
    const appended: Array<{ id: string; message: ChannelMessage }> = []
    const conversations = new Map<string, Conversation>()
    const delivered: RoleTurnRequest[] = []
    const chat = createChatOps({
      roleId: 'tutor',
      roleName: '导师龟',
      conversationId: 'c1',
      goalId: 'g1',
      getConversation: (id) => conversations.get(id) ?? null,
      appendChannel: (id, message) => appended.push({ id, message }),
      userPeer: () => ({ kind: 'user', id: 'user', name: '用户' }),
      resolveRoleConversation: () => null, // The agent channel goes through ensure
      ensureRoleConversation: (role, goalId) => {
        const id = 'cv:' + role + ':' + goalId
        conversations.set(id, { id, goalId, voice: role as never, messages: [], createdAt: 1, updatedAt: 1 })
        return id
      },
      roleNameOf: (role) => role,
      messageOf: () => null,
      resolveAttachments: () => ({}),
      sendToWork: () => ({ ok: true, channel: 'work', to: '调研-1' }),
      sendToGroup: () => ({ ok: true, channel: 'group' }),
      ...overrides,
    })
    return { chat, appended, delivered, conversations }
  }

  it('user 通道：落 outbound 流水，时间戳与来源由宿主写死', async () => {
    const { chat, appended } = makeChat()
    const r = await chat.send({ channel: 'user', text: '已经让调研去查了。' })
    expect(r).toMatchObject({ ok: true, channel: 'user' })
    expect(appended).toHaveLength(1)
    expect(appended[0]!.message.direction).toBe('out')
    expect(appended[0]!.message.kind).toBe('user')
    expect(appended[0]!.message.from).toEqual({ kind: 'role', id: 'tutor', name: '导师龟' })
    expect(appended[0]!.message.to).toEqual({ kind: 'user', id: 'user', name: '用户' })
    expect(appended[0]!.message.ts).toBeGreaterThan(0)
  })

  it('user 通道：suggest 清洗后落在消息上；agent/work 通道拒绝 suggest', async () => {
    const { chat, appended } = makeChat()
    await chat.send({
      channel: 'user',
      text: '这一节先讲到这里。',
      suggest: [' 继续讲下一节 ', '继续讲下一节', '', '帮我整理\n这一章的重点'],
    })
    expect(appended[0]!.message.suggest).toEqual(['继续讲下一节', '帮我整理 这一章的重点'])

    const agentError = await chat.send({ channel: 'agent', to: 'examiner', text: '出三道题', suggest: ['继续'] })
    expect(agentError).toMatchObject({ ok: false })
    expect(agentError.error).toContain('suggest is only for outward user / group channels')
    const workError = await chat.send({ channel: 'work', to: 'work-1', text: '继续', suggest: ['继续'] })
    expect(workError).toMatchObject({ ok: false })
    expect(appended).toHaveLength(1)
  })

  it('interactive：空 text 也能发卡；origin 由宿主写死，append 后注册', async () => {
    let posted: ChannelMessage | undefined
    const { chat, appended } = makeChat({ onInteractivePosted: (message) => (posted = message) })
    const r = await chat.send({
      channel: 'user',
      text: '',
      interactive: {
        title: 'Quick check',
        html: '<div><button>OK</button></div>',
        js: 'message.submit({ ok: true })',
        wait: true,
      },
    })
    expect(r).toMatchObject({ ok: true, channel: 'user' })
    expect(appended[0]!.message.text).toBe('')
    expect(appended[0]!.message.interactive).toMatchObject({
      title: 'Quick check',
      wait: true,
      status: 'ready',
      origin: { conversationId: 'c1', role: 'tutor', goalId: 'g1' },
    })
    expect(posted?.id).toBe(appended[0]!.message.id)
  })

  it('interactive：script 放 html、agent 通道、silent 都返回结构化错误', async () => {
    const { chat, appended } = makeChat()
    const script = await chat.send({
      channel: 'user',
      text: '',
      interactive: { html: '<script>alert(1)</script>' },
    })
    expect(script).toMatchObject({ ok: false, code: 'CHAT_INTERACTIVE_INVALID' })
    const agent = await chat.send({
      channel: 'agent',
      to: 'examiner',
      text: 'hi',
      interactive: { html: '<button>OK</button>' },
    })
    expect(agent).toMatchObject({ ok: false, code: 'CHAT_INTERACTIVE_INVALID' })
    const silent = await chat.send({
      channel: 'group',
      text: '@Examiner hi',
      silent: true,
      interactive: { html: '<button>OK</button>' },
    })
    expect(silent).toMatchObject({ ok: false, code: 'CHAT_INTERACTIVE_INVALID' })
    expect(appended).toHaveLength(0)
  })

  it('group 通道：suggest 随群聊消息一起交给投递层', async () => {
    let received: { text: string; suggest?: string[] } | null = null
    const { chat } = makeChat({
      sendToGroup: (input) => {
        received = { text: input.text, suggest: input.suggest }
        return { ok: true, channel: 'group' }
      },
    })
    const r = await chat.send({
      channel: 'group',
      text: '@导师龟 这一节讲完了。',
      suggest: ['继续讲下一节', '帮我出两道练习题'],
    })
    expect(r).toMatchObject({ ok: true, channel: 'group' })
    expect(received).toMatchObject({
      suggest: ['继续讲下一节', '帮我出两道练习题'],
    })
  })

  it('user 通道：本轮交付账自动挂到气泡，deliveryFrom 仍优先', async () => {
    const local = {
      files: [{ path: '计算机组成原理/学习路线', action: 'created' as const }],
      sources: [{ title: '教材', url: 'https://example.com/book' }],
    }
    const forwarded = {
      files: [{ path: 'workspace/brief.md', action: 'created' as const }],
      sources: [],
    }
    const { chat, appended } = makeChat({
      turnDelivery: () => local,
      deliveryOf: (id) => (id === 'work-msg' ? forwarded : undefined),
    })
    await chat.send({ channel: 'user', text: '路线和索引都补好了。' })
    expect(appended[0]!.message.delivery).toEqual(local)

    await chat.send({ channel: 'user', text: '转一下 work 的交付。', deliveryFrom: 'work-msg' })
    // The explicit forward carries the whole snapshot from the source message, not overwritten by this round's increment
    expect(appended[1]!.message.delivery).toEqual(forwarded)
  })

  it('user 通道：引用条单独显示，正文不再重复拼接整段引文', async () => {
    const quoted: ConversationMessage = {
      id: 'm-user',
      role: 'user',
      parts: [{ type: 'text', text: '继续啊？' }],
      ts: 1_700_000_000_000,
    }
    const { chat, appended } = makeChat({
      messageOf: (id) => (id === 'm-user' ? quoted : null),
    })
    await chat.send({ channel: 'user', text: '一张网图，测通道用。', messageId: 'm-user' })
    expect(appended[0]!.message.text).toBe('一张网图，测通道用。')
    expect(appended[0]!.message.quoteMessageId).toBe('m-user')
  })

  it('user 通道：text 里的简短 / 详细分隔线原样保留在同一封消息里', async () => {
    const { chat, appended } = makeChat()
    await chat.send({ channel: 'user', text: '极限讲义更新了。\n\n---\n\n补了定义和两道例题。' })
    expect(appended[0]!.message.text).toBe('极限讲义更新了。\n\n---\n\n补了定义和两道例题。')
  })


  it('agent 通道：ensure 目标会话后投递，入站带来源与时间戳', async () => {
    const { chat, appended } = makeChat()
    const channels: ChannelMessage[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: () => {},
      appendChannel: (_id, envelope) => channels.push(envelope),
    }))
    const r = await chat.send({ channel: 'agent', to: 'examiner', text: '出三道题' })
    expect(r).toMatchObject({ ok: true, channel: 'agent' })
    expect(channels).toHaveLength(1)
    expect(channels[0]!.direction).toBe('in')
    expect(channels[0]!.from).toEqual({ kind: 'role', id: 'tutor', name: '导师龟' })
    expect(channels[0]!.to).toEqual({ kind: 'role', id: 'examiner', name: 'examiner' })
    void appended
  })

  it('agent 通道：静默汇报只落流水与目标上下文，不启动目标一轮', async () => {
    const channels: ChannelMessage[] = []
    const contexts: RoleTurnRequest[] = []
    const turns: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => turns.push(req),
      appendChannel: (_id, envelope) => channels.push(envelope),
      appendSilentInbound: (req) => contexts.push(req),
    }))
    const { chat } = makeChat()
    expect(
      await chat.send({
        channel: 'agent',
        to: 'dispatcher',
        text: '第 2 页已交付，用户已收到。',
        silent: true,
      }),
    ).toMatchObject({ ok: true, channel: 'agent' })
    expect(turns).toHaveLength(0)
    expect(contexts).toHaveLength(1)
    expect(contexts[0]!.text).toContain('用户已收到')
    expect(channels).toHaveLength(1)
    expect(channels[0]!.silent).toBe(true)
  })

  it('agent 通道：目标正在跑时静默汇报先挂起，收口后只写上下文、不起下一轮', async () => {
    const channels: ChannelMessage[] = []
    const contexts: RoleTurnRequest[] = []
    const turns: RoleTurnRequest[] = []
    let running = true
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => running,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => turns.push(req),
      appendChannel: (_id, envelope) => channels.push(envelope),
      appendSilentInbound: (req) => contexts.push(req),
    }))
    const { chat } = makeChat()
    expect(
      await chat.send({ channel: 'agent', to: 'dispatcher', text: '进度 1/3', silent: true }),
    ).toMatchObject({ ok: true })
    expect(contexts).toHaveLength(0)
    expect(channels).toHaveLength(1)

    running = false
    flushChannelInbox('cv:dispatcher:g1')
    expect(contexts).toHaveLength(1)
    expect(contexts[0]!.text).toContain('进度 1/3')
    expect(turns).toHaveLength(0)
  })

  it('沙箱 API 入口：silent 只允许 agent / group，并原样带给 chat.send', async () => {
    let passed: ChatSendInput | null = null
    const api: Record<string, unknown> = {}
    installRoleWork(
      api,
      {
        chat: {
          send: (input: ChatSendInput) => {
            passed = input
            return { ok: true, channel: 'agent' }
          },
        },
      } as unknown as SandboxOptions,
      [],
    )
    const chat = api.chat as { send: (input: ChatSendInput) => Promise<{ ok: boolean }> }
    expect(
      await chat.send({ channel: 'user', text: '外层短汇报\n\n---\n\n内层详细依据' }),
    ).toMatchObject({ ok: true })
    expect(passed!.text).toBe('外层短汇报\n\n---\n\n内层详细依据')
    expect(
      await chat.send({ channel: 'agent', to: 'dispatcher', text: '阶段一完成', silent: true }),
    ).toMatchObject({ ok: true })
    expect(passed!.silent).toBe(true)
    expect(await chat.send({ channel: 'user', text: '偷偷说', silent: true })).toMatchObject({ ok: false })
  })

  it('沙箱 API 入口：suggest 清洗后带给 chat.send，非 user/group 通道直接拒绝', async () => {
    let passed: ChatSendInput | null = null
    const api: Record<string, unknown> = {}
    installRoleWork(
      api,
      {
        chat: {
          send: (input: ChatSendInput) => {
            passed = input
            return { ok: true, channel: input.channel }
          },
        },
      } as unknown as SandboxOptions,
      [],
    )
    const chat = api.chat as {
      send: (input: ChatSendInput) => Promise<{ ok: boolean; error?: string }>
    }
    expect(
      await chat.send({
        channel: 'user',
        text: '这一节先讲到这里。',
        suggest: [' 继续讲下一节 ', '继续讲下一节', '帮我整理\n这一章的重点'],
      }),
    ).toMatchObject({ ok: true })
    expect(passed!.suggest).toEqual(['继续讲下一节', '帮我整理 这一章的重点'])

    const rejected = await chat.send({
      channel: 'agent',
      to: 'dispatcher',
      text: '阶段一完成',
      suggest: ['继续'],
    })
    expect(rejected).toMatchObject({ ok: false })
    expect(rejected.error).toContain('suggest is only for outward user / group channels')
  })

  it('沙箱 API 入口：attachments 接受字符串 URL，不再被静默丢掉', async () => {
    let passed: ChatSendInput | null = null
    const api: Record<string, unknown> = {}
    installRoleWork(
      api,
      {
        chat: {
          send: (input: ChatSendInput) => {
            passed = input
            return { ok: true, channel: 'user' }
          },
        },
      } as unknown as SandboxOptions,
      [],
    )
    const chat = api.chat as { send: (input: ChatSendInput) => Promise<{ ok: boolean }> }
    const url = 'https://upload.wikimedia.org/wikipedia/commons/thumb/3/3a/Cat03.jpg/640px-Cat03.jpg'
    expect(await chat.send({ channel: 'user', text: '一张网图', attachments: [url] })).toMatchObject({
      ok: true,
    })
    expect(passed!.attachments).toEqual([{ image: url }])
  })

  it('group 通道：把 to 并进 cc 交给宿主，不落普通私聊流水', async () => {
    let passed: { text: string; cc?: string[] } | null = null
    const { chat, appended } = makeChat({
      sendToGroup: (input) => {
        passed = input
        return { ok: true, channel: 'group' }
      },
    })
    const r = await chat.send({ channel: 'group', to: 'examiner', text: '@做题龟 出三道题' })
    expect(r).toMatchObject({ ok: true, channel: 'group' })
    expect(passed).toMatchObject({ text: '@做题龟 出三道题', cc: ['examiner'] })
    expect(appended).toHaveLength(0)
  })

  it('group 通道：cc 可多位但只是抄送；mention 单独控制唯一激活目标', async () => {
    let passed: { cc?: string[]; mention?: string } | null = null
    const { chat } = makeChat({
      sendToGroup: (input) => {
        passed = input
        return { ok: true, channel: 'group' }
      },
    })
    expect(
      await chat.send({
        channel: 'group',
        cc: ['tutor', 'designer'],
        mention: 'designer',
        text: '@导师龟 @设计龟 一起看，@设计龟 先出方案',
      }),
    ).toMatchObject({ ok: true })
    expect(passed).toMatchObject({ cc: ['tutor', 'designer'], mention: 'designer' })
  })

  it('group 通道：silent 不能带 mention，避免静默汇报偷偷激活别人', async () => {
    const { chat } = makeChat({
      sendToGroup: () => ({ ok: true, channel: 'group' }),
    })
    expect(
      await chat.send({
        channel: 'group',
        to: 'designer',
        text: '@设计龟 进度抄送',
        silent: true,
      }),
    ).toMatchObject({ ok: false })
  })

  it('deliveryFrom：把来源消息的交付账带进转发消息', async () => {
    const delivery = { files: [{ path: '微积分/极限', action: 'updated' as const }], sources: [] }
    const calls: Array<{ delivery?: ChannelMessage['delivery'] }> = []
    const { chat } = makeChat({
      deliveryOf: (id) => (id === 'work-msg-1' ? delivery : undefined),
      sendToGroup: (input) => {
        calls.push(input)
        return { ok: true, channel: 'group' }
      },
    })
    expect(
      await chat.send({
        channel: 'group',
        text: '@用户 已交付',
        deliveryFrom: 'work-msg-1',
      }),
    ).toMatchObject({ ok: true })
    expect(calls[0]?.delivery).toEqual(delivery)
  })


  it('group 通道：末尾 @名字 的语义空格不被 chat.send 裁掉', async () => {
    let passed: { text: string; cc?: string[] } | null = null
    const { chat } = makeChat({
      sendToGroup: (input) => {
        passed = input
        return { ok: true, channel: 'group' }
      },
    })
    expect(await chat.send({ channel: 'group', text: '@导师龟 ' })).toMatchObject({ ok: true })
    expect(passed).toMatchObject({ text: '@导师龟 ' })
  })

  it('group 通道：末尾 @名字 的语义空格在沙箱 API 入口不被裁掉', async () => {
    let passed: ChatSendInput | null = null
    const api: Record<string, unknown> = {}
    installRoleWork(
      api,
      {
        chat: {
          send: (input: ChatSendInput) => {
            passed = input
            return { ok: true, channel: 'group' }
          },
        },
      } as unknown as SandboxOptions,
      [],
    )
    const chat = api.chat as { send: (input: ChatSendInput) => Promise<{ ok: boolean }> }
    expect(await chat.send({ channel: 'group', text: '@导师龟 ' })).toMatchObject({ ok: true })
    expect(passed!.text).toBe('@导师龟 ')
  })

  it('group 通道：to 写 group 表示只回群里，不把它当成非法目标', async () => {
    let passed!: { text: string; cc?: string[] }
    const { chat } = makeChat({
      sendToGroup: (input) => {
        passed = input
        return { ok: true, channel: 'group' }
      },
    })
    const r = await chat.send({ channel: 'group', to: 'group', text: '@导师龟 我收到了' })
    expect(r).toMatchObject({ ok: true, channel: 'group' })
    expect(passed).toMatchObject({ text: '@导师龟 我收到了' })
    expect(passed.cc).toBeUndefined()
  })

  it('group 通道：role 会话不挂在目标上时拒绝', async () => {
    const { chat } = makeChat({ goalId: undefined })
    expect(await chat.send({ channel: 'group', text: '@导师龟 在吗' })).toMatchObject({ ok: false })
  })

  it('群聊来源的任务：最近入站是 group 时禁止改走私聊', async () => {
    const conversations = new Map<string, Conversation>()
    conversations.set('c1', {
      id: 'c1',
      goalId: 'g1',
      messages: [],
      channels: [
        {
          id: 'g1',
          kind: 'group',
          direction: 'in',
          from: { kind: 'user', id: 'u1', name: '用户' },
          to: { kind: 'role', id: 'tutor', name: '导师龟' },
          text: '@导师龟 帮我查一下',
          ts: 1,
          goalId: 'g1',
        },
      ],
      createdAt: 1,
      updatedAt: 1,
    })
    const { chat } = makeChat({ getConversation: (id) => conversations.get(id) ?? null })
    expect(await chat.send({ channel: 'agent', to: 'researcher', text: '私聊转一下' })).toMatchObject({
      ok: false,
    })
    expect(await chat.send({ channel: 'group', to: 'researcher', text: '@调研龟 群里转' })).toMatchObject({
      ok: true,
      channel: 'group',
    })
  })


  it('work 通道：交给工作管理器，要求 to（work 名），本次附件一并带过去', async () => {
    let called = ''
    let passed: unknown[] = []
    const image = { id: 'i9', rel: 'static/i9.png', name: 'i9.png', mime: 'image/png', bytes: 1 }
    const { chat } = makeChat({
      resolveAttachments: () => ({ images: [image] }),
      sendToWork: (...args) => {
        called = args[0] + ':' + args[1]
        passed = args
        return { ok: true, channel: 'work', to: args[0] }
      },
    })
    expect(await chat.send({ channel: 'work', text: '没名字' })).toMatchObject({ ok: false })
    expect(await chat.send({ channel: 'work', to: '调研-1', text: '查一下' })).toMatchObject({ ok: true })
    expect(called).toBe('调研-1:查一下')
    expect(await chat.send({ channel: 'work', to: '调研-1', text: '看图', attachments: [{ image: 'i9.png' }] })).toMatchObject({ ok: true })
    expect(passed[3]).toMatchObject({ images: [image] })
  })

  it('attachments 解析失败整笔拒绝；成功则随信封带上', async () => {
    const bad = makeChat({ resolveAttachments: () => ({ error: '图挂了' }) })
    expect(await bad.chat.send({ channel: 'user', text: '看图', attachments: [{ image: 'x.png' }] })).toMatchObject({
      ok: false,
      error: '图挂了',
    })
    const good = makeChat({ resolveAttachments: () => ({ images: [{ id: 'i1', rel: 'a.png', name: 'a.png', mime: 'image/png', bytes: 1 }] }) })
    const r = await good.chat.send({ channel: 'user', text: '看图', attachments: [{ image: 'a.png' }] })
    expect(r).toMatchObject({ ok: true })
    expect(good.appended[0]!.message.attachments?.images).toHaveLength(1)
  })
})

describe('dispatch：忙时排队、空闲起轮、跳边界注入', () => {
  beforeEach(() => {
    resetChannelRegistry()
    setRoleWorkDispatcher(() => null)
  })

  function fakeHost(running: Set<string>) {
    const started: RoleTurnRequest[] = []
    const channels: ChannelMessage[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: (id) => running.has(id),
      resolveRoleConversation: () => 'c1',
      startRoleTurn: (req) => started.push(req),
      appendChannel: (_id, envelope) => channels.push(envelope),
    }))
    return { started, channels }
  }

  const envelope = (id: string, text: string): ChannelMessage => ({
    id,
    kind: 'agent',
    direction: 'in',
    from: { kind: 'role', id: 'dispatcher', name: '助理龟' },
    to: { kind: 'role', id: 'tutor', name: '导师龟' },
    text,
    ts: 1,
  })

  it('text 分隔线：模型上下文拿到完整详细版，通道流水仍保留完整正文', () => {
    const { started, channels } = fakeHost(new Set())
    const req: RoleTurnRequest = {
      conversationId: 'c1',
      role: 'tutor',
      text: '三条来源已经核过。',
      stamp: { channel: 'agent', from: { kind: 'role', id: 'dispatcher', name: '助理龟' }, to: { kind: 'role', id: 'tutor', name: '导师龟' }, ts: 1, envelopeId: 'e3' },
      envelopeId: 'e3',
    }
    const detailed: ChannelMessage = envelope(
      'e3',
      '三条来源已经核过。\n\n---\n\n1. 官网支持；2. 第二条与官方口径冲突；3. 引用位置在第三节。',
    )
    expect(deliverInbound(req, detailed)).toBe(true)
    expect(channels[0]!.text).toContain('---')
    expect(channels[0]!.text).toContain('第二条与官方口径冲突')
    expect(started[0]!.text).toContain('[Detailed report]')
    expect(started[0]!.text).toContain('第二条与官方口径冲突')
  })


  it('空闲：落账并立即起轮；运行中：只排队', () => {
    const running = new Set<string>()
    const { started, channels } = fakeHost(running)
    const req: RoleTurnRequest = {
      conversationId: 'c1',
      role: 'tutor',
      text: '空闲消息',
      stamp: { channel: 'agent', from: { kind: 'role', id: 'dispatcher', name: '助理龟' }, to: { kind: 'role', id: 'tutor', name: '导师龟' }, ts: 1, envelopeId: 'e1' },
      envelopeId: 'e1',
    }
    expect(deliverInbound(req, envelope('e1', '空闲消息'))).toBe(true)
    expect(started).toHaveLength(1)
    expect(channels).toHaveLength(1)

    running.add('c1')
    const busyReq: RoleTurnRequest = {
      conversationId: 'c1',
      role: 'tutor',
      text: '忙时消息',
      stamp: { channel: 'agent', from: { kind: 'role', id: 'dispatcher', name: '助理龟' }, to: { kind: 'role', id: 'tutor', name: '导师龟' }, ts: 1, envelopeId: 'e2' },
      envelopeId: 'e2',
    }
    expect(deliverInbound(busyReq, envelope('e2', '忙时消息'))).toBe(false)
    expect(started).toHaveLength(1)
    const injection = takeChannelInjection('c1')
    expect(injection?.text).toContain('channel:agent')
    expect(injection?.text).toContain('roleName:助理龟')
    expect(injection?.text).toContain('忙时消息')
  })

  it('收口 flush：空闲后把排队的消息接着起一轮', () => {
    const running = new Set(['c1'])
    const { started } = fakeHost(running)
    enqueueInjection({
      conversationId: 'c1',
      role: 'tutor',
      text: '排着的活',
      stamp: { channel: 'user', from: { kind: 'user', id: 'user', name: '用户' }, to: { kind: 'role', id: 'tutor', name: '导师龟' }, ts: 1, envelopeId: 'e3' },
      envelopeId: 'e3',
    })
    running.delete('c1')
    flushChannelInbox('c1')
    expect(started).toHaveLength(1)
    expect(started[0]!.text).toBe('排着的活')
  })
})
