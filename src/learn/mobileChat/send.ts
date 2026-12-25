/**
 * Send user messages from the mobile app into the desktop agent runtime.
 *
 * The desktop remains the runtime: private chat goes through the global role-work dispatcher
 * (same ledger + runTurn path as the desktop input box), group chat mirrors the desktop group
 * bridge (persist to group feed, @ mention routes directly, otherwise triage by the desktop AI).
 */
import type { AgentProfileId } from '../../agent/agentProfile'
import type { ChannelMessage, ChannelStamp } from '../../agent/types'
import { hasApiKey, loadAiSettings } from '../../ai/settings'
import { liveLearnStore, updateLiveLearnStore } from '../store/live'
import { conversationById } from '../v4/viewSessions'
import { ensureRoleConversation, roleConversationId, roleOfConversation } from '../roleWork/roles'
import { deliverInbound, hasRoleWorkDispatcher } from '../roleWork/dispatch'
import { groupPeer, inboundEnvelope, peerOf, userPeer } from '../roleWork/channels'
import { firstMentionedRoleIdOf, mentionedRoleIdsOf, type MentionRole } from '../roleWork/groupTargets'
import { appendGroupMessage, getGroupChatMessages, patchGroupMessage } from '../groupChat'
import { createGroupDelegationRecord, triageGroupMessageWithRetry } from '../roleWork/groupTriage'
import { t } from '../../i18n'
import { getMobileAgentMembers, memberNameOf, type MobileAgentMember } from './roster'
import { parseChatId } from './read'
import { resolveMobileUploads } from './uploads'

export interface MobileSendOutcome {
  ok: boolean
  error?: string
  ts?: number
  /** When a new deterministic role conversation was created */
  conversationId?: string
}

function runtimeReady(): string | null {
  if (!hasRoleWorkDispatcher()) return t('Desktop agent runtime is not ready — keep the desktop app open')
  if (hasApiKey(loadAiSettings())) return null
  return t('Desktop has no AI API key configured, so the agent cannot run yet')
}

let triageQueue: Promise<void> = Promise.resolve()

function sleepZero(): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, 0))
}

/**
 * Safety net for newly created conversations: roleWork's appendChannel only writes into a
 * conversation already visible through useAgent's getLatest(). If the React commit of a freshly
 * ensured conversation has not flushed yet, the envelope would be dropped; re-check after a tick
 * and append it once (deduplicated by envelope id).
 */
async function appendEnvelopeIfMissing(conversationId: string, envelope: ChannelMessage): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    await new Promise<void>((resolve) => setTimeout(resolve, attempt === 0 ? 0 : 30))
    const live = liveLearnStore()
    if (!live) return
    const current = conversationById(live, conversationId)
    if (!current) continue
    if ((current.channels ?? []).some((m) => m.id === envelope.id)) return
    updateLiveLearnStore((store) => {
      const conv = conversationById(store, conversationId)
      if (!conv || (conv.channels ?? []).some((m) => m.id === envelope.id)) return store
      return {
        ...store,
        conversations: store.conversations.map((c) =>
          c.id === conversationId
            ? { ...c, channels: [...(c.channels ?? []), envelope].slice(-200), updatedAt: Date.now() }
            : c,
        ),
      }
    })
    return
  }
}

/** Deliver one group-chat ledger message to a role (exact desktop bridge semantics) */
async function deliverGroupInbound(
  message: ChannelMessage,
  target: MobileAgentMember,
  activate: boolean,
): Promise<boolean> {
  const goalId = message.goalId
  if (!goalId) return false
  const holder = { convId: '', created: false }
  const updated = updateLiveLearnStore((store) => {
    const ensured = ensureRoleConversation(store, target.id as AgentProfileId, goalId)
    holder.convId = ensured.conversationId
    holder.created = ensured.store !== store
    return ensured.store
  })
  if (!updated) return false
  if (holder.created) await sleepZero()
  const to = peerOf('agent', target.id, target.name)
  const activePeer = activate ? peerOf('agent', target.id, target.name) : undefined
  const cc = message.cc ?? []
  const inbound = inboundEnvelope({
    channel: 'group',
    from: message.from,
    to,
    text: message.text,
    id: message.id,
    ts: message.ts,
    ...(message.attachments ? { attachments: message.attachments } : {}),
    ...(message.extra ? { extra: message.extra } : {}),
    ...(cc.length ? { cc } : {}),
    ...(activePeer ? { mention: activePeer } : {}),
    goalId,
    ...(message.threadId && message.threadRootId
      ? { threadId: message.threadId, threadRootId: message.threadRootId }
      : {}),
  })
  const stamp: ChannelStamp = {
    channel: 'group',
    from: message.from,
    to,
    ts: message.ts,
    envelopeId: message.id,
    goalId,
    ...(message.threadId && message.threadRootId
      ? { threadId: message.threadId, threadRootId: message.threadRootId }
      : {}),
    ...(activePeer ? { mention: true } : {}),
  }
  deliverInbound(
    {
      conversationId: holder.convId,
      role: target.id as AgentProfileId,
      goalId,
      text: message.text,
      stamp,
      envelopeId: message.id,
      ...(message.attachments?.images ? { images: message.attachments.images } : {}),
      ...(message.attachments?.files ? { files: message.attachments.files } : {}),
    },
    inbound,
    { silent: !activate },
  )
  void appendEnvelopeIfMissing(holder.convId, inbound)
  return true
}

