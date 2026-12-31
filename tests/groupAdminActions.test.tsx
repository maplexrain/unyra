// @vitest-environment happy-dom
/**
 * Group-chat administration: independent group creation with built-in conversations, avatar
 * updates, member add/remove (built-ins protected in goal groups), and deletion semantics.
 */
import { act, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentProfileId } from '../src/agent/agentSchema'
import { emptyLearnStore } from '../src/learn/store/empty'
import { createGoalInStore } from '../src/learn/v4/goalOps'
import { getGroupChat, hydrateGroupChat } from '../src/learn/groupChat'
import type { LearnStore } from '../src/learn/types'
import { useGroupAdminActions } from '../src/components/learn/workspace/useGroupAdminActions'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

function mountAdmin(initial: LearnStore) {
  let latest = initial
  const set = (s: LearnStore) => {
    latest = s
  }
  const onToast = vi.fn()
  const onGroupDeleted = vi.fn()
  const apiRef: { current: ReturnType<typeof useGroupAdminActions> | null } = { current: null }
  function Probe() {
    const value = useGroupAdminActions({ getLatest: () => latest, set, onToast, onGroupDeleted })
    useEffect(() => {
      apiRef.current = value
    })
    return null
  }
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => {
    root.render(<Probe />)
  })
  return {
    api: () => apiRef.current!,
    store: () => latest,
    onToast,
    onGroupDeleted,
    cleanup: () => {
      act(() => root.unmount())
      host.remove()
    },
  }
}

describe('group admin actions', () => {
  beforeEach(async () => {
    await hydrateGroupChat(null)
  })

  it('creates empty independent group chats with numbered names and no default agents, then deletes them', () => {
    const scope = mountAdmin(emptyLearnStore())
    let id = ''
    act(() => {
      id = scope.api().createGroupChat()
    })
    const group = getGroupChat(id)
    expect(group?.goalId).toBeNull()
    expect(group?.name).toBe('New group chat [1]')
    expect(group?.agentIds).toEqual([])
    expect(scope.store().lastGroupChatId).toBe(id)
    expect(scope.store().conversations.filter((c) => c.groupId === id)).toHaveLength(0)

    let secondId = ''
    act(() => {
      secondId = scope.api().createGroupChat()
    })
    expect(getGroupChat(secondId)?.name).toBe('New group chat [2]')

    act(() => scope.api().setAvatar(id, 'groups/x/avatar-1.png'))
    expect(getGroupChat(id)?.avatar).toBe('groups/x/avatar-1.png')

    act(() => scope.api().deleteGroup(id))
    expect(getGroupChat(id)).toBeUndefined()
    expect(scope.store().conversations.some((c) => c.groupId === id)).toBe(false)
    expect(scope.store().lastGroupChatId).toBe(secondId)
    expect(scope.onGroupDeleted).toHaveBeenCalledWith(id)
    expect(scope.onToast).toHaveBeenCalled()
    act(() => scope.api().deleteGroup(secondId))
    expect(scope.store().lastGroupChatId).toBeNull()
    scope.cleanup()
  })

  it('adds/removes external members, protects built-in agents in goal groups, and deletes the goal with a goal-bound group', () => {
    const created = createGoalInStore(emptyLearnStore(), { title: '高数' })
    if (!created.ok) throw new Error(created.error)
    const scope = mountAdmin(created.store)
    const goalId = created.goal.id
    const extId = 'ext-writer' as AgentProfileId

    act(() => scope.api().addMember(goalId, extId))
    expect(getGroupChat(goalId)?.agentIds).toContain(extId)
    expect(scope.store().conversations.some((c) => c.groupId === goalId && c.agentId === extId)).toBe(true)

    act(() => scope.api().removeMember(goalId, 'tutor'))
    expect(getGroupChat(goalId)?.agentIds).toContain('tutor')

    act(() => scope.api().removeMember(goalId, extId))
    expect(getGroupChat(goalId)?.agentIds).not.toContain(extId)
    expect(scope.store().conversations.find((c) => c.agentId === extId)?.groupId).toBeUndefined()

    act(() => scope.api().deleteGroup(goalId))
    expect(getGroupChat(goalId)).toBeUndefined()
    expect(scope.store().goals.some((g) => g.id === goalId)).toBe(false)
    expect(scope.store().conversations.some((c) => c.goalId === goalId)).toBe(false)
    expect(scope.onGroupDeleted).toHaveBeenCalledWith(goalId)
    scope.cleanup()
  })

  it('removes built-in agents from independent groups without affecting their history silently', () => {
    const scope = mountAdmin(emptyLearnStore())
    let id = ''
    act(() => {
      id = scope.api().createGroupChat()
    })
    act(() => scope.api().addMember(id, 'tutor'))
    act(() => scope.api().addMember(id, 'examiner'))
    act(() => scope.api().addMember(id, 'designer'))
    const before = scope.store().conversations.find((c) => c.groupId === id && c.voice === 'tutor')
    expect(before).toBeTruthy()
    act(() => scope.api().removeMember(id, 'tutor'))
    expect(getGroupChat(id)?.agentIds).toEqual(['examiner', 'designer'])
    const conv = scope.store().conversations.find((c) => c.id === before!.id)
    expect(conv?.groupId).toBeUndefined()
    expect(scope.store().conversations.some((c) => c.id === before!.id)).toBe(true)
    scope.cleanup()
  })
})
