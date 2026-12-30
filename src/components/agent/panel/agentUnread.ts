/**
 * Agent unread summary: a single snapshot shared by the topbar "Agents" entry / tray / sound
 * notification.
 *
 * Counts only messages **the agent sent to the user**:
 * - direct chat: replies in `channels` with kind=user and direction=out;
 * - group chat: messages sent by a role in the group that really @mention the user
 *   (`@user ` or the user's display name).
 *
 * The read position reuses the chat list's own localStorage browsing record (see
 * messageReadIndex); no separate "read" state is invented. When the matching chat is opened and
 * scrolled to the bottom, its markChatRead advances.
 * There is also a one-time enable-time baseline: historical replies before this summary first
 * ran are not counted as unread, so an upgrade does not surface dozens of old messages as red dots
 * at once.
 */
import { useMemo, useSyncExternalStore } from 'react'
import type { ChannelMessage, Conversation } from '../../../agent/types'
import type { LearnStore } from '../../../learn/types'
import { agentAvatarIdOf, agentNameOf, LEGACY_VOICE_ALIAS, profileOf } from '../../../agent/agentProfile'
import { loadAgentSettings, subscribeAgentSettings } from '../../../agent/settings'
import { getGroupChatMessages, subscribeGroupChat } from '../../../learn/groupChat'
import { mentionsUserInGroup } from '../../../learn/roleWork/groupTargets'
import { roleOfConversation } from '../../../learn/roleWork/roles'
import {
  chatReadMark,
  useChatReadRevision,
  type ChatReadMark,
} from './messageReadIndex'

export type AgentUnreadTarget =
  | { kind: 'conversation'; goalId: string; conversationId: string }
  | { kind: 'group'; goalId: string; messageId: string }

export interface AgentUnreadEntry {
  /** Aggregation key: merged by sender's current display name; direct chat and group chat of the same agent are not split into two rows */
  key: string
  name: string
  /** Current avatar id; the UI falls back to a default icon when there is none */
  avatarId?: string
  /** Landing point of the latest unread: clicking this row opens the matching direct or group message */
  target?: AgentUnreadTarget
  /** Raw body of the newest unread message, used by system-push previews (not rendered in the UI) */
  preview?: string
  count: number
  lastAt: number
}

export interface AgentUnreadSummary {
  /** Sum of the entries' counts */
  total: number
  /** Sorted by the latest message's time, descending */
  entries: AgentUnreadEntry[]
  /** Time of the newest message among all unread; 0 when there are no unread */
  latestAt: number
}

const EMPTY: AgentUnreadSummary = { total: 0, entries: [], latestAt: 0 }

/**
 * Unread cutoff time: a timestamp is set the first time this unread summary is enabled, and
 * historical replies before it are no longer counted as unread.
 * It affects only the topbar / tray / sound layer, not the chat's per-conversation read position.
 */
const SINCE_KEY = 'moji.agent-unread-since.v1'
let sinceCache: number | null = null

export function agentUnreadSince(): number {
  if (sinceCache !== null) return sinceCache
  try {
    const saved = Number(localStorage.getItem(SINCE_KEY))
    if (Number.isFinite(saved) && saved > 0) {
      sinceCache = saved
      return saved
    }
    sinceCache = Date.now()
    localStorage.setItem(SINCE_KEY, String(sinceCache))
    return sinceCache
  } catch {
    return 0
  }
}

function afterMark<T extends { id: string; ts: number }>(
  messages: T[],
  mark: ChatReadMark | null,
  since: number,
): T[] {
  if (!messages.length) return []
  const after = !mark
    ? messages
    : (() => {
        const at = messages.findIndex((m) => m.id === mark.id)
        return at >= 0 ? messages.slice(at + 1) : messages.filter((m) => (m.ts || 0) > mark.ts)
      })()
  return since > 0 ? after.filter((m) => (m.ts || 0) >= since) : after
}

