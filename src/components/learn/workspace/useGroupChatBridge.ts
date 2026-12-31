/**
 * Bridge between group chat and the host store: group-chat feed subscription, goal filtering, and
 * user-message delivery extracted out of AgentSlot.
 *
 * Group chat is a separate ledger (learn/groupChat); the role's private chat / mind is another
 * session set. This file handles only:
 * - read the group-chat feed and filter by the current goal;
 * - on a user group message, first append to the group feed, then deliver one `channel:'group'`
 *   inbound message to each @-mentioned role;
 * - with no @, no default role: silently ask 'who to assign to' above the input box first; if
 *   nothing is picked in 3 seconds, hand it to the background group-message dispatch agent to judge,
 *   then deliver to the selected role.
 *
 * A separate module keeps AgentSlot a thin shell of 'read props → arrange layout', without piling
 * channel details back in.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ChannelMessage, PendingFile, PendingImage } from '../../../agent/types'
import type { LearnStore } from '../../../learn/types'
import { savePendingToTemp } from '../../../learn/agent/tempFiles'
import { ensureGroupAgentConversation } from '../../../learn/roleWork/roles'
import { resolveGroupGoalId } from '../../../learn/groupBindings'
import { buildGroupUserMessage, deliverGroupInbound as deliverGroupEnvelope, runGroupTriage } from '../../../learn/roleWork/groupDelivery'
import { firstMentionedRoleIdOf, mentionedRoleIdsOf, type MentionRole } from '../../../learn/roleWork/groupTargets'
import { appendGroupMessage, getGroupChat, getGroupChatMessages, getGroupName, groupThreadIdOf, patchGroupMessage, subscribeGroupChat, threadRootIdOf, type GroupChatRecord } from '../../../learn/groupChat'
import { maybeAutoNameGoal } from '../../../learn/goalTitle'
import { isTipRequestTestCommand, triggerTipRequestNow } from '../../../learn/tipRequest'
import type { GroupChatAgent } from '../../agent/panel/GroupChatPanel'

/** After three classification retries still fail, hand it to the user to specify the target manually. */
export interface GroupTriageFallback {
  message: ChannelMessage
  agents: GroupChatAgent[]
}

/**
 * When the user did not @ anyone, silently ask 'who to assign to' first: the message already landed
 * in the group; the UI shows a light prompt above the input box to pick; if ignored, dispatch
 * automatically by the AI scheduler.
 */
export interface GroupDispatchAsk {
  message: ChannelMessage
  agents: GroupChatAgent[]
}

/** Wait window for the silent ask: within this window no one picked, so it goes to the dispatch agent. */
export const GROUP_DISPATCH_ASK_MS = 3000

/** Pending group-chat attachment (not on disk yet; on send it is transferred into the goal resource library by the bridge). */
export interface GroupSendAttachments {
  images?: PendingImage[]
  files?: PendingFile[]
}

export interface GroupChatBridge {
  /** Group-chat messages under the current goal (old to new; top-level main posts and comment replies are all here, the UI layers them itself). */
  messages: ChannelMessage[]
  /** The current goal's own group name (unrenamed = the default group label). */
  groupName: string
  /** Current group record for the settings sidebar: created date / bound goal / member ids. */
  groupRecord: GroupChatRecord | null
  /**
   * User group message: @ picks members; with no @ it goes to the group-message dispatch agent (no
   * default assistant turtle). When threadId is passed, it lands in that comment thread (index
   * `channelId>messageId`); the reply still goes to the mentioned / dispatch-selected member. With
   * an attachment, returns a Promise: first transfer the image/file, then write the referenced
   * message to the ledger; transfer failure rejects — it must not degrade into an attachment-less
   * message. Returns false = send rejected; true = message already in the group feed, the no-@
   * delivery finishes async in the background.
   */
  send: (
    text: string,
    targetIds: GroupChatAgent['id'][],
    threadId?: string,
    attachments?: GroupSendAttachments,
  ) => boolean | Promise<boolean>
  /** Scheduled auto retry still failed: the group-chat panel pops a selection, the user explicitly specifies who takes over. */
  triageFallback: GroupTriageFallback | null
  assignTriageFallback: (agentId: GroupChatAgent['id']) => void
  dismissTriageFallback: () => void
  /** The no-@ message is in the group feed, waiting for the user to name a taker (auto-dispatched if not picked within 3 seconds). */
  dispatchAsk: GroupDispatchAsk | null
  /** No-@ messages currently being classified by the semantic dispatcher. */
  dispatchingIds: string[]
  /** Who the user picked in the silent-ask bar: deliver to this one immediately, no dispatch. */
  assignDispatch: (agentId: GroupChatAgent['id']) => void
  /** User hands the choice back to the AI: skip the wait, dispatch now. */
  letDispatchAuto: () => void
}

