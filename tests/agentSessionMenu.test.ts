/**
 * "More → Conversations" submenu model: lists this agent's direct conversations only
 * (group-used conversations belong to the global roster group list, not this direct switcher).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import { hydrateGroupChat } from '../src/learn/groupChat'
import { createGoalInStore } from '../src/learn/v4/goalOps'
import { createDirectConversation } from '../src/learn/roleWork/roles'
import { buildAgentSessionMenu } from '../src/components/learn/workspace/agentSessionMenu'
import type { LearnStore } from '../src/learn/types'

describe('agent direct session menu model', () => {
  beforeEach(async () => {
    await hydrateGroupChat(null)
  })

  it('lists only direct conversations, marks the active one and routes select/new actions', () => {
    let store: LearnStore = emptyLearnStore()
    const first = createGoalInStore(store, { title: '高等数学' })
    if (!first.ok) throw new Error(first.error)
    store = first.store
    const second = createGoalInStore(store, { title: '线性代数' })
    if (!second.ok) throw new Error(second.error)
    store = second.store

    const made = createDirectConversation(store, 'tutor', 1_700_000_000_000)
    store = made.store

    const openConversation = vi.fn()
    const newDirectConversation = vi.fn()
    const deleteConversation = vi.fn()
    const openGroup = vi.fn()
    const menu = buildAgentSessionMenu(store, 'tutor', made.conversationId, {
      openConversation,
      newDirectConversation,
      deleteConversation,
      openGroup,
      activeGroupId: null,
      groups: [
        { id: 'grp-goal', name: '高等数学', goalId: first.goal.id, active: false, preview: '不应显示的群消息', lastMessageAt: 0 },
        { id: 'grp-free', name: '自由讨论组', goalId: null, active: false, preview: '也不应显示', lastMessageAt: 0 },
      ],
    })

    expect(menu.conversations.map((c) => c.id)).toEqual([made.conversationId])
    // No content yet: the direct item is marked non-deletable.
    expect(menu.conversations[0]?.deletable).toBe(false)
    // Group conversations for the goals are not mixed into the direct switcher.
    expect(menu.conversations.map((c) => c.id)).not.toContain(`cv:tutor:${first.goal.id}`)
    expect(menu.conversations.map((c) => c.id)).not.toContain(`cv:tutor:${second.goal.id}`)
    expect(menu.activeId).toBe(made.conversationId)
    // Session switcher also lists group chat sessions (contexts), never message previews.
    expect(menu.groupChats?.map((g) => g.id)).toEqual(['grp-goal', 'grp-free'])
    expect(menu.groupChats?.map((g) => g.label)).toEqual(['高等数学', '自由讨论组'])
    expect(JSON.stringify(menu)).not.toContain('不应显示的群消息')
    expect(menu.activeGroupId).toBeNull()

    menu.onSelect(made.conversationId)
    expect(openConversation).toHaveBeenCalledWith(made.conversationId)
    menu.onSelectGroup?.('grp-free')
    expect(openGroup).toHaveBeenCalledWith('grp-free')
    menu.onDeleteConversation?.(made.conversationId)
    expect(deleteConversation).toHaveBeenCalledWith(made.conversationId)
    menu.onNew()
    expect(newDirectConversation).toHaveBeenCalledWith('tutor')
  })

  it('marks a direct chat deletable once it has content, and highlights the active group context', () => {
    let store: LearnStore = emptyLearnStore()
    const made = createDirectConversation(store, 'tutor', 1_700_000_000_000)
    store = {
      ...made.store,
      conversations: made.store.conversations.map((c) => ({
        ...c,
        // A non-empty direct chat carries a channel message.
        channels: [{ id: 'c1', kind: 'user', direction: 'in', from: { kind: 'user', id: 'u1', name: 'U' }, to: { kind: 'role', id: 'tutor', name: 'T' }, text: 'hi', ts: 1 }],
      })),
    }
    const actions = {
      openConversation: vi.fn(),
      newDirectConversation: vi.fn(),
      openGroup: vi.fn(),
    }
    let menu = buildAgentSessionMenu(store, 'tutor', made.conversationId, actions)
    expect(menu.conversations[0]?.deletable).toBe(true)

    const groupConv = createDirectConversation(store, 'tutor', 1_700_000_000_001)
    store = {
      ...groupConv.store,
      conversations: groupConv.store.conversations.map((c) =>
        c.id === groupConv.conversationId ? { ...c, groupId: 'grp-1', goalId: 'goal-1' } : c,
      ),
    }
    menu = buildAgentSessionMenu(store, 'tutor', groupConv.conversationId, {
      ...actions,
      activeGroupId: null,
      groups: [{ id: 'grp-1', name: '高等数学', goalId: 'goal-1', active: false, preview: '', lastMessageAt: 0 }],
    })
    expect(menu.activeGroupId).toBe('grp-1')
    // Group-bound conversations never leak into the direct conversation list.
    expect(menu.conversations.map((c) => c.id)).toEqual([made.conversationId])
  })
})
