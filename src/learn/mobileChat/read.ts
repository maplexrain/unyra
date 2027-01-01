/**
 * Build mobile chat summaries and thread snapshots from the live desktop stores:
 * - group chats come from the separate group-chat ledger (one per learning goal);
 * - direct chats come from each role conversation's `channels` (kind: 'user'), with a legacy
 *   fallback to the visible thinking-layer messages when no channel log exists yet;
 * - live running / streaming state comes from the runtime mirror updated by useAgent.
 */
import type { ChannelMessage, Conversation } from '../../agent/types'
import type { GoalRecord } from '../v4/model'
import type { LearnStore } from '../types'
import type { LinkChatMessage, LinkChatSummary, LinkChatThread } from '../../../shared/link'
import { getGroupChatMessages, getGroupName } from '../groupChat'
import { roleConversationsOfGoal, roleConversationId, roleOfConversation } from '../roleWork/roles'
import { getAllNodes } from '../v4/selectors'
import { t } from '../../i18n'
import { formatChannelMessage, formatLegacyMessage, liveTextOf } from './format'
import { getMobileAgentMembers, memberNameOf, type MobileAgentMember } from './roster'
import { getMobileAgentRuntime } from './runtime'

export const GROUP_CHAT_PREFIX = 'group:'
export const DIRECT_CHAT_PREFIX = 'direct:'
/** Legacy direct-chat id prefix kept readable for already-shared links */
const LEGACY_LINK_PREFIX = 'private:'

export function groupChatIdOf(goalId: string): string {
  return GROUP_CHAT_PREFIX + goalId
}

export function directChatIdOf(conversationId: string): string {
  return DIRECT_CHAT_PREFIX + conversationId
}

export type ParsedChatId = { kind: 'group'; goalId: string } | { kind: 'direct'; conversationId: string }

export function parseChatId(chatId: string): ParsedChatId | null {
  if (chatId.startsWith(GROUP_CHAT_PREFIX)) {
    const goalId = chatId.slice(GROUP_CHAT_PREFIX.length)
    return goalId ? { kind: 'group', goalId } : null
  }
  for (const prefix of [DIRECT_CHAT_PREFIX, LEGACY_LINK_PREFIX]) {
    if (!chatId.startsWith(prefix)) continue
    const conversationId = chatId.slice(prefix.length)
    return conversationId ? { kind: 'direct', conversationId } : null
  }
  return null
}

function goalById(store: LearnStore, goalId: string): GoalRecord | undefined {
  return store.goals.find((g) => g.id === goalId)
}

export function groupTitleOf(goal: GoalRecord | undefined, goalId: string): string {
  const custom = getGroupName(goalId).trim()
  if (custom) return custom
  const title = goal?.title?.trim()
  return title || t('Group')
}

function compactPreview(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 80)
}

function previewOfMessage(m: LinkChatMessage): string {
  const prefix = m.kind === 'setting' ? `[${t('Setting changed')}] ` : m.kind === 'ask' ? `[${t('Needs confirmation')}] ` : m.kind === 'delivery' ? `[${t('Work delivery')}] ` : ''
  const body = m.text || m.title || (m.images?.length ? `[${t('Image')}]` : m.files?.length ? `[${t('File')}]` : '')
  return compactPreview(prefix + body)
}

export function visibleDirectChannels(conv: Conversation): ChannelMessage[] {
  return (conv.channels ?? []).filter((m) => m.kind === 'user').sort((a, b) => a.ts - b.ts)
}

function legacyVisibleMessages(conv: Conversation) {
  // Once a channel log exists, the direct thread is defined solely by `kind === 'user'` channel
  // entries; the thinking-layer `messages` array mixes in group / work / agent-channel turns and
  // must never leak into the direct chat as a fallback.
  if ((conv.channels ?? []).length > 0) return []
  const sorted = conv.messages.filter((m) => !m.hidden).sort((a, b) => a.ts - b.ts)
  const out: Conversation['messages'] = []
  // Legacy conversations created before channel stamps exist have no `channel` field at all.
  // For conversations that also received group turns (stamped `channel: 'group'`), keep only
  // direct user turns and the assistant replies that immediately follow them.
  let directTurn = true
  for (const m of sorted) {
    if (m.role === 'user') {
      directTurn = !m.channel || m.channel.channel === 'user'
      if (directTurn) out.push(m)
    } else if (m.role === 'assistant' || m.role === 'system') {
      if (directTurn) out.push(m)
    }
  }
  return out
}

