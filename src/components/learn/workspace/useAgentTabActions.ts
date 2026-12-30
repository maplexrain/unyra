import { useCallback } from 'react'
import type { AgentTabRef, LearnStore } from '../../../learn/types'
import {
  agentTabKey,
  upsertAgentTab,
  withAgentTabs,
} from '../../../learn/agentTabs'
import {
  addConversation,
  conversationById,
  deleteConversation,
  ensureConversation,
  nodeById,
  resolveDisplayedConversation,
} from '../../../learn/v4/view'
import { pruneImages } from '../../../learn/images'
import { getNodesByGoal } from '../../../learn/v4/selectors'
import { goalConvByGoal, goalFocusByGoal } from './goalFocus'
import { sortConversationsByTimeDesc } from '../agent-team/conversationList'
import { ensureRoleConversation, roleConversationsOfGoal, createPrivateConversation } from '../../../learn/roleWork/roles'
import type { AgentProfileId } from '../../../agent/agentProfile'
import { t } from '../../../i18n'

/** Host capabilities and derived values needed by agent-bar mode / session actions. */
export interface AgentTabActionsDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  setSidebarOpen: (open: boolean) => void
  runningByConversation: Record<string, boolean>
}

/**
 * Clean up the agent tab after deleting a session / clearing a conversation (pure function, for
 * unit tests):
 * - drop tabs of dead targets / dead sub-agent sessions;
 * - remap target-level tabs pointing to a deleted session to the latest segment of the same target,
 *   newest first;
 * - if the deleted one is the active target session or its sub-agent, active stays on the target's
 *   fallback session (newest-first order), not jumping to another target.
 */
export function repairAgentTabsAfterDelete(
  s: LearnStore,
  opts?: { deletedConvId?: string; deletedGoalId?: string; fallbackConvId?: string | null },
): LearnStore {
  const tabs0 = s.agentTabs ?? []
  if (!tabs0.length) {
    if (opts?.deletedGoalId && s.agentActiveTab?.startsWith(`ga:${opts.deletedGoalId}`) && opts.fallbackConvId) {
      return withAgentTabs(
        s,
        [{ kind: 'goal', goalId: opts.deletedGoalId, conversationId: opts.fallbackConvId }],
        `ga:${opts.deletedGoalId}:${opts.fallbackConvId}`,
      )
    }
    return s
  }

  const mapped = tabs0
    .filter((t) => {
      if (t.kind === 'goal') return s.goals.some((g) => g.id === t.goalId)
      if (t.kind === 'conv') return Boolean(conversationById(s, t.conversationId))
      if (t.kind !== 'work') return true
      const conv = conversationById(s, t.conversationId)
      return !!conv?.works?.sessions.some((x) => x.id === t.workId)
    })
    .map((t) => {
      if (t.kind !== 'goal' || !t.conversationId) return t
      const valid = conversationById(s, t.conversationId)?.goalId === t.goalId
      if (valid) return t
      const goalConvs = sortConversationsByTimeDesc(s.conversations.filter((c) => c.goalId === t.goalId))
      const fb = goalConvs[0]?.id ?? resolveDisplayedConversation(s, t.goalId) ?? null
      return { ...t, conversationId: fb }
    })

  const seen = new Set<string>()
  const fixed: AgentTabRef[] = []
  for (const t of mapped) {
    const key = agentTabKey(t)
    if (seen.has(key)) continue
    seen.add(key)
    fixed.push(t)
  }

  let active = s.agentActiveTab ?? null

  if (active && fixed.some((t) => agentTabKey(t) === active)) {
    return withAgentTabs(s, fixed, active)
  }

  if (opts?.deletedGoalId && s.goals.some((g) => g.id === opts.deletedGoalId)) {
    const fb =
      opts.fallbackConvId ??
      sortConversationsByTimeDesc(s.conversations.filter((c) => c.goalId === opts.deletedGoalId))[0]?.id ??
      null
    const preferredKey = fb ? `ga:${opts.deletedGoalId}:${fb}` : `ga:${opts.deletedGoalId}`
    if (fixed.some((t) => agentTabKey(t) === preferredKey)) {
      return withAgentTabs(s, fixed, preferredKey)
    }
    const ref: AgentTabRef = { kind: 'goal', goalId: opts.deletedGoalId, conversationId: fb }
    return withAgentTabs(s, [...fixed, ref], agentTabKey(ref))
  }

  active = fixed[0] ? agentTabKey(fixed[0]) : null
  return withAgentTabs(s, fixed, active)
}

