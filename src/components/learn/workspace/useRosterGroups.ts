import { useMemo, useSyncExternalStore } from 'react'
import { getGroupChatMessages, getGroupChats, subscribeGroupChat } from '../../../learn/groupChat'
import type { LearnStore } from '../../../learn/types'
import type { GroupAvatarAgent } from '../agent-team/GroupAvatarStack'
import { buildRosterGroups } from './rosterGroups'

/** Subscribe to the group-chat ledger and derive the global group list for the roster sidebar. */
export function useRosterGroups(args: {
  store: LearnStore
  agents: readonly GroupAvatarAgent[]
  activeGroupId: string | null
  groupActive: boolean
}) {
  const records = useSyncExternalStore(subscribeGroupChat, getGroupChats, getGroupChats)
  const messages = useSyncExternalStore(subscribeGroupChat, getGroupChatMessages, getGroupChatMessages)
  const { store, agents, activeGroupId, groupActive } = args
  return useMemo(
    () => buildRosterGroups({ store, records, messages, agents, activeGroupId, groupActive }),
    [store, records, messages, agents, activeGroupId, groupActive],
  )
}