function triageGroupMessage(message: ChannelMessage, agents: MobileAgentMember[]): void {
  const goalId = message.goalId
  if (!goalId || !agents.length) return
  const triageAgents = agents.map((agent) => ({
    id: agent.id as AgentProfileId,
    name: agent.name,
    duty: agent.duty?.trim() || agent.name,
  }))
  triageQueue = triageQueue
    .then(async () => {
      const history = getGroupChatMessages()
        .filter((m) => m.kind === 'group' && m.goalId === goalId && m.id !== message.id)
      try {
        const triageInput = {
          text: message.text.trim() || t('(User sent an attachment)'),
          agents: triageAgents,
          history,
          goalId,
        }
        const result = await triageGroupMessageWithRetry(triageInput)
        const target = agents.find((a) => a.id === result.agentId)
        if (target) {
          patchGroupMessage(message.id, {
            delegation: createGroupDelegationRecord(triageInput, { id: target.id as AgentProfileId, name: target.name }, result),
          })
          await deliverGroupInbound(message, target, true)
          return
        }
      } catch (err) {
        console.warn('[mobile-chat] Group message dispatch failed, falling back to default member', err)
      }
      // Mobile has no "pick a taker" popup: fall back to the tutor (or the first member) so the message is not left unanswered.
      const fallback = agents.find((a) => a.id === 'tutor') ?? agents[0]
      if (fallback) await deliverGroupInbound(message, fallback, true)
    })
    .catch((err) => {
      console.warn('[mobile-chat] Group message dispatch queue error', err)
    })
}

function hasUploadPayload(raw: unknown): boolean {
  return Array.isArray(raw) && raw.length > 0
}

async function sendGroupMessage(text: string, goalId: string, rawUploads?: unknown): Promise<MobileSendOutcome> {
  const readyError = runtimeReady()
  if (readyError) return { ok: false, error: readyError }
  const trimmed = text.trim()
  if (!trimmed && !hasUploadPayload(rawUploads)) return { ok: false, error: t('Message cannot be empty') }
  const store = liveLearnStore()
  if (!store?.goals.some((g) => g.id === goalId)) return { ok: false, error: t('Desktop could not find the goal for this group chat') }
  const uploaded = await resolveMobileUploads(rawUploads, goalId)
  if (!uploaded.ok) return { ok: false, error: uploaded.error || t('Failed to send message') }
  const attachments =
    uploaded.images.length || uploaded.files.length
      ? {
          ...(uploaded.images.length ? { images: uploaded.images } : {}),
          ...(uploaded.files.length ? { files: uploaded.files } : {}),
        }
      : undefined

  const agents = getMobileAgentMembers()
  if (!agents.length) return { ok: false, error: t('No agents are available in this group chat') }
  const body = !trimmed ? '' : /[ \u3000]$/.test(text) ? trimmed + ' ' : trimmed

  const mentionRoles: MentionRole[] = agents.map((agent) => ({
    id: agent.id as AgentProfileId,
    names: [agent.name, ...(agent.aliases ?? [])].map((name) => name.trim()).filter(Boolean),
  }))
  const mentionedIds = mentionedRoleIdsOf(body, mentionRoles)
  const explicitMentions = mentionedIds.length > 0
  if (!explicitMentions && body.includes('@')) {
    return { ok: false, error: t('No group member matched that @ mention — check the name or send without @') }
  }

  const targets = explicitMentions ? agents.filter((a) => mentionedIds.includes(a.id as AgentProfileId)) : []
  const activeId = explicitMentions ? firstMentionedRoleIdOf(body, mentionRoles) : undefined
  const active = activeId ? agents.find((a) => a.id === activeId) : undefined
  const from = userPeer()
  const now = Date.now()
  const cc = targets.map((a) => peerOf('agent', a.id, a.name))
  const activePeer = active ? peerOf('agent', active.id, active.name) : undefined
  const message: ChannelMessage = {
    id: 'g-' + crypto.randomUUID(),
    kind: 'group',
    direction: 'in',
    from,
    to: groupPeer(),
    text: body,
    ts: now,
    ...(cc.length ? { cc } : {}),
    ...(explicitMentions && activePeer ? { mention: activePeer } : {}),
    ...(attachments ? { attachments } : {}),
    goalId,
  }
  appendGroupMessage(message)

  if (explicitMentions && targets.length) {
    for (const target of targets) await deliverGroupInbound(message, target, target.id === active?.id)
    return { ok: true, ts: now }
  }

  // No @: hand to the desktop group-message triage agent asynchronously (mobile polls updates).
  triageGroupMessage(message, agents)
  return { ok: true, ts: now }
}