/* ---------- Agent mode switch and session CRUD (consumed by AgentSlot / LearnWorkspace) ---------- */
export function useAgentTabActions({
  getLatest,
  set,
  onToast,
  setSidebarOpen,
  runningByConversation,
}: AgentTabActionsDeps) {
  /** Open (or update) an internal agent runtime entry (including the sub-agent's independent context). */
  const openAgentTab = useCallback(
    (ref: AgentTabRef, activate = true) => {
      const s = getLatest()
      const next = upsertAgentTab(s.agentTabs ?? [], s.agentActiveTab ?? null, ref, activate)
      set(withAgentTabs(s, next.tabs, next.active))
    },
    [getLatest, set],
  )

  /** Activate the given key ('ga:...' / 'sa:...'). */
  const activateAgentTab = useCallback(
    (key: string) => {
      const s = getLatest()
      if (s.agentActiveTab === key) return
      if (!(s.agentTabs ?? []).some((t) => agentTabKey(t) === key)) return

      let next: LearnStore = s
      const targetTab = (s.agentTabs ?? []).find((t) => agentTabKey(t) === key)
      if (targetTab && targetTab.kind === 'goal') {
        const focusId =
          goalFocusByGoal.get(targetTab.goalId) ??
          s.goals.find((g) => g.id === targetTab.goalId)?.rootNodeId ??
          s.activeNodeId
        const convId =
          targetTab.conversationId ?? resolveDisplayedConversation(s, targetTab.goalId) ?? null
        if (convId) goalConvByGoal.set(targetTab.goalId, convId)
        next = {
          ...s,
          activeGoalId: targetTab.goalId,
          activeNodeId: focusId,
          activeConversationId: convId,
        }
      } else if (targetTab && targetTab.kind === 'work') {
        const conv = conversationById(s, targetTab.conversationId)
        if (conv) {
          if (conv.goalId) goalConvByGoal.set(conv.goalId, targetTab.conversationId)
          next = {
            ...s,
            ...(conv.goalId ? { activeGoalId: conv.goalId } : {}),
            activeConversationId: targetTab.conversationId,
          }
        }
      } else if (targetTab && targetTab.kind === 'conv') {
        if (conversationById(s, targetTab.conversationId)) {
          next = { ...s, activeConversationId: targetTab.conversationId }
        }
      }
      set(withAgentTabs(next, s.agentTabs ?? [], key))
    },
    [getLatest, set],
  )

  /** Switch to the tutor view of the given learning goal (role-layer single session: reuse if present, otherwise persist one segment). */
  const selectTutorGoal = useCallback(
    (goalId: string) => {
      const s = getLatest()
      const goal = s.goals.find((g) => g.id === goalId)
      if (!goal) return
      // **Only tutor sessions**: voice sessions and tutor sessions share goalId; without filtering, clicking the tutor could open someone else's chat.
      const tutorConvs = roleConversationsOfGoal(s, goalId, 'tutor')
      const activeInGoal =
        s.activeConversationId && tutorConvs.some((c) => c.id === s.activeConversationId)
          ? s.activeConversationId
          : null
      const remembered = goalConvByGoal.get(goalId)
      const validRemembered = tutorConvs.some((c) => c.id === remembered) ? remembered! : null
      const resolvedId = activeInGoal ?? validRemembered ?? tutorConvs[0]?.id
      const ensured = resolvedId
        ? { store: s, conversationId: resolvedId }
        : ensureRoleConversation(s, 'tutor', goalId)
      goalConvByGoal.set(goalId, ensured.conversationId)

      const focusId =
        goalFocusByGoal.get(goalId) ??
        goal.rootNodeId ??
        getNodesByGoal(ensured.store, goalId)[0]?.id ??
        ensured.store.activeNodeId
      const t0 = upsertAgentTab(
        ensured.store.agentTabs ?? [],
        ensured.store.agentActiveTab ?? null,
        { kind: 'goal', goalId, conversationId: ensured.conversationId },
        true,
      )
      set(
        withAgentTabs(
          {
            ...ensured.store,
            activeGoalId: goalId,
            activeNodeId: focusId || ensured.store.activeNodeId,
            activeConversationId: ensured.conversationId,
          },
          t0.tabs,
          t0.active,
        ),
      )
    },
    [getLatest, set],
  )

  /** Switch the displayed session under the given target (or the work's target). */
  const selectConversationIn = useCallback(
    (tab: AgentTabRef, conversationId: string) => {
      const s = getLatest()
      const targetGoalId =
        tab.kind === 'goal'
          ? tab.goalId
          : tab.kind === 'work'
            ? conversationById(s, tab.conversationId)?.goalId
            : null
      if (!targetGoalId) return
      const conv = conversationById(s, conversationId)
      if (!conv || conv.goalId !== targetGoalId) return
      goalConvByGoal.set(targetGoalId, conversationId)
      const t0 = upsertAgentTab(
        s.agentTabs ?? [],
        s.agentActiveTab ?? null,
        { kind: 'goal', goalId: targetGoalId, conversationId },
        true,
      )
      const next: LearnStore = {
        ...s,
        activeGoalId: targetGoalId,
        activeConversationId: conversationId,
      }
      set(withAgentTabs(next, t0.tabs, t0.active))
      setSidebarOpen(false)
    },
    [getLatest, set, setSidebarOpen],
  )

  /** Add a new conversation segment under the given (or current active) target and activate it up front. */
  const handleNewGoalConversation = useCallback(
    (targetGoalId?: string) => {
      const s = getLatest()
      const gid = targetGoalId ?? s.activeGoalId
      if (!gid) return
      const { store: withConv, conversation } = addConversation(s, gid)
      goalConvByGoal.set(gid, conversation.id)
      const t0 = upsertAgentTab(
        withConv.agentTabs ?? [],
        withConv.agentActiveTab ?? null,
        { kind: 'goal', goalId: gid, conversationId: conversation.id },
        true,
      )
      const next: LearnStore = {
        ...withConv,
        activeGoalId: gid,
        activeConversationId: conversation.id,
      }
      set(withAgentTabs(next, t0.tabs, t0.active))
    },
    [getLatest, set],
  )

  /** Open one agent conversation directly (private view), independent of goal tabs. */
  const openConversationTab = useCallback(
    (conversationId: string) => {
      const s = getLatest()
      const conv = conversationById(s, conversationId)
      if (!conv) return
      const t0 = upsertAgentTab(
        s.agentTabs ?? [],
        s.agentActiveTab ?? null,
        { kind: 'conv', conversationId },
        true,
      )
      const next: LearnStore = { ...s, activeConversationId: conversationId }
      set(withAgentTabs(next, t0.tabs, t0.active))
    },
    [getLatest, set],
  )

  /** Create a fresh unassociated private conversation for one agent and open it. */
  const newPrivateConversation = useCallback(
    (agentId: AgentProfileId) => {
      const s = getLatest()
      const made = createPrivateConversation(s, agentId)
      const t0 = upsertAgentTab(
        made.store.agentTabs ?? [],
        made.store.agentActiveTab ?? null,
        { kind: 'conv', conversationId: made.conversationId },
        true,
      )
      const next: LearnStore = { ...made.store, activeConversationId: made.conversationId }
      set(withAgentTabs(next, t0.tabs, t0.active))
    },
    [getLatest, set],
  )

  /** Create a new conversation segment under the target or sub-agent's target. */
  const newConversationIn = useCallback(
    (tab: AgentTabRef) => {
      const s = getLatest()
      if (tab.kind === 'conv') {
        const conv = conversationById(s, tab.conversationId)
        newPrivateConversation((conv?.agentId as AgentProfileId) || 'tutor')
        return
      }
      const targetGoalId =
        tab.kind === 'goal'
          ? tab.goalId
          : tab.kind === 'work'
            ? conversationById(s, tab.conversationId)?.goalId
            : null
      if (targetGoalId) handleNewGoalConversation(targetGoalId)
    },
    [getLatest, handleNewGoalConversation, newPrivateConversation],
  )

  /** Clean up disk images no longer referenced after deleting a conversation / message. */
  const pruneImagesOf = useCallback((s: LearnStore) => {
    if (s.activeGoalId) void pruneImages(s, s.activeGoalId)
  }, [])

  /** Delete or clear the given target's conversation (intercepted while running; deleting the active segment falls back smoothly to the newest one). */
  const removeConversation = useCallback(
    (conversationId: string) => {
      if (runningByConversation[conversationId]) {
        onToast(t('This conversation is running — stop it before deleting'))
        return
      }
      const before = getLatest()
      const target = conversationById(before, conversationId)
      const afterDel = deleteConversation(before, conversationId)
      const targetGoalId = target?.goalId
      const fallbackConvId = target
        ? (sortConversationsByTimeDesc(
            afterDel.conversations.filter((c) => (targetGoalId ? c.goalId === targetGoalId : !c.goalId && !c.groupId)),
          )[0]?.id ?? null)
        : null
      if (targetGoalId && goalConvByGoal.get(targetGoalId) === conversationId) {
        if (fallbackConvId) goalConvByGoal.set(targetGoalId, fallbackConvId)
        else goalConvByGoal.delete(targetGoalId)
      }
      const patchedDel =
        target && before.activeConversationId === conversationId && (!targetGoalId || afterDel.activeGoalId === targetGoalId)
          ? { ...afterDel, activeConversationId: fallbackConvId }
          : afterDel
      const next = repairAgentTabsAfterDelete(patchedDel, {
        deletedConvId: conversationId,
        deletedGoalId: target?.goalId,
        fallbackConvId,
      })
      if (next.activeConversationId || !next.activeNodeId) {
        set(next)
        pruneImagesOf(next)
        return
      }
      const node = nodeById(next, next.activeNodeId)
      if (!node) {
        set(next)
        pruneImagesOf(next)
        return
      }
      const ensured = ensureConversation(next, node.goalId)
      const patched: LearnStore = { ...ensured.store, activeConversationId: ensured.conversationId }
      set(patched)
      pruneImagesOf(patched)
    },
    [runningByConversation, onToast, getLatest, set, pruneImagesOf],
  )

  const fixAgentTabsAfter = useCallback(
    (s: LearnStore, opts?: { deletedConvId?: string; deletedGoalId?: string; fallbackConvId?: string | null }) =>
      repairAgentTabsAfterDelete(s, opts),
    [],
  )

  return {
    openAgentTab,
    activateAgentTab,
    selectTutorGoal,
    handleNewGoalConversation,
    newConversationIn,
    selectConversationIn,
    openConversationTab,
    newPrivateConversation,
    pruneImagesOf,
    removeConversation,
    fixAgentTabsAfter,
  }
}