/** Pure computation, easy to unit-test; markOf is injected by the UI layer as the localStorage reader */
export function computeAgentUnread({
  conversations,
  groupMessages,
  markOf,
  nameOfConversation,
  nameOfAgent,
  avatarOfConversation,
  avatarOfAgent,
  userName,
  since = 0,
  goalId,
}: {
  conversations: readonly Conversation[]
  groupMessages: readonly ChannelMessage[]
  markOf: (channel: string) => ChatReadMark | null
  nameOfConversation: (conversation: Conversation) => string
  /** Resolve the current display name in the group by role / agent id; the from.name stored in old messages is not trusted directly */
  nameOfAgent?: (id: string) => string
  avatarOfConversation?: (conversation: Conversation) => string | undefined
  avatarOfAgent?: (id: string) => string | undefined
  userName?: string
  /** Historical replies earlier than this time are not counted as unread; defaults to 0 (unit tests) */
  since?: number
  /**
   * Only count unread for this target. When given, filter **strictly by target**:
   * direct chat looks at `conversation.goalId`, group messages at `message.goalId`; no message
   * from another target counts.
   * Omitted / null = do not filter by target (unit tests and legacy callers).
   */
  goalId?: string | null
}): AgentUnreadSummary {
  const byKey = new Map<string, AgentUnreadEntry>()
  const scopeGoal = goalId?.trim() || null
  const inGoal = (goal: string | null | undefined): boolean => !scopeGoal || goal === scopeGoal

  const add = (
    key: string,
    name: string,
    count: number,
    lastAt: number,
    avatarId?: string,
    target?: AgentUnreadTarget,
    preview?: string,
  ): void => {
    if (count <= 0) return
    const prev = byKey.get(key)
    if (!prev) {
      byKey.set(key, { key, name, avatarId, target, preview, count, lastAt })
      return
    }
    if (lastAt >= prev.lastAt) {
      if (target) prev.target = target
      if (avatarId) prev.avatarId = avatarId
      if (preview !== undefined) prev.preview = preview
    }
    prev.count += count
    prev.lastAt = Math.max(prev.lastAt, lastAt)
    if (!prev.name.trim() && name.trim()) prev.name = name
    if (!prev.avatarId && avatarId) prev.avatarId = avatarId
  }

  for (const conversation of conversations) {
    if (!conversation.goalId || !inGoal(conversation.goalId)) continue
    const messages = (conversation.channels ?? []).filter(
      (message) => message.kind === 'user' && message.direction === 'out',
    )
    if (!messages.length) continue
    const unread = afterMark(messages, markOf(`role:${conversation.id}:chat`), since)
    if (!unread.length) continue
    const name = nameOfConversation(conversation)
    add(
      `name:${name || conversation.id}`,
      name,
      unread.length,
      unread[unread.length - 1]?.ts ?? 0,
      avatarOfConversation?.(conversation),
      { kind: 'conversation', goalId: conversation.goalId, conversationId: conversation.id },
      unread[unread.length - 1]?.text,
    )
  }

  const groupByChannel = new Map<string, ChannelMessage[]>()
  for (const message of groupMessages) {
    if (message.kind !== 'group' || message.direction !== 'out' || message.from?.kind !== 'role') continue
    // An ask bubble is addressed to the user even when its title carries no @mention: it blocks the
    // agent until the user answers, so it must raise the same unread/push signal as a normal @reply.
    const directedAtUser = mentionsUserInGroup(message.text, userName) || Boolean(message.ask)
    if (!message.goalId || !inGoal(message.goalId) || !directedAtUser) continue
    // The comment thread has its own read position (same channelKey scheme as GroupChatPanel); the main-room read mark must not swallow it
    const channel = `group:${message.goalId}${message.threadRootId ? `:thread:${message.threadRootId}` : ''}`
    const list = groupByChannel.get(channel) ?? []
    list.push(message)
    groupByChannel.set(channel, list)
  }
  for (const [channel, messages] of groupByChannel) {
    const unread = afterMark(messages, markOf(channel), since)
    for (const message of unread) {
      const id = message.from.id
      const resolved = nameOfAgent?.(id)?.trim() ?? ''
      // Old messages store the display name from back then (e.g. the dispatcher was once called 「经理龟」); when the current name can be resolved by id, use it.
      const historical = message.from.name?.trim() || id
      const name = resolved && resolved !== id ? resolved : historical
      add(`name:${name}`, name, 1, message.ts || 0, avatarOfAgent?.(id), {
        kind: 'group',
        goalId: message.goalId!,
        messageId: message.id,
      }, message.text)
    }
  }

  const entries = [...byKey.values()].sort((a, b) => b.lastAt - a.lastAt)
  return {
    total: entries.reduce((sum, entry) => sum + entry.count, 0),
    entries,
    latestAt: entries[0]?.lastAt ?? 0,
  }
}

/** Subscribes to conversations, group chat, read positions, and agent display names; any change recomputes a stable snapshot */
export function useAgentUnread(store: LearnStore, userName?: string): AgentUnreadSummary {
  const readRevision = useChatReadRevision()
  const settings = useSyncExternalStore(subscribeAgentSettings, loadAgentSettings, loadAgentSettings)
  const groupMessages = useSyncExternalStore(subscribeGroupChat, getGroupChatMessages, getGroupChatMessages)

  return useMemo(() => {
    // No active target = no message "belonging to the current target": never report unread, and never fall back across targets
    if (!store.activeGoalId) return EMPTY
    if (!store.conversations.length && !groupMessages.length) return EMPTY
    return computeAgentUnread({
      conversations: store.conversations,
      groupMessages,
      markOf: chatReadMark,
      nameOfConversation: (conversation) => {
        const id = roleOfConversation(conversation)
        return agentNameOf(profileOf(settings, id), id)
      },
      nameOfAgent: (id) => {
        const role = LEGACY_VOICE_ALIAS[id] ?? id
        return agentNameOf(profileOf(settings, role), role)
      },
      avatarOfConversation: (conversation) => {
        const role = roleOfConversation(conversation)
        const profile = profileOf(settings, role)
        return profile.avatar?.trim() || agentAvatarIdOf(profile, role)
      },
      avatarOfAgent: (id) => {
        const role = LEGACY_VOICE_ALIAS[id] ?? id
        const profile = profileOf(settings, role)
        return profile.avatar?.trim() || agentAvatarIdOf(profile, role)
      },
      userName,
      since: agentUnreadSince(),
      goalId: store.activeGoalId,
    })
    // readRevision is an external revision number from localStorage; it must be in the deps to recompute with the read position
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.conversations, store.activeGoalId, groupMessages, settings, readRevision, userName])
}