/** Last visible message of a direct conversation, normalized for mobile */
export function lastDirectMessage(
  chatId: string,
  conv: Conversation,
  roleId: string,
  roleName: string,
  agents: readonly MobileAgentMember[],
): LinkChatMessage | null {
  const channels = visibleDirectChannels(conv)
  if (channels.length) return formatChannelMessage(chatId, channels[channels.length - 1]!, agents)
  const legacy = legacyVisibleMessages(conv)
  for (let i = legacy.length - 1; i >= 0; i--) {
    const formatted = formatLegacyMessage(roleId, roleName, legacy[i]!)
    if (formatted) return formatted
  }
  return null
}

function groupMessagesOf(goalId: string): ChannelMessage[] {
  // Comment-thread replies (threadRootId present) live inside their own thread on desktop and do not
  // belong to the first-level group stream; mobile has no thread view, so keep only top-level posts.
  return getGroupChatMessages()
    .filter((m) => m.kind === 'group' && m.goalId === goalId && !m.threadRootId)
    .sort((a, b) => a.ts - b.ts)
}

function lastGroupPreview(messages: ChannelMessage[], agents: readonly MobileAgentMember[]): { preview: string; sender?: string; ts: number; count: number } {
  const count = messages.length
  let ts = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!
    if (m.threadRootId) continue
    if (!m.text.trim() && !m.attachments?.images?.length && !m.attachments?.files?.length && !m.ask && !m.setting) continue
    const formatted = formatChannelMessage('', m, agents)
    ts = m.ts
    const sender = m.from.kind === 'user' ? t('Me') : memberNameOf(agents, m.from.id, m.from.name) || t('Unknown member')
    return { preview: previewOfMessage(formatted), sender, ts, count }
  }
  if (count) ts = messages[messages.length - 1]!.ts
  return { preview: '', ts, count }
}

function directTitle(roleId: string, agents: readonly MobileAgentMember[]): string {
  return memberNameOf(agents, roleId) || t('Unknown member')
}

function goalRunning(store: LearnStore, goalId: string): boolean {
  const runtime = getMobileAgentRuntime()
  return store.conversations.some((c) => c.goalId === goalId && Boolean(runtime.running[c.id]))
}

export function buildChatList(store: LearnStore, goalId?: string | null): LinkChatSummary[] {
  const agents = getMobileAgentMembers()
  const runtime = getMobileAgentRuntime()
  const allGoals = [...(store.goals ?? [])].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
  const goals = goalId ? allGoals.filter((g) => g.id === goalId) : allGoals
  const fallbackGoalId = store.activeGoalId && allGoals.some((g) => g.id === store.activeGoalId)
    ? store.activeGoalId
    : allGoals[0]?.id ?? null
  const activeGoalId = goalId || fallbackGoalId
  const out: LinkChatSummary[] = []
  const seenDirect = new Set<string>()
  const memberAvatarIds = agents.slice(0, 4).map((a) => a.avatarId).filter(Boolean)

  for (const goal of goals) {
    const goalTitle = goal.title?.trim() || t('Untitled goal')
    const groupMessages = groupMessagesOf(goal.id)
    const last = lastGroupPreview(groupMessages, agents)
    out.push({
      id: groupChatIdOf(goal.id),
      kind: 'group',
      title: groupTitleOf(goal, goal.id),
      goalId: goal.id,
      goalTitle,
      ...(memberAvatarIds.length ? { memberAvatarIds } : {}),
      memberCount: agents.length,
      preview: last.preview || t('No group messages yet — send one to dispatch the agent team'),
      ...(last.sender && last.preview ? { previewSender: last.sender } : {}),
      lastMessageAt: last.ts || 0,
      messageCount: last.count,
      running: goalRunning(store, goal.id),
    })

    const isActive = goal.id === activeGoalId
    const memberIds = new Set(agents.map((a) => a.id))
    const candidateRoles = isActive
      ? agents.map((a) => a.id)
      : Array.from(new Set(store.conversations.filter((c) => c.goalId === goal.id).map((c) => roleOfConversation(c))))

    for (const roleId of candidateRoles) {
      if (!isActive && !memberIds.has(roleId)) continue
      const conv = roleConversationsOfGoal(store, goal.id, roleId as Parameters<typeof roleConversationsOfGoal>[2])[0]
      const conversationId = conv?.id ?? roleConversationId(goal.id, roleId as Parameters<typeof roleConversationId>[1])
      const chatId = directChatIdOf(conversationId)
      if (seenDirect.has(chatId)) continue
      if (!conv && !isActive) continue
      seenDirect.add(chatId)
      const title = directTitle(roleId, agents)
      const lastMsg = conv ? lastDirectMessage(chatId, conv, roleId, title, agents) : null
      const legacyCount = conv && !visibleDirectChannels(conv).length ? legacyVisibleMessages(conv).filter((m) => formatLegacyMessage(roleId, title, m)).length : 0
      const messageCount = conv ? visibleDirectChannels(conv).length || legacyCount : 0
      const member = agents.find((a) => a.id === roleId)
      out.push({
        id: chatId,
        kind: 'direct',
        title,
        goalId: goal.id,
        goalTitle,
        roleId,
        conversationId,
        ...(member?.avatarId ? { avatarId: member.avatarId } : {}),
        preview: lastMsg ? previewOfMessage(lastMsg) : t('No messages yet — say hello'),
        ...(lastMsg && lastMsg.sender !== 'user' ? { previewSender: lastMsg.senderName } : {}),
        lastMessageAt: lastMsg?.ts ?? 0,
        messageCount,
        running: Boolean(conv && runtime.running[conv.id]),
      })
    }
  }

  out.sort((a, b) => {
    if (b.lastMessageAt !== a.lastMessageAt) return b.lastMessageAt - a.lastMessageAt
    if (a.kind !== b.kind) return a.kind === 'group' ? -1 : 1
    return a.title.localeCompare(b.title)
  })
  return out
}

