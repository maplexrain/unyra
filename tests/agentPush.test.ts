import { describe, expect, it } from 'vitest'
import {
  AGENT_PUSH_MAX_COLUMNS,
  agentPushPreview,
  buildAgentPushPayload,
  decodeAgentPushTag,
  encodeAgentPushTag,
  shouldPushAgentMessage,
} from '../src/lib/agentPush'

describe('agentPushPreview', () => {
  it('flattens whitespace to a single line and keeps short messages intact', () => {
    expect(agentPushPreview('第一行\n第二行\r\n  第三行')).toBe('第一行 第二行 第三行')
  })

  it('clips long Chinese messages to about two lines in columns with an ellipsis', () => {
    const raw = '这是一条很长的智能体消息，'.repeat(12)
    const preview = agentPushPreview(raw)
    expect(preview.endsWith('…')).toBe(true)
    expect(preview).not.toContain('\n')
    // Each CJK char is 2 columns: 84 columns = 42 chars plus the ellipsis
    expect([...preview].length).toBe(AGENT_PUSH_MAX_COLUMNS / 2 + 1)
  })

  it('uses the short report before the --- divider and strips markdown artifacts', () => {
    const raw = '**完成** 了[文档](https://example.com)\n\n---\n\n详细报告'
    expect(agentPushPreview(raw)).toBe('**完成** 了文档')
  })

  it('falls back to a generic preview for empty content', () => {
    expect(agentPushPreview('   \n ')).toBe('发来一条新消息')
  })
})

describe('agentPush payload and tags', () => {
  it('builds a group-mention title and encodes the click target', () => {
    const payload = buildAgentPushPayload({
      name: '数学导师',
      text: '来一起看看这道题',
      target: { kind: 'group', goalId: 'g1', messageId: 'm2' },
    })
    expect(payload.title).toBe('数学导师 在群聊里 @了你')
    expect(payload.body).toBe('来一起看看这道题')
    expect(decodeAgentPushTag(payload.tag)).toEqual({ kind: 'group', goalId: 'g1', messageId: 'm2' })
  })

  it('builds a direct-message title and round-trips a conversation target', () => {
    const target = { kind: 'conversation' as const, goalId: 'g1', conversationId: 'c9' }
    const payload = buildAgentPushPayload({ name: '英语导师', text: '作业改好了', target })
    expect(payload.title).toBe('英语导师 发来新消息')
    expect(decodeAgentPushTag(payload.tag)).toEqual(target)
    expect(decodeAgentPushTag(encodeAgentPushTag(target))).toEqual(target)
  })

  it('ignores missing, foreign or malformed tags', () => {
    expect(decodeAgentPushTag(undefined)).toBeNull()
    expect(decodeAgentPushTag('other:tag')).toBeNull()
    expect(decodeAgentPushTag('agent:not-json')).toBeNull()
    expect(decodeAgentPushTag('agent:{"kind":"group","goalId":1}')).toBeNull()
  })
})

describe('shouldPushAgentMessage', () => {
  it('suppresses pushes only when on the agent page and the app is focused and visible', () => {
    expect(shouldPushAgentMessage({ agentPageActive: true, hasFocus: true, hidden: false })).toBe(false)
    expect(shouldPushAgentMessage({ agentPageActive: false, hasFocus: true, hidden: false })).toBe(true)
    expect(shouldPushAgentMessage({ agentPageActive: true, hasFocus: false, hidden: false })).toBe(true)
    expect(shouldPushAgentMessage({ agentPageActive: true, hasFocus: true, hidden: true })).toBe(true)
  })
})