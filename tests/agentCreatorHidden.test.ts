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
import { isRetiredVoiceConversation } from '../src/agent/agentProfile'
import { agentConversations, roleOfConversation } from '../src/learn/roleWork/roles'
import { emptyLearnStore } from '../src/learn/store/empty'
import { normalizeLearnStore } from '../src/learn/store/normalize'
import { mergeConversations, readAgentConversations } from '../src/learn/v4/sidecars'
import { buildAgentSessionMenu } from '../src/components/learn/workspace/agentSessionMenu'
import type { Conversation } from '../src/agent/types'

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

  it('drops hidden creator conversations instead of letting tutor claim them', () => {
    const id = '142a93fd-7279-4589-9643-0b2deb359780'
    const conv = { id, voice: 'creator', messages: [], createdAt: 1, updatedAt: 2 } as unknown as Conversation
    expect(isRetiredVoiceConversation(conv)).toBe(true)
    // Even when inspected directly, a creator conversation is never reclassified as tutor.
    expect(roleOfConversation(conv)).toBe('creator')

    const normalized = normalizeLearnStore({
      ...emptyLearnStore(),
      conversations: [conv, { ...conv }],
      activeConversationId: id,
      agentTabs: [{ kind: 'conv', conversationId: id }],
      agentActiveTab: `cv:${id}`,
    })!
    expect(normalized.conversations).toEqual([])
    expect(normalized.activeConversationId).toBeNull()
    expect(normalized.agentTabs ?? []).toEqual([])
  })

  it('dedupes conversation ids across sidecars, store normalization and the session menu', async () => {
    const conv = { id: 'tutor-direct-1', voice: 'tutor', messages: [], createdAt: 1, updatedAt: 2 } as unknown as Conversation
    const base = emptyLearnStore()

    expect(mergeConversations(base, [conv, { ...conv }]).conversations).toHaveLength(1)

    const storage = {
      listDir: async () => [
        { name: 'creator', dir: true },
        { name: 'tutor', dir: true },
      ],
      readJson: async <T,>(rel: string) =>
        ({ conversations: rel.includes('/creator/') ? [conv] : [conv, { ...conv }] }) as unknown as T,
    }
    expect(await readAgentConversations(storage)).toHaveLength(1)

    const duplicated = { ...base, conversations: [conv, { ...conv }] }
    expect(agentConversations(duplicated, 'tutor')).toHaveLength(1)
    const menu = buildAgentSessionMenu(duplicated, 'tutor', conv.id, {
      openConversation: () => {},
      newDirectConversation: () => {},
    })
    expect(menu.conversations.map((c) => c.id)).toEqual([conv.id])
  })
})