function resolveDirectConversation(
  store: LearnStore,
  conversationId: string,
  agents: readonly MobileAgentMember[],
): { conv?: Conversation; roleId: string; title: string; goalId?: string } {
  const existing = store.conversations.find((c) => c.id === conversationId)
  if (existing) {
    const roleId = roleOfConversation(existing)
    return { conv: existing, roleId, title: directTitle(roleId, agents), goalId: existing.goalId }
  }
  for (const goal of store.goals ?? []) {
    for (const agent of agents) {
      if (roleConversationId(goal.id, agent.id as Parameters<typeof roleConversationId>[1]) === conversationId) {
        return { roleId: agent.id, title: agent.name, goalId: goal.id }
      }
    }
  }
  const roleId = roleOfConversation(undefined)
  return { roleId, title: directTitle(roleId, agents) }
}

/**
 * Incremental thread sync: when the phone supplies the timestamp of the newest cached message,
 * only newer messages plus status-bearing cards (ask / setting) are returned; the phone merges
 * them by id into its local cache, so already-fetched history is not re-sent on every poll.
 */
function sliceForSince(messages: LinkChatMessage[], sinceTs?: number): LinkChatMessage[] {
  if (!sinceTs || sinceTs <= 0) return messages
  return messages.filter((m) => m.ts > sinceTs || m.kind === 'ask' || m.kind === 'setting')
}

export const THREAD_PAGE_SIZE = 40
const MAX_THREAD_PAGE_SIZE = 100
const INCREMENTAL_WINDOW = 300

export interface ThreadPageOptions {
  /** Return messages strictly older than this message id (Telegram/WeChat style history paging) */
  beforeId?: string
  limit?: number
}

function resolvePageRange(total: number, raw: readonly { id: string }[], page?: ThreadPageOptions): { start: number; end: number; hasMore: boolean } {
  const requested = page?.limit && Number.isFinite(page.limit) ? Math.floor(page.limit) : THREAD_PAGE_SIZE
  const limit = Math.max(1, Math.min(MAX_THREAD_PAGE_SIZE, requested))
  let end = total
  const beforeId = page?.beforeId?.trim()
  if (beforeId) {
    const idx = raw.findIndex((m) => m.id === beforeId)
    if (idx < 0) return { start: 0, end: 0, hasMore: false }
    end = idx
  }
  const start = Math.max(0, end - limit)
  return { start, end, hasMore: start > 0 }
}

