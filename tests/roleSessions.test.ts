// @vitest-environment node
/**
 * role session singleton: under one goal, a role reuses only one session; a deterministic id is persisted only when none exists;
 * the single historical session that used a random id must also be claimed, no extra session opened.
 */
import { describe, expect, it } from 'vitest'
import type { Conversation } from '../src/agent/types'
import type { LearnStore } from '../src/learn/types'
import {
  ensureRoleConversation,
  roleConversationId,
  roleConversationsOfGoal,
  roleOfConversation,
} from '../src/learn/roleWork/roles'

const empty = { conversations: [] } as unknown as LearnStore

function withConv(conv: Conversation): LearnStore {
  return { conversations: [conv] } as unknown as LearnStore
}

describe('roleOfConversation', () => {
  it('voice 缺失时按确定性会话 id 认 role，不能把设计龟误判成导师', () => {
    const designer = { id: 'cv:designer:goal-1', goalId: 'goal-1', messages: [] } as unknown as Conversation
    const tutor = { id: 'cv:tutor:goal-1', goalId: 'goal-1', messages: [] } as unknown as Conversation
    expect(roleOfConversation(designer)).toBe('designer')
    expect(roleOfConversation(tutor)).toBe('tutor')
  })

  it('显式 voice 优先于 id；两者都没有时默认导师', () => {
    const legacy = { id: 'c-random', voice: 'examiner', goalId: 'goal-1', messages: [] } as unknown as Conversation
    expect(roleOfConversation(legacy)).toBe('examiner')
    expect(roleOfConversation({ id: 'c-random', messages: [] } as unknown as Conversation)).toBe('tutor')
  })

  it('找导师时不会被最近更新的设计龟旧会话截胡', () => {
    const designer = {
      id: 'cv:designer:goal-1',
      goalId: 'goal-1',
      messages: [],
      createdAt: 1,
      updatedAt: 99_999,
    } as unknown as Conversation
    const store = withConv(designer)
    expect(roleConversationsOfGoal(store, 'goal-1', 'tutor')).toEqual([])
    expect(ensureRoleConversation(store, 'tutor', 'goal-1').conversationId).toBe(roleConversationId('goal-1', 'tutor'))
  })
})

describe('ensureRoleConversation', () => {
  it('同一目标第一次落确定性 id，第二次原样复用', () => {
    const first = ensureRoleConversation(empty, 'examiner', 'goal-1')
    expect(first.conversationId).toBe(roleConversationId('goal-1', 'examiner'))
    expect(first.store.conversations).toHaveLength(1)
    expect(first.store.conversations[0].voice).toBe('examiner')

    const second = ensureRoleConversation(first.store, 'examiner', 'goal-1')
    expect(second.conversationId).toBe(first.conversationId)
    expect(second.store).toBe(first.store)
    expect(second.store.conversations).toHaveLength(1)
  })

  it('历史随机 id 的唯一一段认领为当前会话，不再新建', () => {
    const legacy: Conversation = {
      id: 'c-old-examiner',
      goalId: 'goal-2',
      voice: 'examiner',
      messages: [],
      createdAt: 1,
      updatedAt: 2,
    }
    const ensured = ensureRoleConversation(withConv(legacy), 'examiner', 'goal-2')
    expect(ensured.conversationId).toBe('c-old-examiner')
    expect(ensured.store.conversations).toHaveLength(1)
  })

  it('别的 role / 别的目标的会话不算数', () => {
    const otherRole: Conversation = {
      id: 'c-designer',
      goalId: 'goal-3',
      voice: 'designer',
      messages: [],
      createdAt: 1,
      updatedAt: 2,
    }
    const otherGoal: Conversation = {
      id: 'c-examiner',
      goalId: 'goal-4',
      voice: 'examiner',
      messages: [],
      createdAt: 1,
      updatedAt: 2,
    }
    const ensured = ensureRoleConversation(withConv(otherRole), 'examiner', 'goal-3')
    expect(ensured.store.conversations).toHaveLength(2)
    expect(ensured.conversationId).toBe(roleConversationId('goal-3', 'examiner'))

    const ensured2 = ensureRoleConversation({ conversations: [otherRole, otherGoal] } as unknown as LearnStore, 'examiner', 'goal-3')
    expect(ensured2.store.conversations).toHaveLength(3)
    expect(ensured2.conversationId).toBe(roleConversationId('goal-3', 'examiner'))
  })
})
