/**
 * 目标页签组（Goal Tab Group）生命周期与批量操作。
 *
 * 页签组的概念统一收容：
 * - 文档区页签（只记录当前真正开着的页签，不再保留关闭后的缓存）
 * - 归属表（tabOwners）
 * - Agent 区域的对话页签（目标级导师对话）
 */

import type { LearnStore } from '../types'
import { nodeById } from '../v4/view'
import { makeBlankTab } from '../tabs'
import { goalTabsOf, withOwners } from './goals'
import { allTabs, closeIds } from './tabs'
import { withGroup } from './core'
import { focusedGroup } from './focus'
import { removeAgentTabsOfGoals, withAgentTabs } from '../agentTabs'

/**
 * 关闭整个目标页签组：
 * 1. 找到当前活动页签中属于该目标的页签并关闭；
 * 2. 从归属表中移除该目标；
 * 3. 清理导师页签中属于该目标的全部页签；
 * 4. 如果当前激活的目标就是它，清空激活目标与节点，文档区置空白。
 */
export function closeGoalTabGroupStore(s: LearnStore, goalId: string): LearnStore {
  const goalOfNode = (nodeId: string) => nodeById(s, nodeId)?.goalId ?? (s.goals.some((g) => g.id === nodeId) ? nodeId : null)

  // 1. 找到当前活动页签中属于该目标的页签并关闭
  const all = allTabs(s.docArea)
  const victims = goalTabsOf(s.docArea.tabOwners, all, goalOfNode, goalId)
  let docArea = s.docArea
  if (victims.length > 0) {
    docArea = closeIds(docArea, victims.map((v) => v.id), { preserveActiveAsBlank: true })
  }

  // 2. 从归属表中移除该目标
  const nextOwners = { ...(docArea.tabOwners ?? {}) }
  delete nextOwners[goalId]
  docArea = withOwners(docArea, nextOwners)

  // 4. 清理导师页签中属于该目标的页签
  const removed = removeAgentTabsOfGoals(s.agentTabs ?? [], s.agentActiveTab ?? null, new Set([goalId]))
  let nextStore = withAgentTabs({ ...s, docArea }, removed.tabs, removed.active)

  // 5. 如果当前激活的目标就是它，清空激活目标与节点，文档区置空白；
  //    但全局设置页与插件配置页不属于任何目标组，必须继续留在栏上
  if (nextStore.activeGoalId === goalId) {
    const fg = focusedGroup(docArea)
    if (fg) {
      const keep = fg.tabs.filter((t) => t.ref.kind === 'settings' || t.ref.kind === 'pluginPage')
      const blank = makeBlankTab()
      const active = keep.find((t) => t.id === fg.active) ?? keep[0]
      docArea = withGroup(docArea, fg.id, (g) => ({
        ...g,
        tabs: keep.length ? keep : [blank],
        active: active?.id ?? blank.id,
      }))
    }
    nextStore = {
      ...nextStore,
      docArea,
      activeGoalId: null,
      activeNodeId: null,
      activeConversationId: null,
    }
  }
  return nextStore
}
