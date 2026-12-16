/**
 * Content generation must go through group chat: tasks sent from the canvas side land
 * in the group chat flow and wake up the @-mentioned role.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { emptyLearnStore } from '../../src/learn/store/empty'
import { getGroupChatMessages } from '../../src/learn/groupChat'
import { sendGroupTask } from '../../src/learn/roleWork/groupTask'
import { setRoleWorkDispatcher, type RoleWorkDispatcher } from '../../src/learn/roleWork/dispatch'

const starts: Array<{ role: string; text: string }> = []
const appends: string[] = []

function fakeDispatcher(): RoleWorkDispatcher {
  return {
    isConversationRunning: () => false,
    resolveRoleConversation: () => 'c1',
    startRoleTurn: (req) => starts.push({ role: req.role, text: req.text }),
    appendChannel: (_id, envelope) => appends.push(envelope.id),
  }
}

afterEach(() => {
  setRoleWorkDispatcher(null)
  starts.length = 0
  appends.length = 0
})

describe('sendGroupTask', () => {
  it('落一条群聊消息，并唤醒被 @ 的 tutor role', () => {
    setRoleWorkDispatcher(() => fakeDispatcher())
    const store = emptyLearnStore()
    store.goals = [{ id: 'g1', title: '机器学习', question: '', rootNodeId: null, createdAt: 1, updatedAt: 1 }]
    const set = vi.fn()
    const r = sendGroupTask({
      store,
      set,
      goalId: 'g1',
      role: 'tutor',
      text: '给这份讲义补内容',
    })
    expect(r?.roleName).toBeTruthy()
    const groupMessages = getGroupChatMessages().filter((m) => m.text === '给这份讲义补内容')
    expect(groupMessages).toHaveLength(1)
    expect(groupMessages[0]?.mention?.kind).toBe('role')
    expect(starts).toHaveLength(1)
    expect(starts[0]?.role).toBe('tutor')
    expect(appends).toHaveLength(1)
  })

  it('空正文不发', () => {
    expect(sendGroupTask({ store: emptyLearnStore(), set: vi.fn(), goalId: 'g1', role: 'tutor', text: '  ' })).toBeNull()
  })
})
