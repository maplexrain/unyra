/**
 * 「当前目标」只有一份：写入口收敛与智能体入口的目标盲修复（见 groups/currentGoal、
 * workspace/agentTeamTarget）。
 *
 * 这里是用户 2026-12-02 二次报障的钉子：**tab 组里各目标的页签住在同一格**，
 * 页签栏 / 资源管理器 / 顶栏按 `store.activeGoalId` 读，智能体页的会话按页签绑的目标读。
 * 任何一条落点挑到别目标的智能体页都会让两者分叉——所以这里钉两条：
 * 1. 写进 store 的那一份，activeGoalId 必须等于眼前这屏智能体页绑的目标；
 * 2. 顶栏「智能体」入口打开的是**当前目标**那一枚，不是组里第一枚。
 */
import { describe, expect, it } from 'vitest'

import type { LearnStore } from '../src/learn/types'
import type { LearnTab } from '../src/learn/types'
import { emptyLearnStore } from '../src/learn/store/empty'
import { goalOfAgentPageInView } from '../src/learn/groups/goals'
import { reconcileCurrentGoal } from '../src/learn/groups/currentGoal'
import { agentTeamTabIdFor } from '../src/components/learn/workspace/agentTeamTarget'

const goal = (id: string, title: string) => ({
  id,
  title,
  question: title,
  rootNodeId: 'root-' + id,
  createdAt: 0,
  updatedAt: 0,
})

const tab = (id: string, ref: LearnTab['ref']): LearnTab => ({ id, ref, createdAt: 0 })

const teamA = tab('team:goalA', { kind: 'agentTeam', goalId: 'goalA' })
const teamB = tab('team:goalB', { kind: 'agentTeam', goalId: 'goalB' })
const mindA = tab('m:goalA', { kind: 'mind', goalId: 'goalA' })
const settings = tab('set:settings', { kind: 'settings' })
const docA = tab('t:childA', { kind: 'teach', nodeId: 'childA' })

/** 一格里同时躺着 A、B 两个目标的页签——tab 组机制的常态 */
function storeWith(activeTabId: string, activeGoalId: string | null): LearnStore {
  return {
    ...emptyLearnStore(),
    goals: [goal('goalA', 'A'), goal('goalB', 'B')],
    activeGoalId,
    activeNodeId: null,
    docArea: {
      layout: { kind: 'group', group: 'g0' },
      groups: [{ id: 'g0', tabs: [settings, teamA, teamB, mindA, docA], active: activeTabId }],
      focus: 'g0',
    },
  }
}

describe('reconcileCurrentGoal：眼前这屏的智能体页就是当前目标', () => {
  it('组里激活的是 a 的智能体页、activeGoalId 停在 b → 收敛到 a（同屏两套状态的正面修复）', () => {
    const before = storeWith('team:goalA', 'goalB')
    const after = reconcileCurrentGoal(before)
    expect(after.activeGoalId).toBe('goalA')
    // 收敛之后，资源管理器那层读时兜底与落盘值完全一致
    expect(goalOfAgentPageInView(after.docArea)).toBe(after.activeGoalId)
    // 只改「当前目标」这一个值，页签与激活一概不动
    expect(after.docArea).toBe(before.docArea)
  })

  it('记忆页签同样按它绑的目标收敛', () => {
    expect(reconcileCurrentGoal(storeWith('m:goalA', 'goalB')).activeGoalId).toBe('goalA')
  })

  it('已经一致时返回原对象（store 身份稳定，不白渲染一遍）', () => {
    const s = storeWith('team:goalB', 'goalB')
    expect(reconcileCurrentGoal(s)).toBe(s)
  })

  it('眼前是文档 / 设置时不动：切文档不该顺手换目标（那是 retargetNode 的事）', () => {
    const s = storeWith('t:childA', 'goalB')
    expect(reconcileCurrentGoal(s)).toBe(s)
    const t = storeWith('set:settings', 'goalB')
    expect(reconcileCurrentGoal(t)).toBe(t)
  })

  it('activeGoalId 指向已删除的目标 → 清空，不留一个按死 id 过滤的栏', () => {
    const s = storeWith('set:settings', 'ghost')
    expect(reconcileCurrentGoal(s).activeGoalId).toBeNull()
  })

  it('空库 / 没有目标时保持 null', () => {
    const s = { ...emptyLearnStore(), activeGoalId: null }
    expect(reconcileCurrentGoal(s)).toBe(s)
  })
})

describe('agentTeamTabIdFor：顶栏「智能体」入口只认当前目标那一枚', () => {
  const tabs = [settings, teamA, teamB, docA]

  it('当前是 b → 打开 b 的那一枚（原先按「组里第一枚」找，点开的是 a 的会话）', () => {
    expect(agentTeamTabIdFor(tabs, 'goalB')).toBe('team:goalB')
    expect(agentTeamTabIdFor(tabs, 'goalA')).toBe('team:goalA')
  })

  it('当前目标还没有自己的智能体页（旧存档 / 刚建目标）→ 退回组里任意一枚', () => {
    expect(agentTeamTabIdFor(tabs, 'goalC')).toBe('team:goalA')
  })

  it('没有目标或组里一枚都没有 → null（调用方走新开一张）', () => {
    expect(agentTeamTabIdFor(tabs, null)).toBe('team:goalA')
    expect(agentTeamTabIdFor([settings, docA], 'goalB')).toBeNull()
    expect(agentTeamTabIdFor(undefined, 'goalB')).toBeNull()
  })
})
