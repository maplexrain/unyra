/**
 * Goal tab group lifecycle and batch operations.
 *
 * Tab-group concepts collected in one place:
 * - document-area tabs (only record currently open tabs; closed-tab cache is no longer
 *   kept)
 * - ownership table (tabOwners)
 * - Agent-area conversation tabs (goal-level tutor conversation)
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
 * Close the whole goal tab group:
 * 1. find the open tabs belonging to this goal and close them;
 * 2. remove the goal from the ownership table;
 * 3. clear all tutor tabs belonging to this goal;
 * 4. if it is the currently active goal, clear active goal and node, leave the
 *    document area blank.
 */
export function closeGoalTabGroupStore(s: LearnStore, goalId: string): LearnStore {
  const goalOfNode = (nodeId: string) => nodeById(s, nodeId)?.goalId ?? (s.goals.some((g) => g.id === nodeId) ? nodeId : null)

  // 1. find the open tabs belonging to this goal and close them
  const all = allTabs(s.docArea)
  const victims = goalTabsOf(s.docArea.tabOwners, all, goalOfNode, goalId)
  let docArea = s.docArea
  if (victims.length > 0) {
    docArea = closeIds(docArea, victims.map((v) => v.id), { preserveActiveAsBlank: true })
  }

  // 2. remove the goal from the ownership table
  const nextOwners = { ...(docArea.tabOwners ?? {}) }
  delete nextOwners[goalId]
  docArea = withOwners(docArea, nextOwners)

  // 4. clear the tutor tabs belonging to this goal
  const removed = removeAgentTabsOfGoals(s.agentTabs ?? [], s.agentActiveTab ?? null, new Set([goalId]))
  let nextStore = withAgentTabs({ ...s, docArea }, removed.tabs, removed.active)

  // 5. if it is the currently active goal, clear active goal and node, leave the document area blank;
  //    but the global settings page and plugin config page belong to no goal group and must stay on the bar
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