export function buildThread(
  store: LearnStore,
  chatId: string,
  sinceTs?: number,
  page?: ThreadPageOptions,
): LinkChatThread {
  const parsed = parseChatId(chatId)
  const agents = getMobileAgentMembers()
  const runtime = getMobileAgentRuntime()

  if (!parsed) {
    return { chatId, kind: 'direct', title: t('Unknown chat'), messages: [], running: false, updatedAt: 0, hasMore: false }
  }

  if (parsed.kind === 'group') {
    const goal = goalById(store, parsed.goalId)
    const title = groupTitleOf(goal, parsed.goalId)
    const rawAll = groupMessagesOf(parsed.goalId)
    const newestTs = rawAll.length ? rawAll[rawAll.length - 1]!.ts : 0
    if (sinceTs && sinceTs > 0) {
      const allMessages = rawAll.slice(-INCREMENTAL_WINDOW).map((m) => formatChannelMessage(chatId, m, agents))
      return {
        chatId,
        kind: 'group',
        title,
        messages: sliceForSince(allMessages, sinceTs),
        running: goalRunning(store, parsed.goalId),
        updatedAt: newestTs || goal?.updatedAt || 0,
        hasMore: false,
      }
    }
    const range = resolvePageRange(rawAll.length, rawAll, page)
    const messages = rawAll.slice(range.start, range.end).map((m) => formatChannelMessage(chatId, m, agents))
    const lastTs = messages.length ? messages[messages.length - 1]!.ts : 0
    return {
      chatId,
      kind: 'group',
      title,
      messages,
      running: goalRunning(store, parsed.goalId),
      updatedAt: newestTs || lastTs || goal?.updatedAt || 0,
      hasMore: range.hasMore,
    }
  }

  const { conv, roleId, title } = resolveDirectConversation(store, parsed.conversationId, agents)
  const running = conv ? Boolean(runtime.running[conv.id]) : false
  const streamingText = conv ? liveTextOf(runtime.streams[conv.id]?.parts) : ''
  let messages: LinkChatMessage[] = []
  let newestTs = 0
  let hasMore = false

  if (conv) {
    const channels = visibleDirectChannels(conv)
    if (sinceTs && sinceTs > 0) {
      const formatted = channels.length
        ? channels.slice(-INCREMENTAL_WINDOW).map((m) => formatChannelMessage(chatId, m, agents))
        : legacyVisibleMessages(conv)
            .slice(-INCREMENTAL_WINDOW)
            .map((m) => formatLegacyMessage(roleId, title, m))
            .filter((m): m is LinkChatMessage => Boolean(m))
      messages = sliceForSince(formatted, sinceTs)
      newestTs = formatted.length ? formatted[formatted.length - 1]!.ts : 0
    } else if (channels.length) {
      newestTs = channels[channels.length - 1]!.ts
      const range = resolvePageRange(channels.length, channels, page)
      messages = channels.slice(range.start, range.end).map((m) => formatChannelMessage(chatId, m, agents))
      hasMore = range.hasMore
    } else {
      const legacyRaw = legacyVisibleMessages(conv)
      newestTs = legacyRaw.length ? legacyRaw[legacyRaw.length - 1]!.ts : 0
      const range = resolvePageRange(legacyRaw.length, legacyRaw, page)
      let { start, end } = range
      hasMore = range.hasMore
      const formatRange = (from: number, to: number) =>
        legacyRaw
          .slice(from, to)
          .map((m) => formatLegacyMessage(roleId, title, m))
          .filter((m): m is LinkChatMessage => Boolean(m))
      messages = formatRange(start, end)
      // Some legacy entries are tool-only / hidden and format to null; keep walking older pages until
      // this page has visible messages (or history is exhausted) so the client never gets stuck.
      const limit = Math.max(1, Math.min(MAX_THREAD_PAGE_SIZE, Math.floor(page?.limit ?? THREAD_PAGE_SIZE)))
      while (!messages.length && start > 0) {
        end = start
        start = Math.max(0, end - limit)
        hasMore = start > 0
        messages = formatRange(start, end)
      }
    }
  }
  const lastTs = messages.length ? messages[messages.length - 1]!.ts : 0
  return {
    chatId,
    kind: 'direct',
    title,
    messages,
    running,
    ...(streamingText ? { streamingText } : {}),
    updatedAt: newestTs || lastTs || conv?.updatedAt || 0,
    hasMore,
  }
}

/** Helper used when sending into an empty active-goal direct chat (deterministic conversation id) */
export function nodeIdOfGoal(store: LearnStore, goalId: string): string | null {
  const goal = goalById(store, goalId)
  if (goal?.rootNodeId) return goal.rootNodeId
  return getAllNodes(store).find((n) => n.goalId === goalId)?.id ?? null
}