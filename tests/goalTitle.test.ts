import { describe, expect, it, vi } from 'vitest'
import { makeV4Store, goalRecord } from './v4/storeFixture'
import type { LearnStore } from '../src/learn/types'

vi.mock('../src/learn/title', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/learn/title')>()
  return {
    ...actual,
    // This only verifies the fallback when the model is unavailable plus the placeholder-name judgment; no real AI request is sent
    generateGoalTitle: vi.fn(async () => {
      throw new Error('no model')
    }),
  }
})

import { fallbackGoalTitle, isUntitledGoalTitle, maybeAutoNameGoal } from '../src/learn/goalTitle'

describe('目标自动命名', () => {
  it('只认默认占位名，不碰用户自己取的名字', () => {
    expect(isUntitledGoalTitle('')).toBe(true)
    expect(isUntitledGoalTitle('New goal')).toBe(true)
    expect(isUntitledGoalTitle('New goal [1]')).toBe(true)
    expect(isUntitledGoalTitle('Untitled goal')).toBe(true)
    expect(isUntitledGoalTitle('Untitled')).toBe(true)
    expect(isUntitledGoalTitle('Untitled goal [12]')).toBe(true)
    expect(isUntitledGoalTitle('New goal（8）')).toBe(true)
    expect(isUntitledGoalTitle('Calculus')).toBe(false)
    expect(isUntitledGoalTitle('New goal English')).toBe(false)
  })

  it('legacy Chinese default names are no longer recognized as placeholders', () => {
    expect(isUntitledGoalTitle('新目标')).toBe(false)
    expect(isUntitledGoalTitle('未命名目标')).toBe(false)
    expect(isUntitledGoalTitle('新目标 [4]')).toBe(false)
    expect(isUntitledGoalTitle('新目标（2）')).toBe(false)
  })

  it('兜底标题硬上限 40 字符，并清掉句末标点', () => {
    const title = fallbackGoalTitle('请帮我系统学习新概念英语第二册，从第一课开始.')
    expect(Array.from(title).length).toBeLessThanOrEqual(40)
    expect(title.endsWith('.')).toBe(false)
    expect(fallbackGoalTitle('   ')).toBe('')
  })

  it('首条消息后把占位目标改成短标题；已有标题的目标不动', async () => {
    let store: LearnStore = makeV4Store([], [goalRecord('g1', 'Untitled goal [7]')])
    const set = (next: LearnStore) => {
      store = next
    }
    await maybeAutoNameGoal({
      getLatest: () => store,
      set,
      goalId: 'g1',
      text: '帮我系统学习新概念英语第二册，从第一课开始。',
    })
    expect(store.goals[0]?.title).not.toBe('Untitled goal [7]')
    expect(store.goals[0]?.title).toContain('新概念英语')
    expect(Array.from(store.goals[0]?.title ?? '').length).toBeLessThanOrEqual(40)

    const before = store.goals[0]!.title
    await maybeAutoNameGoal({
      getLatest: () => store,
      set,
      goalId: 'g1',
      text: '再补一句，能不能从第三课开始？',
    })
    expect(store.goals[0]?.title).toBe(before)
  })
})
