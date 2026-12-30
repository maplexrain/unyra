/**
 * "More → Conversations" submenu model: lists this agent's private conversations only
 * (group-used conversations belong to the global roster group list, not this private switcher).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import { hydrateGroupChat } from '../src/learn/groupChat'
import { createGoalInStore } from '../src/learn/v4/goalOps'
import { createPrivateConversation } from '../src/learn/roleWork/roles'
import { buildAgentSessionMenu } from '../src/components/learn/workspace/agentSessionMenu'
import type { LearnStore } from '../src/learn/types'

describe('agent private session menu model', () => {
  beforeEach(async () => {
    await hydrateGroupChat(null)
  })

  it('lists only private conversations, marks the active one and routes select/new actions', () => {
    let store: LearnStore = emptyLearnStore()
    const first = createGoalInStore(store, { title: '高等数学' })
    if (!first.ok) throw new Error(first.error)
    store = first.store
    const second = createGoalInStore(store, { title: '线性代数' })
    if (!second.ok) throw new Error(second.error)
    store = second.store

    const made = createPrivateConversation(store, 'tutor', 1_700_000_000_000)
    store = made.store

    const openConversation = vi.fn()
    const newPrivateConversation = vi.fn()
    const menu = buildAgentSessionMenu(store, 'tutor', made.conversationId, {
      openConversation,
      newPrivateConversation,
    })

    expect(menu.conversations.map((c) => c.id)).toEqual([made.conversationId])
    // Group conversations for the goals are not mixed into the private switcher.
    expect(menu.conversations.map((c) => c.id)).not.toContain(`cv:tutor:${first.goal.id}`)
    expect(menu.conversations.map((c) => c.id)).not.toContain(`cv:tutor:${second.goal.id}`)
    expect(menu.activeId).toBe(made.conversationId)

    menu.onSelect(made.conversationId)
    expect(openConversation).toHaveBeenCalledWith(made.conversationId)
    menu.onNew()
    expect(newPrivateConversation).toHaveBeenCalledWith('tutor')
  })
})
