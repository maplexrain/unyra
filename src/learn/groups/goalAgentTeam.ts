/**
 * Lifecycle orchestration for the goal-level agent-team tab (kind: 'agentTeam',
 * goalId):
 * - keep the same ownership, opening, migration, and reordering rules as the structure
 *   tab (outline);
 * - opening the tab does not preempt the tab the user is currently viewing (e.g. the
 *   structure tab); it only places the pinned tab in the left pinned area and registers
 *   ownership.
 */

import type { LearningGoal, LearnTab, TabRef } from '../types'
import { makeTab, reorderTabs, tabKey } from '../tabs'
import { groupOf, settle, withGroup } from './core'
import { claimTab, withOwners } from './goals'
import { allTabs } from './tabs'
import type { DocWorkspace } from './types'

export function goalAgentTeamRef(goalId: string): TabRef & { kind: 'agentTeam'; goalId: string } {
  return { kind: 'agentTeam', goalId }
}

/** Find the group holding a goal's anchor outline tab in the current workspace (null when not found) */
export function outlineGroupForGoal(docs: DocWorkspace, goal: LearningGoal): string | null {
  const candidates = [
    tabKey({ kind: 'outline', nodeId: goal.id, goalId: goal.id }),
    ...(goal.rootNodeId ? [tabKey({ kind: 'outline', nodeId: goal.rootNodeId, goalId: goal.id })] : []),
  ]
  for (const id of candidates) {
    const found = docs.groups.find((g) => g.tabs.some((t) => t.id === id))
    if (found) return found.id
  }
  const byGoalTab = docs.groups.find((g) =>
    g.tabs.some(
      (t) =>
        t.ref.kind === 'outline' &&
        (t.ref.goalId === goal.id || t.ref.nodeId === goal.id || (goal.rootNodeId && t.ref.nodeId === goal.rootNodeId)),
    ),
  )
  return byGoalTab?.id ?? null
}

/**
 * Ensure the given learning goal has its own pinned agent-team tab:
 * - if the tab already exists in the workspace, correct ownership and order the system
 *   pinned tab as 'agent before structure';
 * - if the tab is not open yet, place it in the group holding the anchor outline (fall
 *   back to the focus pane), register ownership, then reorder per the pinned area.
 * - the current active tab is not preempted by default; callers that want 'opening the
 *   tab group defaults to the agent' pass `activate: true`.
 */
export function ensureGoalAgentTeamTab(
  docs: DocWorkspace,
  goalId: string,
  at = Date.now(),
  opts?: { activate?: boolean; targetGroupId?: string },
): DocWorkspace {
  const ref = goalAgentTeamRef(goalId)
  const id = tabKey(ref)
  const existing = docs.groups.find((g) => g.tabs.some((t) => t.id === id))
  if (existing) {
    let next = withGroup(docs, existing.id, (g) => {
      const reordered = reorderTabs(g.tabs, g.tabs.map((t) => t.id))
      return {
        ...g,
        tabs: reordered,
        active: opts?.activate ? id : g.active,
      }
    })
    next = withOwners(next, claimTab(next.tabOwners, goalId, id))
    return opts?.activate ? settle(next) : next
  }

  const targetGroup =
    (opts?.targetGroupId && groupOf(docs, opts.targetGroupId) ? opts.targetGroupId : null) ??
    docs.focus
  const newTab: LearnTab = { ...makeTab(ref, at), pinned: true }

  let next = withGroup(docs, targetGroup, (g) => {
    const cleanTabs = g.tabs.some((t) => t.id === id) ? g.tabs : [...g.tabs, newTab]
    const reordered = reorderTabs(cleanTabs, cleanTabs.map((t) => t.id))
    const nextActive = opts?.activate ? id : g.active || id
    return {
      ...g,
      tabs: reordered,
      active: nextActive,
    }
  })
  next = withOwners(next, claimTab(next.tabOwners, goalId, id))
  return settle(next)
}

/**
 * Read-back / state sync (pure migration and cleanup):
 * 1. Migrate the legacy global singleton `team:all` to the dedicated agent-team tab for
 *    `activeGoalId`;
 * 2. Sweep away agentTeam tabs left by deleted goals;
 * 3. for existing goals do not fabricate new tabs out of thin air (avoid polluting the
 *    serialization round-trip); only upgrade and validate existing agentTeam tabs.
 */
export function syncGoalAgentTeamTabs(
  docs: DocWorkspace,
  goals: readonly LearningGoal[],
  activeGoalId: string | null,
): DocWorkspace {
  const validGoalIds = new Set(goals.map((g) => g.id))
  const fallbackGoalId = activeGoalId && validGoalIds.has(activeGoalId) ? activeGoalId : goals[0]?.id ?? null

  let changed = false
  const groups = docs.groups.map((g) => {
    const nextTabs: LearnTab[] = []
    let active = g.active
    let groupChanged = false
    for (const t of g.tabs) {
      if (t.ref.kind !== 'agentTeam') {
        nextTabs.push(t)
        continue
      }
      if (!t.ref.goalId) {
        if (fallbackGoalId) {
          const migratedRef = goalAgentTeamRef(fallbackGoalId)
          const migratedId = tabKey(migratedRef)
          if (!nextTabs.some((x) => x.id === migratedId) && !allTabs(docs).some((x) => x.id === migratedId && x.id !== t.id)) {
            nextTabs.push({ ...t, id: migratedId, ref: migratedRef, pinned: true })
            if (active === t.id) active = migratedId
            groupChanged = true
            continue
          }
        }
        if (active === t.id) active = null
        groupChanged = true
        continue
      }
      if (!validGoalIds.has(t.ref.goalId)) {
        if (active === t.id) active = null
        groupChanged = true
        continue
      }
      if (!t.pinned) {
        nextTabs.push({ ...t, pinned: true })
        groupChanged = true
      } else {
        nextTabs.push(t)
      }
    }
    // Even when no team-tab changed, compare the order once: legacy saves may still be 'structure -> agent'.
    const reordered = reorderTabs(nextTabs, nextTabs.map((x) => x.id))
    const orderChanged = reordered.some((t, i) => t.id !== nextTabs[i]!.id)
    if (!groupChanged && !orderChanged) return g
    changed = true
    const nextActive = active && reordered.some((x) => x.id === active) ? active : (reordered[0]?.id ?? null)
    return { ...g, tabs: reordered, active: nextActive }
  })

  let out: DocWorkspace = changed ? settle({ ...docs, groups }) : docs

  return out
}
