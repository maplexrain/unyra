/**
 * Verifies the role system prompt really prepends the Skill index every turn.
 * This only mocks the index and rescan entry, checking agentPrompt's assembly order; it
 * does not re-test scanning.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../src/agent/skillStore', () => ({
  skillIndexSection: vi.fn(() => '<role_skill_index>MOCK</role_skill_index>'),
  touchAgentSkills: vi.fn(),
}))

import { assembleTurnEntry } from '../src/learn/useAgent/agentPrompt'
import type { Conversation } from '../src/agent/types'

describe('role 系统提示词装配', () => {
  it('每轮把 Skill 轻量索引拼进 role system', () => {
    const conv: Conversation = {
      id: 'c1',
      goalId: 'g1',
      messages: [],
      createdAt: 0,
      updatedAt: 0,
    }
    const out = assembleTurnEntry({
      trimmed: '你好',
      hidden: false,
      attached: { images: [] },
      attachedFiles: { files: [] },
      assistantId: 'a1',
      voice: 'tutor',
      conv,
    })
    expect(out.teacherSystem).toContain('<role_skill_index>MOCK</role_skill_index>')
  })
})
