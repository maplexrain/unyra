/**
 * Active group chat selection for one agent page.
 *
 * A goal-bound group is reached by switching the goal (same navigation channel as opening a
 * group from the roster); an independent group is shown in place on the current agent page.
 */
import { useCallback, useState } from 'react'
import type { LearnStore } from '../../../learn/types'
import { getGroupChat } from '../../../learn/groupChat'
import { requestOpenGroupChat } from '../../../learn/groupChatAttention'
import { resolveGoalGroupId, resolveGroupGoalId } from '../../../learn/groupBindings'

export function useGroupChatSelection(args: {
  store: LearnStore
  getLatest: () => LearnStore
  tutorGoalId: string | null
  setGroupOpen: (open: boolean) => void
  setEmptyTutorMode: (open: boolean) => void
  setEmptyVoiceMode: (mode: null) => void
  setGroupFocusMessageId: (messageId: string | null) => void
}) {
  const {
    store,
    getLatest,
    tutorGoalId,
    setGroupOpen,
    setEmptyTutorMode,
    setEmptyVoiceMode,
    setGroupFocusMessageId,
  } = args
  const [selectedIndependentGroupId, setSelectedIndependentGroupId] = useState<string | null>(null)
  const independentGroupId =
    selectedIndependentGroupId && getGroupChat(selectedIndependentGroupId)
      ? selectedIndependentGroupId
      : null
  const goalGroupId = resolveGoalGroupId(store, tutorGoalId)
  const activeGroupId = independentGroupId ?? goalGroupId
  const activeGroupGoalId = independentGroupId
    ? (resolveGroupGoalId(store, independentGroupId) ?? null)
    : goalGroupId
      ? tutorGoalId
      : null

  const clearIndependentGroup = useCallback(() => setSelectedIndependentGroupId(null), [])

  const openGroupChat = useCallback(
    (groupId: string) => {
      const current = getLatest()
      const goalId = resolveGroupGoalId(current, groupId)
      setEmptyTutorMode(false)
      setEmptyVoiceMode(null)
      setGroupFocusMessageId(null)
      if (goalId) {
        setSelectedIndependentGroupId(null)
        if (goalId === tutorGoalId) {
          setGroupOpen(true)
        } else {
          // The tab-opening subscriber switches to that goal's agent team page; the target
          // AgentSlot then consumes the pending request and selects its group chat.
          requestOpenGroupChat(goalId)
        }
        return
      }
      if (!getGroupChat(groupId)) return
      setSelectedIndependentGroupId(groupId)
      setGroupOpen(true)
    },
    [getLatest, setEmptyTutorMode, setEmptyVoiceMode, setGroupFocusMessageId, setGroupOpen, tutorGoalId],
  )

  return { activeGroupId, activeGroupGoalId, independentGroupId, openGroupChat, clearIndependentGroup }
}
