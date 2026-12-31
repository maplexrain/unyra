/**
 * Group-chat administration actions used by the agent page: rename, independent group creation,
 * avatar updates, member add/remove, and group deletion. Deleting a goal-bound group also deletes
 * its bound learning goal; deleting an independent group cleans up its group-bound conversations.
 */
import { AGENT_ROLE_IDS, type AgentProfileId } from '../../../agent/agentSchema'
import type { LearnStore } from '../../../learn/types'
import {
  deleteGroupChat,
  ensureGroupChat,
  getGroupChat,
  getGroupChats,
  setGroupAvatar,
  setGroupName,
} from '../../../learn/groupChat'
import {
  bindAgentToGroup,
  resolveGroupGoalId,
  unbindAgentFromGroup,
} from '../../../learn/groupBindings'
import { deleteGoalInStore, renameGoalInStore } from '../../../learn/v4/goalOps'
import { repairAgentTabsAfterDelete } from './useAgentTabActions'
import { t } from '../../../i18n'

const DEFAULT_GROUP_CHAT_PREFIX = 'New group chat'
const COUNTED_GROUP_TITLES = /^New group chat\s*(?:\[|[(（])\s*(\d+)\s*(?:\]|[)）])$/

function nextDefaultGroupTitle(): string {
  let max = 0
  for (const group of getGroupChats()) {
    const match = COUNTED_GROUP_TITLES.exec(group.name ?? '')
    if (match) max = Math.max(max, Number(match[1]))
  }
  return `${DEFAULT_GROUP_CHAT_PREFIX} [${max + 1}]`
}

export interface GroupAdminActionsDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast?: (msg: string) => void
  /** Called after a group is removed so the page can leave the deleted chat view */
  onGroupDeleted?: (groupId: string) => void
}

export function useGroupAdminActions({
  getLatest,
  set,
  onToast,
  onGroupDeleted,
}: GroupAdminActionsDeps) {
  const renameGroup = (groupId: string, name: string) => {
    const s = getLatest()
    const goalId = resolveGroupGoalId(s, groupId)
    if (goalId) {
      // Group name reuses the goal title: renaming a goal-bound group renames the goal and mirrors back.
      const renamed = renameGoalInStore(s, goalId, name)
      if (renamed.ok) set(renamed.store)
      return
    }
    setGroupName(groupId, name)
  }

  const setAvatar = (groupId: string, rel: string) => {
    setGroupAvatar(groupId, rel)
  }

  const addMember = (groupId: string, agentId: AgentProfileId) => {
    const res = bindAgentToGroup(getLatest(), groupId, agentId)
    if (res.group) set(res.store)
  }

  const removeMember = (groupId: string, agentId: AgentProfileId) => {
    const s = getLatest()
    const goalId = resolveGroupGoalId(s, groupId)
    if (goalId && (AGENT_ROLE_IDS as readonly string[]).includes(agentId)) return
    set(unbindAgentFromGroup(s, groupId, agentId))
  }

  /** Create an empty independent group chat (no default agents) and return its id. */
  const createGroupChat = (): string => {
    const id = crypto.randomUUID()
    ensureGroupChat({
      id,
      name: nextDefaultGroupTitle(),
      goalId: null,
      agentIds: [],
    })
    set({ ...getLatest(), lastGroupChatId: id })
    onToast?.(t('Group chat created'))
    return id
  }

  const deleteGroup = (groupId: string) => {
    const s = getLatest()
    const group = getGroupChat(groupId)
    if (!group) return
    const goalId = resolveGroupGoalId(s, groupId)
    if (goalId && s.goals.some((g) => g.id === goalId)) {
      const next0 = deleteGoalInStore(s, goalId)
      deleteGroupChat(groupId)
      set(repairAgentTabsAfterDelete(next0, { deletedGoalId: goalId }))
      onToast?.(t('Group chat and its learning goal deleted.'))
    } else {
      const doomed = new Set(s.conversations.filter((c) => c.groupId === groupId).map((c) => c.id))
      const conversations = s.conversations.filter((c) => !doomed.has(c.id))
      const next0: LearnStore = {
        ...s,
        conversations,
        ...(s.activeConversationId && doomed.has(s.activeConversationId)
          ? { activeConversationId: conversations[0]?.id ?? null }
          : {}),
        ...(s.lastGroupChatId === groupId ? { lastGroupChatId: null } : {}),
      }
      deleteGroupChat(groupId)
      set(repairAgentTabsAfterDelete(next0))
      onToast?.(t('Group chat deleted.'))
    }
    onGroupDeleted?.(groupId)
  }

  return { renameGroup, createGroupChat, setAvatar, addMember, removeMember, deleteGroup }
}
