/**
 * 智能体未读汇总：给顶栏「智能体」入口 / 托盘 / 提示音共用的一份快照。
 *
 * 只数**智能体发给用户**的消息：
 * - 私聊：`channels` 里 kind=user 且 direction=out 的回复；
 * - 群聊：群里 role 发出的消息，且正文真的 @ 了用户（`@用户 ` 或用户显示名）。
 *
 * 已读位置沿用聊天列表自己的 localStorage 浏览记录（见 messageReadIndex），
 * 不另造一套「已读」状态；打开对应聊天并贴到底部时，那边的 markChatRead 会推进。
 * 另外有一次性的启用时间基线：第一次跑这套汇总之前的历史回复不算未读，
 * 避免升级后把几十条旧消息一次性顶成红点。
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
  /** 聚合键：按发送者当前显示名合并，同一位 agent 的私聊与群聊不拆成两行 */
  key: string
  name: string
  /** 当前头像 id；没有头像时由 UI 回落默认图标 */
  avatarId?: string
  /** 最新一条未读的落点：点这一行时打开对应私聊或群聊消息 */
  target?: AgentUnreadTarget
  count: number
  lastAt: number
}

export interface AgentUnreadSummary {
  /** 条目里的 count 之和 */
  total: number
  /** 按最后一条的时间倒序 */
  entries: AgentUnreadEntry[]
  /** 所有未读里最新的一条时间；没有未读时 0 */
  latestAt: number
}

const EMPTY: AgentUnreadSummary = { total: 0, entries: [], latestAt: 0 }

/**
 * 未读起算时间：第一次启用这套未读汇总时落一个时间点，之前的历史回复不再算未读。
 * 只影响顶栏 / 托盘 / 提示音这一层，不动聊天自己的逐会话已读位置。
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

/** 纯计算，便于单测；markOf 由界面层注入 localStorage 读取器 */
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
}: {
  conversations: readonly Conversation[]
  groupMessages: readonly ChannelMessage[]
  markOf: (channel: string) => ChatReadMark | null
  nameOfConversation: (conversation: Conversation) => string
  /** 群里按 role / agent id 解析当前显示名；旧消息里存的 from.name 不再直接信 */
  nameOfAgent?: (id: string) => string
  avatarOfConversation?: (conversation: Conversation) => string | undefined
  avatarOfAgent?: (id: string) => string | undefined
  userName?: string
  /** 早于这个时间的历史回复不算未读；默认 0（单测用） */
  since?: number
}): AgentUnreadSummary {
  const byKey = new Map<string, AgentUnreadEntry>()

  const add = (
    key: string,
    name: string,
    count: number,
    lastAt: number,
    avatarId?: string,
    target?: AgentUnreadTarget,
  ): void => {
    if (count <= 0) return
    const prev = byKey.get(key)
    if (!prev) {
      byKey.set(key, { key, name, avatarId, target, count, lastAt })
      return
    }
    if (lastAt >= prev.lastAt) {
      if (target) prev.target = target
      if (avatarId) prev.avatarId = avatarId
    }
    prev.count += count
    prev.lastAt = Math.max(prev.lastAt, lastAt)
    if (!prev.name.trim() && name.trim()) prev.name = name
    if (!prev.avatarId && avatarId) prev.avatarId = avatarId
  }

  for (const conversation of conversations) {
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
    )
  }

  const groupByChannel = new Map<string, ChannelMessage[]>()
  for (const message of groupMessages) {
    if (message.kind !== 'group' || message.direction !== 'out' || message.from?.kind !== 'role') continue
    if (!message.goalId || !mentionsUserInGroup(message.text, userName)) continue
    // 评论区有自己的已读位置（GroupChatPanel 的 channelKey 同口径），不能拿主楼已读吞掉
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
      // 旧消息存的是当年的显示名（例如 dispatcher 还叫「经理龟」）；能按 id 解析就用当前名。
      const historical = message.from.name?.trim() || id
      const name = resolved && resolved !== id ? resolved : historical
      add(`name:${name}`, name, 1, message.ts || 0, avatarOfAgent?.(id), {
        kind: 'group',
        goalId: message.goalId!,
        messageId: message.id,
      })
    }
  }

  const entries = [...byKey.values()].sort((a, b) => b.lastAt - a.lastAt)
  return {
    total: entries.reduce((sum, entry) => sum + entry.count, 0),
    entries,
    latestAt: entries[0]?.lastAt ?? 0,
  }
}

/** 订阅会话、群聊、已读位置与 agent 显示名；任一变化都重算一份稳定快照 */
export function useAgentUnread(store: LearnStore, userName?: string): AgentUnreadSummary {
  const readRevision = useChatReadRevision()
  const settings = useSyncExternalStore(subscribeAgentSettings, loadAgentSettings, loadAgentSettings)
  const groupMessages = useSyncExternalStore(subscribeGroupChat, getGroupChatMessages, getGroupChatMessages)

  return useMemo(() => {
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
    })
    // readRevision 是 localStorage 的外部修订号，必须进依赖才能跟着已读位置重算
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.conversations, groupMessages, settings, readRevision, userName])
}
