/**
 * Host coordinator for the agent team (the tabbed AgentPanel).
 *
 * Responsibilities:
 * 1. Manage open / focus / Ctrl+Q round-trip switching of the singleton agent-team tab
 *    (kind: 'agentTeam');
 * 2. Switch tabs only on **user-initiated open**, Ctrl+Q, or a new ask form; when an agent is
 *    activated / a workflow starts, it **never auto-follows by jumping tabs** — the user stays
 *    on the original page.
 */

import { useCallback, useEffect, useRef } from 'react'
import type { LearnStore, TabRef } from '../../../learn/types'
import { conversationById, resolveDisplayedConversation } from '../../../learn/v4/view'
import { upsertAgentTab, withAgentTabs } from '../../../learn/agentTabs'
import { findTab, focusedTab } from '../../../learn/groups'
import type { useAgent } from '../../../learn/useAgent'
import { focusAgentInput } from '../../../lib/agentFocus'

type AgentApi = ReturnType<typeof useAgent>

/** resolving the target goalId for a conversation or current active store */
function resolveTeamTabRef(store: LearnStore, convId?: string): TabRef {
  if (convId) {
    const conv = conversationById(store, convId)
    if (conv?.goalId) return { kind: 'agentTeam', goalId: conv.goalId }
  }
  return store.activeGoalId ? { kind: 'agentTeam', goalId: store.activeGoalId } : { kind: 'agentTeam' }
}

/** Whether the currently active tab in any split group is the agent-team tab (validates the owning goal when goalId is passed) */
export function isAgentTeamVisible(store: LearnStore, goalId?: string | null): boolean {
  return store.docArea.groups.some(
    (g) =>
      Boolean(
        g.active &&
          g.tabs.some(
            (t) =>
              t.id === g.active &&
              t.ref.kind === 'agentTeam' &&
              (!goalId || t.ref.goalId === goalId || !t.ref.goalId),
          ),
      ),
  )
}

/**
 * Sync agentActiveTab to the given conversation: the target conversation fills in and activates
 * the corresponding goal tab; if the conversation cannot be found, tabs are untouched and
 * there is no fallback to a deleted free chat.
 */
export function syncAgentTabForConversation(store: LearnStore, convId: string): LearnStore {
  const conv = conversationById(store, convId)
  if (!conv) return store
  if (!conv.goalId) {
    const { tabs, active } = upsertAgentTab(
      store.agentTabs ?? [],
      store.agentActiveTab ?? null,
      { kind: 'conv', conversationId: conv.id },
      true,
    )
    return withAgentTabs({ ...store, activeConversationId: conv.id }, tabs, active)
  }
  const { tabs, active } = upsertAgentTab(
    store.agentTabs ?? [],
    store.agentActiveTab ?? null,
    { kind: 'goal', goalId: conv.goalId, conversationId: conv.id },
    true,
  )
  const withTabs = withAgentTabs(store, tabs, active)
  if (conv.goalId === withTabs.activeGoalId && withTabs.activeConversationId !== conv.id) {
    return { ...withTabs, activeConversationId: conv.id }
  }
  return withTabs
}

export interface AgentTeamHostDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  openTab: (ref: TabRef) => void
  activateTab: (tabId: string) => void
  agent: AgentApi
}

export function useAgentTeamHost({
  getLatest,
  set,
  openTab,
  activateTab,
  agent,
}: AgentTeamHostDeps) {
  const lastNonTeamTabRef = useRef<string | null>(null)
  const focusTimerRef = useRef<number | null>(null)
  const prevAskIdsRef = useRef<Set<string>>(new Set())

  // Keep remembering the last non-agent-team tab opened in the focused pane, for Ctrl+Q to switch back
  useEffect(() => {
    const focused = focusedTab(getLatest().docArea)
    if (focused && focused.ref.kind !== 'agentTeam') {
      lastNonTeamTabRef.current = focused.id
    }
  })

  useEffect(
    () => () => {
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current)
      }
    },
    [],
  )

  const scheduleFocusInput = useCallback(() => {
    if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current)
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null
      focusAgentInput()
    }, 60)
  }, [])

  const openAgentTeam = useCallback(
    (opts?: { focusInput?: boolean; conversationId?: string }) => {
      const s = getLatest()
      const focused = focusedTab(s.docArea)
      if (focused && focused.ref.kind !== 'agentTeam') {
        lastNonTeamTabRef.current = focused.id
      }

      if (opts?.conversationId) {
        const synced = syncAgentTabForConversation(s, opts.conversationId)
        if (synced !== s) set(synced)
      } else if (
        s.activeGoalId &&
        !(s.agentTabs ?? []).some((t) => t.kind === 'goal' && t.goalId === s.activeGoalId)
      ) {
        const convId = resolveDisplayedConversation(s, s.activeGoalId) ?? null
        const t0 = upsertAgentTab(
          s.agentTabs ?? [],
          s.agentActiveTab ?? null,
          { kind: 'goal', goalId: s.activeGoalId, conversationId: convId },
          true,
        )
        set(withAgentTabs(s, t0.tabs, t0.active))
      }

      openTab(resolveTeamTabRef(s, opts?.conversationId))
      if (opts?.focusInput) {
        scheduleFocusInput()
      }
    },
    [getLatest, set, openTab, scheduleFocusInput],
  )

  const toggleAgentTeam = useCallback(() => {
    const s = getLatest()
    const focused = focusedTab(s.docArea)
    if (focused?.ref.kind === 'agentTeam') {
      const lastId = lastNonTeamTabRef.current
      if (lastId && lastId !== focused.id && findTab(s.docArea, lastId)) {
        activateTab(lastId)
        return
      }
      focusAgentInput()
      return
    }
    openAgentTeam({ focusInput: true })
  }, [getLatest, activateTab, openAgentTeam])

  const expandAgentTeam = useCallback(() => {
    openAgentTeam({ focusInput: true })
  }, [openAgentTeam])

  // Listen to the api.ask structured form: align the conversation and make sure the tab is visible when a new question arrives
  useEffect(() => {
    const currentEntries = Object.entries(agent.pendingAskByConv).filter(([, ask]) => Boolean(ask))
    const currentIds = new Set(currentEntries.map(([, ask]) => ask.id))
    const newlyAdded = currentEntries.filter(([, ask]) => !prevAskIdsRef.current.has(ask.id))
    prevAskIdsRef.current = currentIds

    if (newlyAdded.length === 0) return

    const [convId] = newlyAdded[newlyAdded.length - 1]

    const s = getLatest()
    const synced = syncAgentTabForConversation(s, convId)
    if (synced !== s) set(synced)

    const targetGoalId = conversationById(s, convId)?.goalId
    if (!isAgentTeamVisible(getLatest(), targetGoalId)) {
      openTab(resolveTeamTabRef(getLatest(), convId))
    }
  }, [agent.pendingAskByConv, getLatest, set, openTab])

  return {
    openAgentTeam,
    toggleAgentTeam,
    expandAgentTeam,
  }
}
