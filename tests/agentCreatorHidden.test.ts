/**
 * AgentCreator is temporarily hidden: the implementation stays in the codebase behind
 * AGENT_CREATOR_ENABLED, but it must not appear in any active team surface.
 */
import { describe, expect, it } from 'vitest'
import { AGENT_CREATOR_ENABLED, AGENT_ROLE_IDS, AGENT_VOICES } from '../src/agent/agentSchema'
import { AGENT_ROSTER_ORDER } from '../src/components/learn/agent-team/agentRoster'
import { DEFAULT_GROUP_AGENTS } from '../src/learn/groupBindings'
import { listRegisteredAgents } from '../src/agent/agentListing'
import { DEFAULT_AGENT_SETTINGS } from '../src/agent/settings'
import { normalizePromptFileSettings } from '../src/agent/promptFiles'
import { buildGroupTriageSystemPrompt } from '../src/learn/roleWork/groupTriage'

describe('AgentCreator hidden behind AGENT_CREATOR_ENABLED', () => {
  it('is absent from the active built-in role list, roster order and default group members', () => {
    expect(AGENT_CREATOR_ENABLED).toBe(false)
    expect(AGENT_ROLE_IDS).toEqual(['tutor', 'examiner', 'designer'])
    expect(AGENT_VOICES).toEqual(['tutor', 'examiner', 'designer'])
    expect(AGENT_ROSTER_ORDER).toEqual(['tutor', 'examiner', 'designer'])
    expect(DEFAULT_GROUP_AGENTS).toEqual(['tutor', 'examiner', 'designer'])
  })

  it('is absent from api.agent.list and prompt-file settings', () => {
    const listed = listRegisteredAgents(DEFAULT_AGENT_SETTINGS)
    expect(listed.map((a) => a.id)).not.toContain('creator')
    expect(listed).toHaveLength(3)

    const normalized = normalizePromptFileSettings({
      order: { creator: { role: ['x'] }, tutor: { role: ['a'] } },
      disabled: { creator: { role: ['b'] } },
    })
    expect(normalized.order?.creator).toBeUndefined()
    expect(normalized.disabled?.creator).toBeUndefined()
    expect(normalized.order?.tutor).toEqual({ role: ['a'] })
  })

  it('is not suggested as a group-triage target', () => {
    const prompt = buildGroupTriageSystemPrompt([])
    expect(prompt).not.toContain('creator')
    expect(prompt).toContain('tutor')
  })
})
