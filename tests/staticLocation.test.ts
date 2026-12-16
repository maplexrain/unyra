/**
 * Fallback for the goal-level resource directory: a freshly created empty goal has no root node yet, but its on-disk directory already exists by goal name.
 * Group-chat attachment relocating must find it; otherwise the message silently becomes "no attachment".
 */
import { describe, expect, it } from 'vitest'
import { goalDirOf, goalStaticDir } from '../src/learn/static/location'
import type { LearnStore } from '../src/learn/types'

const emptyGoalStore = (rootNodeId: string): LearnStore =>
  ({
    goals: [
      {
        id: 'g1',
        rootNodeId,
        title: '高等数学',
        question: '高等数学',
        createdAt: 0,
        updatedAt: 0,
      },
    ],
    nodes: [],
    edges: [],
    conversations: [],
  }) as unknown as LearnStore

describe('静态资源目录', () => {
  it('空目标（rootNodeId 为空）按目标名退回目标目录，不再判定为没有目录', () => {
    const store = emptyGoalStore('')
    expect(goalDirOf(store, 'g1')).toBe('goals/g1')
    expect(goalStaticDir(store, 'g1')).toBe('goals/g1/static')
  })

  it('目标不存在时仍返回 null', () => {
    const store = emptyGoalStore('')
    expect(goalDirOf(store, 'missing')).toBeNull()
    expect(goalStaticDir(store, 'missing')).toBeNull()
  })
})
