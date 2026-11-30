// @vitest-environment happy-dom
/**
 * 外部智能体会话身份：voice 复用的是 tutor，但 agentId 才是实体身份。
 *
 * 历史事故：normalizeConversation 只读不写 voice / agentId，重启后外部会话退化成导师，
 * 名册里点外部智能体看到的仍是导师，表现为「无法选中」。
 */
import { describe, expect, it } from 'vitest'
import { normalizeConversation } from '../src/learn/store/normalize/conversation'
import { roleOfConversation } from '../src/learn/roleWork/roles'

describe('外部智能体会话身份', () => {
  it('载入时保留 voice 与 agentId，仍能定位回外部实体', () => {
    const conv = normalizeConversation(
      {
        id: 'cv:新智能体:goal-1',
        goalId: 'goal-1',
        voice: 'tutor',
        agentId: '新智能体',
        messages: [],
        createdAt: 1,
        updatedAt: 2,
      },
      new Set(['goal-1']),
      () => '',
    )
    expect(conv).toBeTruthy()
    // tutor 是缺省 voice，不必写回；外部身份完全由 agentId 承载
    expect(conv?.voice).toBeUndefined()
    expect(conv?.agentId).toBe('新智能体')
    expect(roleOfConversation(conv)).toBe('新智能体')
  })
})
