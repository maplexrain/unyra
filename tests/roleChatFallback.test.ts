/**
 * Pure-function tests for the role missing-send fallback:
 * - Only the trailing continuous body of the last hop is appended; pre-tool narration / the
 *   half-sent sentence after an error are not treated as the final reply;
 * - The resent envelope always goes through the user private channel with the auto marker, so the
 *   UI shows "auto".
 */
import { describe, expect, it } from 'vitest'
import type { AgentPart, ChannelMessage, Conversation } from '../src/agent/types'
import type { ChatSandboxApi } from '../src/agent/roleWork/types'
import { autoUserReplyEnvelope, createRoleSendGate } from '../src/learn/roleWork/autoReply'
import { trailingTextOf } from '../src/learn/useAgent/turnText'

describe('role 漏发兜底', () => {
  it('只取最后一个 hop 之后、末尾连续的正文', () => {
    const parts: AgentPart[] = [
      { type: 'text', text: '我先查一下。' },
      { type: 'tool', id: 't1', name: 'execute', args: '{}', result: '', ok: true, status: 'done' },
      { type: 'hop' },
      { type: 'thinking', text: '整理结论' },
      { type: 'text', text: '结论：' },
      { type: 'text', text: '已经核对完。' },
    ]
    expect(trailingTextOf(parts)).toBe('结论：已经核对完。')
  })

  it('末尾是工具 / 提示 / 思考时不补发', () => {
    expect(
      trailingTextOf([
        { type: 'text', text: '半截话' },
        { type: 'notice', level: 'warn', text: '请求失败' },
      ]),
    ).toBe('')
    expect(
      trailingTextOf([
        { type: 'hop' },
        { type: 'text', text: '看起来要收口了' },
        { type: 'tool', id: 't1', name: 'execute', args: '{}', result: '', ok: true, status: 'running' },
      ]),
    ).toBe('')
    expect(trailingTextOf([{ type: 'thinking', text: '只有思考' }])).toBe('')
  })

  it('final 成功发送后关闭正文兜底，避免同轮重复输出', async () => {
    const appended: ChannelMessage[] = []
    const chat = {
      send: async (input: { channel: string; text?: string; final?: boolean }) => ({
        ok: true,
        channel: input.channel,
      }),
    } as unknown as ChatSandboxApi
    const gate = createRoleSendGate({
      chat,
      conversationId: 'c1',
      roleId: 'tutor',
      roleName: '导师龟',
      goalId: 'g1',
      getConversation: () =>
        ({
          channels: [
            {
              id: 'in1',
              kind: 'user',
              direction: 'in',
              from: { kind: 'user', id: 'u1', name: '用户' },
              to: { kind: 'agent', id: 'tutor', name: '导师龟' },
              text: '帮我查一下',
              ts: 1,
            },
          ],
        }) as unknown as Conversation,
      appendChannel: (_id, message) => appended.push(message),
    })

    await gate.chat.send({ channel: 'user', text: '查完了，结论是这样。', final: true })
    expect(gate.sentFinalReply).toBe(true)
    // Even if the trailing body does not exactly match what was sent, no another auto may be appended
    expect(gate.appendAutoReply('查完了，结论就是上面说的那样。')).toBe(false)
    expect(appended).toHaveLength(0)
  })

  it('final 发送失败或未标记 final 时，兜底仍然保留', async () => {
    const appended: ChannelMessage[] = []
    let shouldFail = true
    const chat = {
      send: async (input: { channel: string; text?: string; final?: boolean }) =>
        shouldFail ? { ok: false, error: 'network' } : { ok: true, channel: input.channel },
    } as unknown as ChatSandboxApi
    const gate = createRoleSendGate({
      chat,
      conversationId: 'c1',
      roleId: 'tutor',
      roleName: '导师龟',
      goalId: 'g1',
      getConversation: () =>
        ({
          channels: [
            {
              id: 'in1',
              kind: 'user',
              direction: 'in',
              from: { kind: 'user', id: 'u1', name: '用户' },
              to: { kind: 'agent', id: 'tutor', name: '导师龟' },
              text: '帮我查一下',
              ts: 1,
            },
          ],
        }) as unknown as Conversation,
      appendChannel: (_id, message) => appended.push(message),
    })

    await gate.chat.send({ channel: 'user', text: '发送失败', final: true })
    expect(gate.sentFinalReply).toBe(false)
    expect(gate.appendAutoReply('发送失败后的正文。')).toBe(true)

    shouldFail = false
    await gate.chat.send({ channel: 'user', text: '中间进度，不是最终回复。' })
    expect(gate.sentFinalReply).toBe(false)
    expect(gate.appendAutoReply('这才是最终结论。')).toBe(true)
  })

  it('补发信封走 user 私聊并标 auto', () => {
    const envelope = autoUserReplyEnvelope({
      roleId: 'tutor',
      roleName: '导师龟',
      text: '  结论已经整理好。  ',
      goalId: 'g1',
      now: 123,
    })
    expect(envelope.kind).toBe('user')
    expect(envelope.direction).toBe('out')
    expect(envelope.from.id).toBe('tutor')
    expect(envelope.from.name).toBe('导师龟')
    expect(envelope.to.kind).toBe('user')
    expect(envelope.text).toBe('结论已经整理好。')
    expect(envelope.auto).toBe(true)
    expect(envelope.goalId).toBe('g1')
    expect(envelope.ts).toBe(123)
  })

  it('只补用户私聊来源；群聊 / agent / internal_assist 不补', () => {
    const appended: ChannelMessage[] = []
    const chat = {
      send: async (input: { channel: string; text?: string }) => ({ ok: true, channel: input.channel }),
    } as unknown as ChatSandboxApi
    const gate = createRoleSendGate({
      chat,
      conversationId: 'c1',
      roleId: 'tutor',
      roleName: '导师龟',
      goalId: 'g1',
      turnDelivery: () => ({
        files: [{ path: '学习路线', action: 'created' }],
        sources: [],
      }),
      getConversation: () =>
        ({
          channels: [
            {
              id: 'in1',
              kind: 'user',
              direction: 'in',
              from: { kind: 'user', id: 'u1', name: '用户' },
              to: { kind: 'agent', id: 'tutor', name: '导师龟' },
              text: '在吗',
              ts: 1,
            },
          ],
        }) as unknown as Conversation,
      appendChannel: (_id, message) => appended.push(message),
    })

    expect(gate.appendAutoReply('结论已整理好。')).toBe(true)
    expect(appended.at(-1)?.auto).toBe(true)
    expect(appended.at(-1)?.text).toBe('结论已整理好。')
    // The fallback bubble must also carry this turn's delivery ledger; it must not be limited to mind messages
    expect(appended.at(-1)?.delivery?.files[0]?.path).toBe('学习路线')

    const groupGate = createRoleSendGate({
      chat,
      conversationId: 'c1',
      roleId: 'tutor',
      roleName: '导师龟',
      getConversation: () =>
        ({
          channels: [
            {
              id: 'g1',
              kind: 'group',
              direction: 'in',
              from: { kind: 'group', id: 'group', name: '群聊' },
              to: { kind: 'agent', id: 'tutor', name: '导师龟' },
              text: '@导师龟 看一下',
              ts: 1,
            },
          ],
        }) as unknown as Conversation,
      appendChannel: () => {
        throw new Error('群聊来源不应该补进 user 通道')
      },
    })
    expect(groupGate.appendAutoReply('群里的结论。')).toBe(false)

    const assistGate = createRoleSendGate({
      chat,
      conversationId: 'c1',
      roleId: 'tutor',
      roleName: '导师龟',
      getConversation: () =>
        ({
          channels: [
            {
              id: 'a1',
              kind: 'agent',
              direction: 'in',
              from: { kind: 'agent', id: 'researcher', name: '调研龟' },
              to: { kind: 'agent', id: 'tutor', name: '导师龟' },
              text: '补个能力',
              ts: 1,
              replyMode: 'internal_assist',
            },
          ],
        }) as unknown as Conversation,
      appendChannel: () => {
        throw new Error('internal_assist 不应该补进 user 通道')
      },
    })
    expect(assistGate.appendAutoReply('内部结果。')).toBe(false)
  })
})
