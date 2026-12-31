// @vitest-environment happy-dom
/**
 * Private chat session switching: selecting an agent defaults to an unassociated private
 * conversation (never auto-picking a group conversation). The switcher can open a group chat's
 * context inside the current private chat; the composer keeps sending through the private channel.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'
import { hydrateGroupChat, ensureGroupChat } from '../src/learn/groupChat'
import { bindAgentToGroup } from '../src/learn/groupBindings'
import { useAgentConversationActions } from '../src/components/learn/workspace/useAgentConversationActions'

const message = (id: string) => ({ id, role: 'user' as const, parts: [{ type: 'text' as const, text: 'hello' }], ts: 1 })

function withMessage(store: LearnStore, conversationId: string): LearnStore {
  return {
    ...store,
    conversations: store.conversations.map((c) =>
      c.id === conversationId ? { ...c, messages: [...(c.messages ?? []), message('m-' + conversationId)] } : c,
    ),
  }
}

describe('agent private session switching', () => {
  beforeEach(async () => {
    await hydrateGroupChat(null)
  })
  afterEach(async () => {
    await hydrateGroupChat(null)
  })

  it('reuses and protects empty private chats, replaces the sole deleted private chat, and opens a group context inside private chat', () => {
    ensureGroupChat({ id: 'grp-1', goalId: null, agentIds: [] })
    let store: LearnStore = emptyLearnStore()
    const bound = bindAgentToGroup(store, 'grp-1', 'tutor')
    store = bound.store
    expect(store.conversations).toHaveLength(1)
    expect(store.conversations[0]?.groupId).toBe('grp-1')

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
    const private1 = store.conversations.find((c) => c.id === store.activeConversationId)!
    expect(private1.id).not.toBe(bound.conversationId)
    expect(private1.groupId).toBeUndefined()
    expect(private1.goalId).toBeUndefined()
    expect(store.agentActiveTab).toBe('cv:' + private1.id)

    // "New private chat" reuses the existing empty private conversation instead of stacking duplicates.
    let createdId = ''
    act(() => {
      createdId = api!.newPrivateConversation('tutor')
    })
    expect(createdId).toBe(private1.id)
    expect(store.conversations.filter((c) => !c.groupId && !c.goalId)).toHaveLength(1)

    // Once it has content, New creates a fresh empty private chat; clicking New again reuses it.
    store = withMessage(store, private1.id)
    act(() => {
      createdId = api!.newPrivateConversation('tutor')
    })
    expect(createdId).not.toBe(private1.id)
    expect(store.activeConversationId).toBe(createdId)
    expect(store.agentActiveTab).toBe('cv:' + createdId)
    expect(store.conversations.filter((c) => !c.groupId && !c.goalId)).toHaveLength(2)
    act(() => {
      expect(api!.newPrivateConversation('tutor')).toBe(createdId)
    })
    expect(store.conversations.filter((c) => !c.groupId && !c.goalId)).toHaveLength(2)

    // An empty private chat can never be deleted: it stays and remains active.
    act(() => {
      api!.deletePrivateConversation(createdId)
    })
    expect(store.conversations.some((c) => c.id === createdId)).toBe(true)
    expect(store.activeConversationId).toBe(createdId)
    expect(store.agentActiveTab).toBe('cv:' + createdId)

    // Once non-empty, deleting the active private chat switches to the other existing private chat.
    store = withMessage(store, createdId)
    act(() => {
      api!.deletePrivateConversation(createdId)
    })
    expect(store.conversations.some((c) => c.id === createdId)).toBe(false)
    expect(store.conversations.filter((c) => !c.groupId && !c.goalId)).toHaveLength(1)
    expect(store.activeConversationId).toBe(private1.id)
    expect(store.agentActiveTab).toBe('cv:' + private1.id)
    expect((store.agentTabs ?? []).some((tab) => tab.kind === 'conv' && tab.conversationId === createdId)).toBe(false)

    // Deleting the only (non-empty) private chat immediately creates a fresh empty private chat.
    act(() => {
      api!.deletePrivateConversation(private1.id)
    })
    const replacement = store.conversations.find((c) => c.id === store.activeConversationId)!
    expect(replacement.id).not.toBe(private1.id)
    expect(replacement.groupId).toBeUndefined()
    expect(replacement.goalId).toBeUndefined()
    expect(replacement.messages).toEqual([])
    expect(store.conversations.some((c) => c.id === private1.id)).toBe(false)
    expect(store.conversations.filter((c) => !c.groupId && !c.goalId)).toHaveLength(1)
    expect(store.agentActiveTab).toBe('cv:' + replacement.id)
    expect((store.agentTabs ?? []).some((tab) => tab.kind === 'conv' && tab.conversationId === private1.id)).toBe(false)
    expect((store.agentTabs ?? []).some((tab) => tab.kind === 'conv' && tab.conversationId === replacement.id)).toBe(true)

    // The newly created replacement is empty too, so it is protected as well.
    act(() => {
      api!.deletePrivateConversation(replacement.id)
    })
    expect(store.activeConversationId).toBe(replacement.id)
    expect(store.conversations.some((c) => c.id === replacement.id)).toBe(true)

    // Selecting the group chat opens its existing conversation context as a conv tab inside private chat.
    let openedGroupId = ''
    act(() => {
      openedGroupId = api!.openGroupConversation('tutor', 'grp-1', null)
    })
    expect(openedGroupId).toBe(bound.conversationId)
    expect(store.activeConversationId).toBe(bound.conversationId)
    expect(store.agentActiveTab).toBe('cv:' + bound.conversationId)
    expect(store.conversations.filter((c) => c.id === bound.conversationId)).toHaveLength(1)
    expect(store.conversations.filter((c) => c.groupId === 'grp-1')).toHaveLength(1)

    // An independent group without an agent context creates one lazily and opens it the same way.
    ensureGroupChat({ id: 'grp-free', goalId: null, agentIds: [] })
    let independentConvId = ''
    act(() => {
      independentConvId = api!.openGroupConversation('tutor', 'grp-free', null)
    })
    const independentConv = store.conversations.find((c) => c.id === independentConvId)!
    expect(independentConv.groupId).toBe('grp-free')
    expect(independentConv.goalId).toBeUndefined()
    expect(store.activeConversationId).toBe(independentConvId)
    expect(store.agentActiveTab).toBe('cv:' + independentConvId)
    // Opening group contexts does not touch the private chat list.
    expect(store.conversations.filter((c) => !c.groupId && !c.goalId)).toHaveLength(1)
    expect(store.activeConversationId).not.toBe(replacement.id)

    act(() => root.unmount())
  })
})
