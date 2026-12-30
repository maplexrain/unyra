// @vitest-environment happy-dom
/**
 * Private chat session switching: selecting an agent defaults to an unassociated private
 * conversation (never auto-picking a group conversation), while the conversation switcher can
 * explicitly open any conversation owned by that agent.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'
import { hydrateGroupChat, ensureGroupChat } from '../src/learn/groupChat'
import { bindAgentToGroup } from '../src/learn/groupBindings'
import { useAgentConversationActions } from '../src/components/learn/workspace/useAgentConversationActions'

describe('agent private session switching', () => {
  beforeEach(async () => {
    await hydrateGroupChat(null)
  })
  afterEach(async () => {
    await hydrateGroupChat(null)
  })

  it('defaults to a fresh unassociated conversation even when the agent only has a group session, then can switch to it', () => {
    ensureGroupChat({ id: 'grp-1', goalId: null, agentIds: [] })
    let store: LearnStore = emptyLearnStore()
    const bound = bindAgentToGroup(store, 'grp-1', 'tutor')
    store = bound.store
    expect(store.conversations).toHaveLength(1)
    expect(store.conversations[0]?.groupId).toBe('grp-1')

    // Bind hook state through a tiny probe component
    let api: ReturnType<typeof useAgentConversationActions> | null = null
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(function Probe() {
          api = useAgentConversationActions({
            getLatest: () => store,
            set: (next) => {
              store = next
            },
          })
          return null
        }),
      )
    })

    act(() => {
      api!.openAgentPrivate('tutor')
    })
    // A new unassociated private conversation was created and opened as a direct conv tab.
    const privateConv = store.conversations.find((c) => c.id === store.activeConversationId)!
    expect(privateConv.id).not.toBe(bound.conversationId)
    expect(privateConv.groupId).toBeUndefined()
    expect(privateConv.goalId).toBeUndefined()
    expect(store.agentActiveTab).toBe('cv:' + privateConv.id)

    // The existing group conversation remains explicitly switchable from private chat.
    act(() => {
      api!.openConversation(bound.conversationId)
    })
    expect(store.activeConversationId).toBe(bound.conversationId)
    expect(store.agentActiveTab).toBe('cv:' + bound.conversationId)

    // Selecting the agent again returns to the unassociated private conversation (reused, not duplicated).
    act(() => {
      api!.openAgentPrivate('tutor')
    })
    expect(store.activeConversationId).toBe(privateConv.id)
    expect(store.conversations.filter((c) => !c.groupId && !c.goalId)).toHaveLength(1)

    // "New private chat" always creates another unassociated conversation.
    let createdId = ''
    act(() => {
      createdId = api!.newPrivateConversation('tutor')
    })
    expect(createdId).not.toBe(privateConv.id)
    expect(store.activeConversationId).toBe(createdId)
    expect(store.agentActiveTab).toBe('cv:' + createdId)
    expect(store.conversations.filter((c) => !c.groupId && !c.goalId)).toHaveLength(2)
    act(() => root.unmount())
  })
})
