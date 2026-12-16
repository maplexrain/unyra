// @vitest-environment happy-dom
/**
 * External agent conversation identity: voice reuses tutor, but agentId is the real identity.
 *
 * Past incident: normalizeConversation only read and never wrote voice / agentId; after a restart
 * the external conversation degraded into the tutor, and clicking an external agent in the roster
 * still showed the tutor, appearing as "cannot be selected".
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
    // tutor is the default voice and need not be written back; the external identity is carried entirely by agentId
    expect(conv?.voice).toBeUndefined()
    expect(conv?.agentId).toBe('新智能体')
    expect(roleOfConversation(conv)).toBe('新智能体')
  })
})