async function sendPrivateMessage(
  conversationId: string,
  text: string,
  opts?: { roleId?: string; goalId?: string; uploads?: unknown },
): Promise<MobileSendOutcome> {
  const readyError = runtimeReady()
  if (readyError) return { ok: false, error: readyError }
  const trimmed = text.trim()
  if (!trimmed && !hasUploadPayload(opts?.uploads)) return { ok: false, error: t('Message cannot be empty') }

  const agents = getMobileAgentMembers()
  const holder: {
    convId: string
    roleId: string
    roleName: string
    goalId: string
    created: boolean
  } = { convId: '', roleId: '', roleName: '', goalId: '', created: false }
  let goalIdToCreate = opts?.goalId ?? ''
  let roleIdToCreate = opts?.roleId ?? ''

  const updated = updateLiveLearnStore((store) => {
    let next = store
    let targetId = conversationId
    let conv = conversationById(next, targetId)
    if (!conv) {
      if (!roleIdToCreate && conversationId.startsWith('cv:')) {
        // Deterministic role conversation id `cv:<role>:<goalId>` (goal ids are UUIDs without colons)
        for (const goal of next.goals ?? []) {
          for (const agent of agents) {
            if (roleConversationId(goal.id, agent.id as AgentProfileId) === conversationId) {
              goalIdToCreate = goal.id
              roleIdToCreate = agent.id
              break
            }
          }
          if (roleIdToCreate) break
        }
      }
      if (roleIdToCreate && goalIdToCreate) {
        const ensured = ensureRoleConversation(next, roleIdToCreate as AgentProfileId, goalIdToCreate)
        next = ensured.store
        targetId = ensured.conversationId
        conv = conversationById(next, targetId)
        holder.created = next !== store
      }
    }
    if (!conv) return store
    const roleId = roleOfConversation(conv)
    holder.convId = conv.id
    holder.roleId = roleId
    holder.roleName = memberNameOf(agents, roleId, conv.voice) || t('Unknown member')
    holder.goalId = conv.goalId
    return next
  })
  if (!updated || !holder.convId) {
    return { ok: false, error: t('Desktop could not find this private chat — refresh the chat list and try again') }
  }
  if (holder.created) {
    // Let the live store commit before the dispatcher reads getLatest() to append the envelope.
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
  const uploadGoalId = holder.goalId || liveLearnStore()?.activeGoalId || ''
  const uploaded = await resolveMobileUploads(opts?.uploads, uploadGoalId)
  if (!uploaded.ok) return { ok: false, error: uploaded.error || t('Failed to send message') }
  const attachments =
    uploaded.images.length || uploaded.files.length
      ? {
          ...(uploaded.images.length ? { images: uploaded.images } : {}),
          ...(uploaded.files.length ? { files: uploaded.files } : {}),
        }
      : undefined
  const envelope = inboundEnvelope({
    channel: 'user',
    from: userPeer(),
    to: peerOf('agent', holder.roleId, holder.roleName),
    text: trimmed,
    ...(attachments ? { attachments } : {}),
  })
  const stamp: ChannelStamp = {
    channel: 'user',
    from: envelope.from,
    to: envelope.to,
    ts: envelope.ts,
    envelopeId: envelope.id,
  }
  deliverInbound(
    {
      conversationId: holder.convId,
      role: holder.roleId as AgentProfileId,
      goalId: holder.goalId || undefined,
      text: trimmed,
      stamp,
      envelopeId: envelope.id,
      ...(uploaded.images.length ? { images: uploaded.images } : {}),
      ...(uploaded.files.length ? { files: uploaded.files } : {}),
    },
    envelope,
  )
  void appendEnvelopeIfMissing(holder.convId, envelope)
  return { ok: true, ts: envelope.ts, conversationId: holder.convId }
}

export async function sendMobileMessage(params: {
  chatId: string
  text: string
  roleId?: string
  goalId?: string
  uploads?: unknown
}): Promise<MobileSendOutcome> {
  const parsed = parseChatId(params.chatId)
  if (!parsed) return { ok: false, error: t('Unknown chat') }
  const text = typeof params.text === 'string' ? params.text : ''
  if (parsed.kind === 'group') return await sendGroupMessage(text, parsed.goalId, params.uploads)
  return await sendPrivateMessage(parsed.conversationId, text, {
    roleId: typeof params.roleId === 'string' ? params.roleId : undefined,
    goalId: typeof params.goalId === 'string' ? params.goalId : undefined,
    uploads: params.uploads,
  })
}