export function useGroupChatBridge({
  goalId,
  groupId: groupIdProp,
  agents,
  getLatest,
  set,
  dispatchWaitMs = GROUP_DISPATCH_ASK_MS,
}: {
  /** Bound goal of the current group; legacy callers pass only goalId and use it as the group id */
  goalId: string | null
  /** Current group chat id (independent groups have no goalId) */
  groupId?: string | null
  agents: GroupChatAgent[]
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  /** Wait window for the no-@ silent ask; tests may shorten it, production defaults to 3 seconds. */
  dispatchWaitMs?: number
}): GroupChatBridge {
  const groupId = groupIdProp ?? goalId
  const storeNow = getLatest()
  const groupGoalId = groupId ? (resolveGroupGoalId(storeNow, groupId) ?? goalId ?? undefined) : undefined
  const all = useSyncExternalStore(subscribeGroupChat, getGroupChatMessages, getGroupChatMessages)
  const groupName = useSyncExternalStore(
    subscribeGroupChat,
    () => (groupId ? getGroupName(groupId) : ''),
    () => '',
  )
  const groupRecord = useSyncExternalStore(
    subscribeGroupChat,
    () => (groupId ? (getGroupChat(groupId) ?? null) : null),
    () => null,
  )
  const messages = useMemo(
    () => (groupId ? all.filter((m) => m.kind === 'group' && (m.groupId ?? m.goalId) === groupId) : []),
    [all, groupId],
  )
  /**
   * Serial dispatch queue for no-@ messages: when two messages go out back to back, finish
   * classifying and delivering the first before the second judges from the already-written group
   * chat; otherwise the two classifications read the same history at once and jump the queue.
   */
  const triageQueue = useRef<Promise<void>>(Promise.resolve())
  const [triageFallback, setTriageFallback] = useState<GroupTriageFallback | null>(null)
  // On group switch, do not carry over the previous group's failure popup; the message itself stays in its own group feed.
  const currentFallback =
    triageFallback && (triageFallback.message.groupId ?? triageFallback.message.goalId) === groupId ? triageFallback : null
  /**
   * Silent ask 'who to assign to': the no-@ message lands in the group feed first, then asks above
   * the input box for 3 seconds; if the user picks, deliver directly to that one; ignored only then
   * goes to the dispatch agent.
   */
  const [dispatchAsk, setDispatchAsk] = useState<GroupDispatchAsk | null>(null)
  const dispatchAskRef = useRef<GroupDispatchAsk | null>(null)
  const dispatchTimerRef = useRef<number | null>(null)
  /** Latest runTriage closure; unmount cleanup flushes a pending no-@ message through it. */
  const runTriageRef = useRef<(ask: GroupDispatchAsk) => void>(() => {})
  const [dispatchingIds, setDispatchingIds] = useState<string[]>([])

  /**
   * Deliver one ledger-written group message to a role.
   *
   * `activate` decides whether this hop is truly an 'activation': only the sole target starts a turn;
   * other @s only cc the context. The group message body carries no `mention` field, so the UI does
   * not disguise the scheduler's chosen target as someone the user @-mentioned.
   */
  const deliverGroupInbound = (
    message: ChannelMessage,
    target: GroupChatAgent,
    activate: boolean,
  ): void => {
    const targetGroupId = message.groupId ?? message.goalId ?? groupId
    if (!targetGroupId) return
    const targetGoalId = message.goalId ?? resolveGroupGoalId(getLatest(), targetGroupId) ?? undefined
    const ensured = ensureGroupAgentConversation(getLatest(), {
      groupId: targetGroupId,
      goalId: targetGoalId ?? null,
      agentId: target.id,
    })
    if (ensured.store !== getLatest()) set(ensured.store)
    deliverGroupEnvelope({
      message,
      conversationId: ensured.conversationId,
      role: target.id,
      roleName: target.name,
      activate,
      ...(targetGoalId ? { goalId: targetGoalId } : {}),
    })
  }

  const clearDispatchTimer = (): void => {
    if (dispatchTimerRef.current !== null) {
      window.clearTimeout(dispatchTimerRef.current)
      dispatchTimerRef.current = null
    }
  }
  // On component unmount / goal switch, a pending silent ask must not be dropped: nobody can pick
  // it anymore, so flush it straight to the dispatcher instead of leaving the message unanswered.
  useEffect(
    () => () => {
      const pending = dispatchAskRef.current
      dispatchAskRef.current = null
      clearDispatchTimer()
      if (pending) runTriageRef.current(pending)
    },
    [],
  )

  const closeDispatchAsk = (): void => {
    clearDispatchTimer()
    dispatchAskRef.current = null
    setDispatchAsk(null)
  }

  /**
   * Hand to the group-message dispatch agent: serial queue, so two no-@ messages do not classify at
   * once and jump each other. After three retries still failing, do not fabricate a reply; fall back
   * to a 'specify taker manually' popup.
   */
  const runTriage = (ask: GroupDispatchAsk): void => {
    const targetGroupId = ask.message.groupId ?? ask.message.goalId ?? groupId
    const triageAgents = ask.agents.map((agent) => ({
      id: agent.id,
      name: agent.name,
      duty: agent.duty?.trim() || agent.name,
    }))
    if (!targetGroupId || !triageAgents.length) return
    const messageId = ask.message.id
    setDispatchingIds((prev) => (prev.includes(messageId) ? prev : [...prev, messageId]))
    triageQueue.current = triageQueue.current
      .then(async () => {
        const triaged = await runGroupTriage({
          message: ask.message,
          agents: triageAgents,
          emptyText: '(the user sent an attachment)',
        })
        if (!triaged) throw new Error('Group triage returned no matching target')
        const target = ask.agents.find((agent) => agent.id === triaged.target.id)
        if (!target) throw new Error('Group triage target is not in the member list')
        deliverGroupInbound(ask.message, target, true)
      })
      .catch((err: unknown) => {
        // Three retries still failed: do not fabricate a group message; pop an explicit selection for the user to name the taker.
        console.warn('[group-triage] Failed to dispatch the un-@ed group message; waiting for manual selection', err)
        setTriageFallback({ message: ask.message, agents: triageAgents })
      })
      .finally(() => {
        setDispatchingIds((prev) => (prev.includes(messageId) ? prev.filter((id) => id !== messageId) : prev))
      })
  }
  runTriageRef.current = runTriage

  /**
   * Ask 'who to assign to' for a no-@ message first: within 3 seconds the user picks and that one
   * gets it; on timeout (or when the user hands it to AI explicitly) it goes to the dispatch agent.
   * The message is already in the group by then.
   */
  const askWhoToDispatch = (ask: GroupDispatchAsk): void => {
    // A second message arrives while the first still waits for a pick: hand the first to dispatch immediately, do not let it be silently crowded out.
    const prev = dispatchAskRef.current
    if (prev) {
      closeDispatchAsk()
      runTriage(prev)
    }
    // With only one dispatchable member in the group there is no ambiguity; deliver straight to him.
    if (ask.agents.length === 1) {
      const only = ask.agents[0]!
      deliverGroupInbound(ask.message, only, true)
      return
    }
    dispatchAskRef.current = ask
    setDispatchAsk(ask)
    clearDispatchTimer()
    dispatchTimerRef.current = window.setTimeout(() => {
      dispatchTimerRef.current = null
      const current = dispatchAskRef.current
      if (!current) return
      closeDispatchAsk()
      runTriage(current)
    }, dispatchWaitMs)
  }

  /** User picked someone from the silent-ask bar: deliver immediately, clear the timer. */
  const assignDispatch = (agentId: GroupChatAgent['id']): void => {
    const ask = dispatchAskRef.current
    if (!ask) return
    const target = ask.agents.find((agent) => agent.id === agentId)
    if (!target) return
    closeDispatchAsk()
    deliverGroupInbound(ask.message, target, true)
  }

  /** User does not want to pick: skip the remaining wait, hand to the dispatch agent at once. */
  const letDispatchAuto = (): void => {
    const ask = dispatchAskRef.current
    if (!ask) return
    closeDispatchAsk()
    runTriage(ask)
  }

  interface SendPlan {
    body: string
    targets: GroupChatAgent['id'][]
    activeId?: GroupChatAgent['id']
    explicitMentions: boolean
    needsTriage: boolean
    threadId?: string
    threadRootId?: string | null
  }

  /**
   * Judge 'can it be sent' first, then touch the disk.
   *
   * Order matters: a wrong @ must not transfer the image into the resource library first — that
   * leaves an orphan nobody ever references. So validation and ledger-writing are two steps;
   * attachment transfer happens only after the plan is settled.
   */
  const buildSendPlan = (
    text: string,
    targetIds: GroupChatAgent['id'][],
    threadId: string | undefined,
    hasAttachments: boolean,
  ): SendPlan | null => {
    const trimmed = text.trim()
    // The group-chat @ delimiter is the space after the name: this trailing space must not be trimmed.
    const body = trimmed && /[ \u3000]$/.test(text) ? trimmed + ' ' : trimmed
    if ((!body && !hasAttachments) || !groupId) return null
    const threadRootId = threadId ? threadRootIdOf(threadId) : null
    if (threadId && (!threadRootId || threadId !== groupThreadIdOf(groupId, threadRootId))) return null
    /*
     * Same discipline as the role side: the `@name` in the body is more trustworthy than the
     * targetIds the caller passes. This way even if the UI / model computes the target wrong,
     * @turtle-tutor only routes to the tutor, never misdelivered to the designer.
     */
    const mentionRoles: MentionRole[] = agents.map((agent) => ({
      id: agent.id,
      names: [agent.name, ...(agent.aliases ?? [])].map((name) => name.trim()).filter(Boolean),
    }))
    const mentionedIds = mentionedRoleIdsOf(body, mentionRoles)
    const explicitMentions = mentionedIds.length > 0
    // Reject when the body contains @ but no member parses out, to avoid misdelivery; enter dispatch only when the body has no @ at all.
    if (!explicitMentions && body.includes('@')) return null
    const targets = [
      ...new Set((explicitMentions ? mentionedIds : targetIds).filter((id) => agents.some((a) => a.id === id))),
    ]
    const activeId = explicitMentions ? firstMentionedRoleIdOf(body, mentionRoles) : targets[0]
    const active = activeId ? agents.find((a) => a.id === activeId) : undefined
    /*
     * No @ and no caller-provided target = this message goes to the group-message dispatch agent;
     * write to the group feed first, then classify and deliver async. With an @ / explicit target,
     * still deliver synchronously, keeping the original strict @ semantics.
     */
    const needsTriage = !explicitMentions && targets.length === 0
    if (!needsTriage && !active) return null
    return {
      body,
      targets,
      ...(activeId ? { activeId } : {}),
      explicitMentions,
      needsTriage,
      ...(threadId ? { threadId } : {}),
      ...(threadRootId ? { threadRootId } : {}),
    }
  }

  /** Ledger-writing and delivery after the plan is settled: body, @s, comment-thread index all take shape here. */
  const commitSend = (
    plan: SendPlan,
    attachments?: ChannelMessage['attachments'],
  ): boolean => {
    if (!groupId) return false
    const now = Date.now()
    const active = plan.activeId ? agents.find((a) => a.id === plan.activeId) : undefined
    const hasAttach = Boolean(attachments?.images?.length || attachments?.files?.length)
    const message: ChannelMessage = buildGroupUserMessage({
      groupId,
      ...(groupGoalId ? { goalId: groupGoalId } : {}),
      text: plan.body,
      ts: now,
      targets: plan.explicitMentions
        ? plan.targets.map((id) => {
            const agent = agents.find((a) => a.id === id)!
            return { id, name: agent.name }
          })
        : [],
      ...(plan.explicitMentions && active ? { active: { id: active.id, name: active.name } } : {}),
      ...(hasAttach && attachments ? { attachments } : {}),
      ...(plan.threadId && plan.threadRootId ? { threadId: plan.threadId, threadRootId: plan.threadRootId } : {}),
    })
    appendGroupMessage(message)
    /*
     * When the goal is still called 'new goal [n]', use the first line of this user's group message
     * to give it a proper name. Placed after the group write, before delivery: delivery triggers a
     * role turn; with the title in place the UI does not flash a placeholder name for a frame.
     * Generated async, with a fallback on failure, non-blocking for send.
     */
    if (groupGoalId) void maybeAutoNameGoal({ getLatest, set, goalId: groupGoalId, text: plan.body })
    // Backfill threadId when a top-level main post gets a comment first (it is still a top-level message, since threadRootId appears only in comments).
    if (plan.threadId && plan.threadRootId) patchGroupMessage(plan.threadRootId, { threadId: plan.threadId })

    if (!plan.needsTriage) {
      for (const target of plan.targets.map((id) => agents.find((a) => a.id === id)!)) {
        deliverGroupInbound(message, target, target.id === active?.id)
      }
      return true
    }

    /*
     * No @ and no explicit target: the message is already in the group; first silently ask the user
     * 'who to assign to'. If ignored (default 3 seconds), hand it to the background group-message
     * dispatch agent; no longer defaults to the assistant turtle.
     */
    if (!agents.length) return true
    askWhoToDispatch({ message, agents })
    return true
  }

  /** Attachment lands in the goal temp directory at send time: the message carries only the alias path + type/size metadata and the Agent reads it with tools. */
  const saveAttachments = async (
    pending: GroupSendAttachments,
  ): Promise<ChannelMessage['attachments'] | undefined> => {
    if (!groupId) return undefined
    const saved = await savePendingToTemp(groupGoalId ?? groupId, pending.images ?? [], pending.files ?? [])
    /**
     * Transfer failure must not silently degrade into 'an attachment-less message': the user clearly
     * picked an image, but the bubble and role envelope have nothing — it looks like nothing was
     * uploaded. Here the send rejects outright; the input area keeps the attachment and original
     * text, and GroupChatPanel shows the real reason.
     */
    if (saved.error) throw new Error(saved.error)
    const images = saved.images
    const files = saved.files
    if (!images.length && !files.length) return undefined
    return {
      ...(images.length ? { images } : {}),
      ...(files.length ? { files } : {}),
    }
  }

  const send = (
    text: string,
    targetIds: GroupChatAgent['id'][],
    threadId?: string,
    pending?: GroupSendAttachments,
  ): boolean | Promise<boolean> => {
    // `/test:donate`: show the sponsorship request immediately; never persist the command, never wake anyone.
    if (isTipRequestTestCommand(text)) {
      return groupId ? triggerTipRequestNow(groupId, Date.now(), groupGoalId ?? null) : false
    }
    const hasPending = Boolean(pending?.images?.length || pending?.files?.length)
    const plan = buildSendPlan(text, targetIds, threadId, hasPending)
    if (!plan) return false
    if (!hasPending || !pending) return commitSend(plan)
    return (async () => {
      const attachments = await saveAttachments(pending)
      return commitSend(plan, attachments)
    })()
  }

  const assignTriageFallback = (agentId: GroupChatAgent['id']): void => {
    const pending = currentFallback
    if (!pending) return
    const target = pending.agents.find((agent) => agent.id === agentId)
    if (!target) return
    deliverGroupInbound(pending.message, target, true)
    setTriageFallback(null)
  }

  const dismissTriageFallback = (): void => {
    setTriageFallback(null)
  }

  return {
    messages,
    groupName,
    groupRecord,
    send,
    triageFallback: currentFallback,
    assignTriageFallback,
    dismissTriageFallback,
    // Give the UI only the current group's ask: switching away and back does not pop the previous group's.
    dispatchAsk: dispatchAsk && (dispatchAsk.message.groupId ?? dispatchAsk.message.goalId) === groupId ? dispatchAsk : null,
    dispatchingIds,
    assignDispatch,
    letDispatchAuto,
  }
}
