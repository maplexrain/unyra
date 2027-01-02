/**
 * Group chat panel: conversation list only, no thought layer, no per-work process. An explicit @
 * in the body delivers to that role; without one the panel asks who to assign above the input and
 * after 3s hands the message to the background group-message scheduler.
 */
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react'
import { AtSign, Copy, MessageSquare, Paperclip, Send, Trash2 } from 'lucide-react'
import { useFocusMessageLocate } from './useFocusMessageLocate'
import type { ChannelMessage, PendingFile, PendingImage } from '../../../agent/types'
import type { AskAnswers } from '../../../agent/tools'
import { AGENT_ROLE_IDS, DEFAULT_AGENT_NAME, type AgentProfileId } from '../../../agent/agentProfile'
import { t } from '../../../i18n'
import { displayName } from '../../../user/profile'
import { activeUser } from '../../../user/store'
import type { AgentTeamMode } from '../../learn/agent-team/conversationList'
import { AGENT_ROSTER_META } from '../../learn/agent-team/agentRoster'
import { AgentAvatarGlyph } from '../../learn/agent-team/AgentAvatarGlyph'
import { groupThreadIdOf } from '../../../learn/groupChat'
import { currentRoleIdOf, peerNameOf } from './agentDisplayName'
import { useGroupChatQuickActions } from './useGroupChatQuickActions'
import { fadeMask, useScrollEdges } from '../../../lib/scrollFade'
import { requestOpenGroupSettings } from '../../../learn/groupSettingsAttention'
import { ChatSideToolbar } from './ChatSideToolbar'
import { MessageContextMenu, type MessageMenuItem } from './MessageContextMenu'
import { groupAgentMessages } from './messageStack'
import { MessageCardStack } from './MessageCardStack'
import { WorkDock, type WorkDockActions } from './WorkDock'
import type { WorkInlineSource } from '../../../lib/workInline'
import { GroupChatMessageRow } from './GroupChatMessageRow'
import { useMessageRowHandlers } from './rowHandlers'
import { PendingLightbox } from './Images'
import { GroupComposerAttachments } from './GroupComposerAttachments'
import { GroupComposerTools } from './GroupComposerTools'
import { useGroupAttachments } from './useGroupAttachments'
import { useRecentWindow } from './useRecentWindow'
import { useChatReadIndex } from './messageReadIndex'
import { useScrollFollow } from './useScrollFollow'
import { mentionedAgentsOf } from './groupMentions'
import { userMentionNames } from './mentionNames'
import { agentMatchesMentionQuery, isMentionAcceptKey } from './agentMentionMatch'
import { useGroupComposerPushToTalk, useGroupVoiceSink } from './useGroupComposerVoice'
import { GroupTriageFallbackDialog } from './GroupTriageFallbackDialog'
import { GroupDispatchTip } from './GroupDispatchTip'
import type { GroupChatInfo } from './GroupSettingsDrawer'
import { GroupChatHeader } from './GroupChatHeader'
import { GroupChatEmptyState } from './GroupChatEmptyState'
import { GroupDelegationNotice, GroupDispatchingNotice } from './GroupDelegationNotice'
import { useDispatchAutoOnNewDraft } from './useDispatchAutoOnNewDraft'
import { DeliveryPreviewScopeProvider } from './deliveryPreviewScope'
import { MentionPicker, MentionedAgentChips } from './GroupMentionMenu'

export interface GroupChatAgent {
  id: AgentProfileId
  name: string
  /** One-line responsibility shown to the group-message scheduling agent when it decides */
  duty?: string
  /** Default role name and other aliases: users can still @ a renamed agent by its default name */
  aliases?: string[]
  avatarId?: string
  running?: boolean
}

/**
 * Whether the caret is currently inside an @ segment that has **not ended yet**.
 *
 * Not "an @ appeared in the body" and not "text ends with @": the popup must not reopen after
 * deleting the @; a space typed after the name (name picked / abandoned) collapses it at once.
 */
export function mentionContextAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, Math.max(0, Math.min(caret, text.length)))
  const at = before.lastIndexOf('@')
  if (at < 0) return null
  const query = before.slice(at + 1)
  if (/\s/.test(query)) return null
  if (at > 0 && !/\s/.test(before[at - 1])) return null
  return { start: at, query }
}

function nameOfPeer(m: ChannelMessage, agents: GroupChatAgent[]): string {
  return peerNameOf(m.from, agents, t('User'), t('Group'))
}

/** Group chat has no message locator bar: useScrollFollow's highlight callback gets a stable empty implementation */
const noopSetRailActive = (_id: string | null): void => undefined

/** The message the context menu currently points to: whether it can be commented is settled when the menu opens */
interface MessageMenuState {
  x: number
  y: number
  message: ChannelMessage
  allowComment: boolean
}

export function GroupChatPanel({
  messages,
  agents,
  groupName,
  groupInfo,
  onRenameGroup,
  onDeleteMessage,
  disabledReason,
  onSend,
  resetKey = '',
  onAskSubmit,
  onAskCancel,
  onAskExpire,
  onAskHover,
  onOpenFile,
  onOpenWebPage,
  triageFallback,
  onAssignTriageFallback,
  onDismissTriageFallback,
  dispatchAsk, dispatchingIds,
  onAssignDispatch,
  onDispatchAuto,
  dispatchWaitMs = 3000,
  onToast,
  composerActive = true,
  focusMessageId,
  onFocusMessageHandled,
  workDockOf,
}: {
  messages: ChannelMessage[]
  agents: GroupChatAgent[]
  /** The current target's own group name; defaults to "group chat" */
  groupName?: string
  /** Group settings sidebar data: created date, bound goal title and member ids */
  groupInfo?: GroupChatInfo
  onRenameGroup?: (name: string) => void
  /** Right-click → Delete: remove historical message from the visible list only (never touches context) */
  onDeleteMessage?: (m: ChannelMessage) => void
  /** No target context / schedulable members: group chat cannot send; shown above the input area */
  disabledReason?: string
  /** Return false means send failed (input area keeps content); non-empty threadId sends to that comment thread; with attachments, transfers async then returns */
  onSend: (
    text: string,
    targetIds: AgentProfileId[],
    threadId?: string,
    attachments?: { images?: PendingImage[]; files?: PendingFile[] },
  ) => boolean | Promise<boolean>
  /** Reset the recent window when switching target / group chat */
  resetKey?: string
  onAskSubmit?: (askId: string, answers: AskAnswers) => void
  onAskCancel?: (askId: string) => void
  onAskExpire?: (askId: string) => void
  onAskHover?: (askId: string, hovering: boolean) => void
  /** Open a local file in the delivery component; when omitted, only node / workspace paths are handled */
  onOpenFile?: (pathOrRel: string, title?: string) => void
  onOpenWebPage?: (url: string, tabId?: string) => void
  /** Retry after the no-@ dispatch still fails: pop candidates so the user picks the receiver */
  triageFallback?: { message: ChannelMessage; agents: GroupChatAgent[] } | null
  onAssignTriageFallback?: (agentId: AgentProfileId) => void
  onDismissTriageFallback?: () => void
  /**
   * Silent ask for a no-@ message: this message has entered the group, waiting for the user to
   * name a receiver. If no pick, the host hands it to the scheduling agent after the countdown.
   */
  dispatchAsk?: { message: ChannelMessage; agents: GroupChatAgent[] } | null
  dispatchingIds?: string[]
  onAssignDispatch?: (agentId: AgentProfileId) => void
  onDispatchAuto?: () => void
  /** Silent-ask wait duration (ms), kept in sync with the host timer */
  dispatchWaitMs?: number
  /** Light hint (message copy, attachment failure, etc.) */
  onToast?: (message: string) => void
  /** Whether the current panel is visible: voice transcription only registers the visible panel's locator */
  composerActive?: boolean
  /** Message id pushed by the global @: open then scroll to it and flash it */
  focusMessageId?: string | null
  /** Locating-complete notice (host clears the pending-locate id from this, so reopening does not scroll again) */
  onFocusMessageHandled?: () => void
  /**
   * Each agent's work panel in the group chat: by role id, its work ledger and actions under
   * this target. Mounted only below "this agent's last message", not written into the body.
   */
  workDockOf?: (roleId: string) => { source: WorkInlineSource; actions?: WorkDockActions } | undefined
}) {
  const [text, setText] = useState('')
  const [caret, setCaret] = useState(0)
  const [forcePicker, setForcePicker] = useState(false)
  const [suppressPicker, setSuppressPicker] = useState(false)
  const [activePick, setActivePick] = useState(0)
  /** The keyboard-highlighted row on the silent-ask bar (independent of the @ selector) */
  const [dispatchPick, setDispatchPick] = useState(0)
  const [error, setError] = useState('')
  /** Bubble context menu: coordinates + that message (portal render, see MessageContextMenu) */
  const [menu, setMenu] = useState<MessageMenuState | null>(null)
  /** Sending in progress (attachments transfer before landing): block repeat clicks */
  const [sending, setSending] = useState(false)
  /** Open the pending-send image to see the large version */
  const [previewImage, setPreviewImage] = useState<PendingImage | null>(null)
  /** Flash the deep-linked bubble once */
  const [flashId, setFlashId] = useState<string | null>(null)
  const attach = useGroupAttachments({ onNotice: (msg) => onToast?.(msg) })
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  /** The composer box: the @ picker is portaled to body and hangs above it (see GroupMentionMenu) */
  const composerBoxRef = useRef<HTMLDivElement | null>(null)
  /** Voice text replacement range: replace a whole segment, not append character by character */
  const voiceSpanRef = useRef<{ start: number; end: number } | null>(null)
  const textRef = useRef('')
  const caretRef = useRef(0)
  const user = activeUser()
  const userName = user ? displayName(user.profile, t('Unnamed user')) : t('Unnamed user')
  const toolbarGoalId = groupInfo?.goalId
  const onToggleExplorer = toolbarGoalId && groupInfo?.onToggleExplorer ? () => groupInfo.onToggleExplorer?.(toolbarGoalId) : undefined
  const [threadRootId, setThreadRootId] = useState<string | null>(null)
  const workingAgents = useMemo(() => agents.filter((a) => a.running), [agents])
  /** First-level group chat: replies in a comment thread (with threadRootId) do not reappear in the main list */
  const topMessages = useMemo(() => messages.filter((m) => !m.threadRootId), [messages])
  const threadRoot = useMemo(
    () => (threadRootId ? messages.find((m) => m.id === threadRootId) ?? null : null),
    [messages, threadRootId],
  )
  /** Replies in the current comment thread; the root message renders alone, always at the main-thread position */
  const threadComments = useMemo(
    () => (threadRoot ? messages.filter((m) => m.threadRootId === threadRoot.id) : []),
    [messages, threadRoot],
  )
  const threadId = threadRoot?.goalId ? groupThreadIdOf(threadRoot.goalId, threadRoot.id) : null
  useEffect(() => {
    setThreadRootId(null)
    setMenu(null)
  }, [resetKey])

  // If the comment-thread root message is cut off by capacity, fall back to the first-level list, so the user does not stop on an empty shell page.
  useEffect(() => {
    if (threadRootId && !threadRoot) {
      setThreadRootId(null)
      setMenu(null)
    }
  }, [threadRoot, threadRootId])

  const listMessages = threadRoot ? threadComments : topMessages
  const viewKey = resetKey + (threadRootId ? '|' + threadRootId : '')
  const groupQuotedById = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages])
  const [quoteFocusId, setQuoteFocusId] = useState<string | null>(null)
  /** Position of the message to locate in the current list: negative = not on this level (may be in a comment thread, recounted after switching) */
  const focusIndex = useMemo(() => {
    const id = quoteFocusId ?? focusMessageId
    return id ? listMessages.findIndex((m) => m.id === id) : -1
  }, [focusMessageId, listMessages, quoteFocusId])
  const { start, hasOlder, sentinelRef } = useRecentWindow(listMessages.length, viewKey, focusIndex)
  const visible = listMessages.slice(start)
  /** In the thread view the root message always occupies the first entry alone; it does not count toward the comment window */
  const rendered = threadRoot ? [threadRoot, ...visible] : visible
  /**
   * Id of each agent's **last** message in the current list: the work panel mounts only below
   * that one; several consecutive messages from the same agent appear only once.
   */
  const lastMessageOfRole = new Map<string, string>()
  for (const m of rendered) {
    if (m.from.kind !== 'role') continue
    // Render-only messages (agent settings, an embedded page the agent opened) are not part of the
    // conversation: the work panel belongs to the last real reply, never to one of these.
    if (m.agentSettings || m.web || m.webTabs) continue
    const roleId = m.from.id
    if (roleId) lastMessageOfRole.set(roleId, m.id)
  }
  /** Whether this message is that role's last; if so, attach its work panel after it */
  const workDockAfter = (m: ChannelMessage) => {
    if (!workDockOf || m.from.kind !== 'role' || !m.from.id) return null
    if (m.agentSettings || m.web || m.webTabs) return null
    if (lastMessageOfRole.get(m.from.id) !== m.id) return null
    const dock = workDockOf(m.from.id)
    if (!dock) return null
    return <WorkDock source={dock.source} actions={dock.actions} />
  }
  const scrollRef = useRef<HTMLDivElement | null>(null)
  /** Content layer inside the scroll container: keep sticking to the bottom even when its own height grows (after Markdown / delivery blocks render) */
  const contentRef = useRef<HTMLDivElement | null>(null)
  const edges = useScrollEdges(scrollRef)
  /*
    The group chat has no anchor rail or Ctrl+wheel font scaling; it only borrows useScrollFollow's
    'stick to bottom / detach / return to bottom' criteria, with anchor and root refs left empty (their listeners never attach).
  */
  const scrollWheelScopeRef = useRef<HTMLDivElement | null>(null)
  const scrollMsgRefs = useRef(new Map<string, HTMLDivElement>())
  const scrollRailRef = useRef<{ id: string; top: number }[]>([])
  const { pinned, onWheel, onScroll, restoreFollow, detach, resetFollow, stickToBottom } = useScrollFollow(
    listMessages,
    {
      scrollRef,
      rootRef: scrollWheelScopeRef,
      msgRefs: scrollMsgRefs,
      railAnchorsRef: scrollRailRef,
      contentRef,
    },
    noopSetRailActive,
  )

  /** Read history is split per channel: the main group and each comment thread keep their own */
  const channelKey = `group:${resetKey}${threadRootId ? ':thread:' + threadRootId : ''}`
  const unread = useChatReadIndex(channelKey, listMessages, pinned, composerActive)

  // Switching target / entering a thread: drop straight to the bottom and restore follow (no smooth animation)
  const resetFollowRef = useRef(resetFollow)
  useLayoutEffect(() => {
    resetFollowRef.current = resetFollow
  })
  useLayoutEffect(() => {
    resetFollowRef.current()
  }, [viewKey])

  // New messages always jump back to the bottom — except while a locate request is pending: that
  // row may be an older message or a growing settings card, and dropping to the bottom would undo
  // the centering before it is even painted.
  const lastListCountRef = useRef(listMessages.length)
  useEffect(() => {
    const grew = listMessages.length > lastListCountRef.current
    lastListCountRef.current = listMessages.length
    if (grew && !(focusMessageId ?? quoteFocusId)) restoreFollow()
    else stickToBottom()
  }, [listMessages, focusMessageId, quoteFocusId, restoreFollow, stickToBottom])

  /**
   * Deep link from a global @: thread switch + one centered, flashed locate. Kept in a hook so
   * this panel stays under the file-size gate.
   */
  useFocusMessageLocate({
    focusMessageId,
    messages,
    threadRootId,
    setThreadRootId,
    scrollRef,
    msgRefs: scrollMsgRefs,
    listLength: listMessages.length,
    start,
    setFlashId,
    detachFollow: detach,
    ...(onFocusMessageHandled ? { onFocusMessageHandled } : {}),
  })

  /** Reference jump: first switch to the comment thread containing the target, scroll over and flash once; no notice to the host to clear the pending-locate id. */
  useEffect(() => {
    if (!quoteFocusId) return
    const target = messages.find((m) => m.id === quoteFocusId)
    if (!target) return
    if (target.threadRootId) {
      if (threadRootId !== target.threadRootId) setThreadRootId(target.threadRootId)
    } else if (threadRootId) {
      setThreadRootId(null)
    }
  }, [quoteFocusId, messages, threadRootId])

  const quoteFocusDoneRef = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!quoteFocusId) {
      quoteFocusDoneRef.current = null
      return
    }
    if (quoteFocusDoneRef.current === quoteFocusId) return
    const el = scrollMsgRefs.current.get(quoteFocusId)
    if (!el) return
    quoteFocusDoneRef.current = quoteFocusId
    const raf = requestAnimationFrame(() => {
      el.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
      setFlashId(quoteFocusId)
      window.setTimeout(() => setFlashId(null), 1400)
      setQuoteFocusId(null)
    })
    return () => cancelAnimationFrame(raf)
  }, [quoteFocusId, listMessages.length, start, threadRootId])

  const jumpToQuote = (id: string) => {
    if (!messages.some((m) => m.id === id)) return
    setQuoteFocusId(id)
  }

  const mentioned = useMemo(() => mentionedAgentsOf(text, agents), [text, agents])
  const mention = mentionContextAt(text, caret)
  const pickerOpen = (Boolean(mention) || forcePicker) && !suppressPicker
  /*
      The silent ask shows only when the input area is idle: once the user starts writing the
      next sentence, the pick is considered dropped and the previous message goes to the
      scheduling agent at once (otherwise the hint hangs there and the reply never goes out).
    */
  const dispatchOpen = Boolean(dispatchAsk?.agents.length) && !text.trim() && !attach.hasAttachments
  // New pending dispatch / close and reopen: highlight returns to the first position
  useEffect(() => {
    setDispatchPick(0)
  }, [dispatchAsk?.message.id])
  useDispatchAutoOnNewDraft(dispatchAsk?.message.id ?? null, text, onDispatchAuto)
  const mentionQuery = mention?.query.trim().toLowerCase() ?? ''
  const filteredAgents = useMemo(
    () => agents.filter((a) => agentMatchesMentionQuery(a, mentionQuery)),
    [agents, mentionQuery],
  )
  const pickIndex = Math.min(activePick, Math.max(0, filteredAgents.length - 1))
  const canSend = (Boolean(text.trim()) || attach.hasAttachments) && !disabledReason

  /**
   * Resolved @ roster in a bubble: members' real names + every role's default name, recognized
   * before and after renaming, plus the `@user` placeholder the prompts use for the person.
   */
  const mentionNames = useMemo(() => {
    const names = [
      ...userMentionNames(userName),
      ...agents.flatMap((a) => [a.name.trim(), ...(a.aliases ?? []).map((x) => x.trim())]),
    ]
    for (const id of AGENT_ROLE_IDS) names.push(t(DEFAULT_AGENT_NAME[id]), DEFAULT_AGENT_NAME[id])
    return [...new Set(names.filter(Boolean))]
  }, [agents, userName])

  const insertMention = (agent: GroupChatAgent): void => {
    const token = '@' + agent.name + ' '
    const m = mentionContextAt(text, caret)
    let next = ''
    let nextCaret = 0
    if (m) {
      let tokenEnd = caret
      while (tokenEnd < text.length && !/\s/.test(text[tokenEnd])) tokenEnd += 1
      const before = text.slice(0, m.start)
      const after = text.slice(tokenEnd)
      // The token itself already carries one separating space; do not add another at the tail; just strip the leading whitespace of after.
      next = before + token + after.replace(/^\s+/, '')
      nextCaret = before.length + token.length
    } else {
      const trimmedEnd = text.replace(/\s+$/, '')
      const before = trimmedEnd ? trimmedEnd + ' ' : ''
      next = before + token
      nextCaret = next.length
    }
    setText(next)
    setCaret(nextCaret)
    textRef.current = next
    caretRef.current = nextCaret
    voiceSpanRef.current = null
    setForcePicker(false)
    setSuppressPicker(false)
    setActivePick(0)
    setError('')
    requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(nextCaret, nextCaret)
    })
  }

  const submit = async (override?: { text: string; targets: AgentProfileId[] }): Promise<void> => {
    if (sending) return
    const sourceText = override?.text ?? text
    const trimmed = sourceText.trim()
    const hasAttachments = override ? false : attach.hasAttachments
    if ((!trimmed && !hasAttachments) || disabledReason) return
    // The @ syntax requires a space after the name; the trailing space must not be trimmed here, otherwise
    // `@导师龟 ` eats its own separator and becomes a failed @.
    const body = /[ \u3000]$/.test(sourceText) ? trimmed + ' ' : trimmed
    // With no @, no target is specified: hand to the background group-message scheduling agent to decide; same in comment threads.
    const targets: AgentProfileId[] = override?.targets ?? (mentioned.length ? mentioned.map((a) => a.id) : [])
    if (!targets.length && !agents.length) {
      setError(t('No agent is available to route this message in the current group'))
      return
    }
    if (!override && body.includes('@') && !mentioned.length) {
      setError(t('No member matched: write the full name and keep one space after `@name `'))
      return
    }
    setSending(true)
    try {
      // Without attachments keep the three-argument call; with attachments the bridge transfers first before landing.
      const ok = hasAttachments
        ? await onSend(body, targets, threadId ?? undefined, {
            ...(attach.images.length ? { images: attach.images } : {}),
            ...(attach.files.length ? { files: attach.files } : {}),
          })
        : await onSend(body, targets, threadId ?? undefined)
      if (!ok) {
        setError(t('Send failed; try again later'))
        return
      }
      setText('')
      setCaret(0)
      textRef.current = ''
      caretRef.current = 0
      voiceSpanRef.current = null
      setForcePicker(false)
      setSuppressPicker(false)
      setError('')
      if (!override) attach.clearAttachments()
      // A sent message always lands at the bottom: brings the user back to the latest while they scroll up, and restores auto-follow
      restoreFollow()
    } catch (err) {
      // When attachment transfer fails the bridge rejects with the real reason; do not paper over it with an information-free "try again later"
      setError(err instanceof Error && err.message ? err.message : t('Send failed; try again later'))
    } finally {
      setSending(false)
    }
  }

  const openMentionPicker = (): void => {
    if (disabledReason) return
    setSuppressPicker(false)
    if (mention) {
      setForcePicker(true)
    } else {
      const at = Math.max(0, Math.min(caret, text.length))
      const insertion = (at > 0 && !/\s/.test(text[at - 1]) ? ' ' : '') + '@'
      const next = text.slice(0, at) + insertion + text.slice(at)
      const nextCaret = at + insertion.length
      setText(next)
      setCaret(nextCaret)
      textRef.current = next
      caretRef.current = nextCaret
      voiceSpanRef.current = null
      setForcePicker(true)
      requestAnimationFrame(() => {
        const el = inputRef.current
        if (!el) return
        el.focus()
        el.setSelectionRange(nextCaret, nextCaret)
      })
    }
  }

  /** The group chat input box supports voice too: a segment replaces the previous same segment that landed in the input box wholesale */
  const makeVoiceSink = useGroupVoiceSink({ inputRef, textRef, caretRef, voiceSpanRef, setText, setCaret })
  const pushToTalk = useGroupComposerPushToTalk({ enabled: !disabledReason, inputRef, textRef, caretRef, voiceSpanRef, setText, setCaret, setActivePick, setForcePicker, setSuppressPicker, setError })

  const listMask = fadeMask(edges)
  const maskStyle = listMask
    ? ({ maskImage: listMask, WebkitMaskImage: listMask } as CSSProperties)
    : undefined

  /**
   * Whether this message can open a comment thread. An ask may inherit a task thread (threadId
   * points to another root): it stays first-level but does not open a new thread here; already in
   * a thread view, do not thread a comment either.
   */
  const canCommentOf = (m: ChannelMessage): boolean => {
    if (threadRoot || m.threadRootId) return false
    if (m.tipRequest) return false
    if (!m.goalId) return false
    const ownThreadId = groupThreadIdOf(m.goalId, m.id)
    return !m.threadId || m.threadId === ownThreadId
  }

  const openMessageMenu = (e: ReactMouseEvent<HTMLElement>, m: ChannelMessage): void => {
    e.preventDefault()
    e.stopPropagation()
    setMenu({ x: e.clientX, y: e.clientY, message: m, allowComment: canCommentOf(m) })
  }

  /** Copy the full body: include both sides of the divider, so pasting out is a complete message */
  const copyMessage = async (m: ChannelMessage): Promise<void> => {
    const body = m.text.trim()
    if (!body) return
    try {
      await navigator.clipboard.writeText(body)
      onToast?.(t('Message copied'))
    } catch {
      onToast?.(t('Copy failed; please select and copy manually'))
    }
  }

  const menuItems: MessageMenuItem[] = menu
    ? [
        {
          key: 'copy',
          label: t('Copy'),
          icon: <Copy size={13} />,
          onSelect: () => {
            void copyMessage(menu.message)
          },
        },
        ...(menu.allowComment
          ? [
              {
                key: 'comment',
                label: t('Comment'),
                icon: <MessageSquare size={13} />,
                onSelect: () => {
                  setThreadRootId(menu.message.id)
                  setError('')
                },
              },
            ]
          : []),
        {
          key: 'delete',
          label: t('Delete'),
          icon: <Trash2 size={13} />,
          danger: true,
          onSelect: () => {
            const victim = menu.message
            onDeleteMessage?.(victim)
            // Deleting the open thread's root closes the thread view (its comments went with it)
            if (threadRootId && (victim.id === threadRootId || victim.threadRootId === threadRootId)) {
              setThreadRootId(null)
            }
            setMenu(null)
          },
        },
      ]
    : []

  const { applyPromptTemplate, suggestToAgent } = useGroupChatQuickActions({
    inputRef,
    textRef,
    caretRef,
    voiceSpanRef,
    setText,
    setCaret,
    setForcePicker,
    setSuppressPicker,
    setActivePick,
    setError,
    submit,
    agents,
  })

  // Callback container for message rows: a stable identity lets row components memo (see rowHandlers)
  const rowHandlers = useMessageRowHandlers({
    onAskSubmit,
    onAskCancel,
    onAskExpire,
    onAskHover,
    onOpenFile,
    onOpenWebPage,
    // A browser takeover asked for mid-turn waits: any working agent keeps the request held.
    agentBusy: () => agents.some((a) => a.running),
    onContextMenu: openMessageMenu,
    onJumpQuote: jumpToQuote,
    onComment: (id) => {
      setThreadRootId(id)
      setError('')
    },
    onNodeRef: (id, el) => {
      if (el) scrollMsgRefs.current.set(id, el)
      else scrollMsgRefs.current.delete(id)
    },
    onSuggest: suggestToAgent,
  })

  const renderMessageRow = (m: ChannelMessage, stacked = false, footer?: ReactNode) => (
    <GroupChatMessageRow
      key={m.id}
      m={m}
      stacked={stacked}
      footer={footer}
      agents={agents}
      userName={userName}
      user={user}
      flashId={flashId}
      mentionNames={mentionNames}
      groupQuotedById={groupQuotedById}
      isThreadRoot={threadRoot?.id === m.id}
      commentCount={messages.filter((x) => x.threadRootId === m.id).length}
      canComment={canCommentOf(m)}
      handlers={rowHandlers}
    />
  )
  return (
    <DeliveryPreviewScopeProvider active={composerActive}>
    <div data-chat-panel className="relative flex h-full min-h-0 flex-col">
      <GroupChatHeader
        key={resetKey}
        threadRoot={threadRoot}
        threadId={threadId ?? undefined}
        rootName={threadRoot ? nameOfPeer(threadRoot, agents) : ''}
        commentCount={threadComments.length}
        workingAgents={workingAgents}
        agents={agents}
        groupName={groupName}
        onRenameGroup={onRenameGroup}
        groupInfo={groupInfo}
        onBack={() => {
          setThreadRootId(null)
          setError('')
        }}
      />

      <div className="relative min-h-0 flex-1">
        <div className="chat-list-mask h-full" style={maskStyle}>
        <div
          ref={scrollRef}
          data-message-scroll
          onWheel={onWheel}
          onScroll={onScroll}
          className="h-full overflow-y-auto"
        >
        <div ref={contentRef} className="moji-chat-column flex min-h-full flex-col py-4">
        {rendered.length ? (
          <div className="flex flex-col gap-3">
            {hasOlder ? (
              <div className="flex items-center justify-center py-1 text-[10.5px] text-ink-faint">
                {t('Scroll up to load earlier messages…')}
              </div>
            ) : null}
            <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />
            {groupAgentMessages(rendered).map((group) => {
              if (group.kind === 'single') {
                const m = group.message
                const row = renderMessageRow(m, false, workDockAfter(m))
                if (!m.delegation && !dispatchingIds?.includes(m.id)) return row
                return (
                  <Fragment key={m.id}>
                    {row}
                    {m.delegation ? <GroupDelegationNotice message={m} agents={agents} /> : <GroupDispatchingNotice messageId={m.id} />}
                  </Fragment>
                )
              }
              const first = group.messages[0]
              const roleId = first.from.kind === 'role' ? (currentRoleIdOf(first.from.id) as AgentProfileId) : undefined
              const meta = roleId ? AGENT_ROSTER_META[roleId as AgentTeamMode] : undefined
              const senderAgent = roleId ? agents.find((a) => a.id === roleId) : undefined
              const senderName = first.from.kind === 'user' ? userName : peerNameOf(first.from, agents)
              const firstTime = new Date(first.ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
              const lastTime = new Date(group.messages[group.messages.length - 1].ts).toLocaleTimeString('zh-CN', {
                hour: '2-digit',
                minute: '2-digit',
              })
              return (
                <Fragment key={group.key}>
                  <MessageCardStack
                    key={group.key}
                    focusId={quoteFocusId ?? focusMessageId}
                    onCardRef={(id, el) => {
                      if (el) scrollMsgRefs.current.set(id, el)
                      else scrollMsgRefs.current.delete(id)
                    }}
                    leading={
                      <span
                        className={
                          'mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border ' +
                          (meta?.avatarClass ?? 'border-line/70 bg-line/45 text-ink-soft')
                        }
                      >
                        <AgentAvatarGlyph
                          avatarId={senderAgent?.avatarId}
                          fallback={meta?.fallbackIcon ?? MessageSquare}
                          size={18}
                          imgSize={40}
                          imgClassName="h-10 w-10 rounded-full"
                        />
                      </span>
                    }
                    heading={
                      <div className="mb-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-1 text-[10.5px]">
                        <span className={'font-semibold ' + (meta?.nameClass ?? 'text-ink-strong')}>{senderName}</span>
                        {senderAgent ? (
                          <span
                            data-agent-status={senderAgent.running ? 'running' : 'idle'}
                            className={
                              'inline-flex items-center gap-1 ' + (senderAgent.running ? 'text-seal' : 'text-ink-faint')
                            }
                          >
                            <span
                              aria-hidden="true"
                              className={
                                'h-1.5 w-1.5 rounded-full ' +
                                (senderAgent.running ? 'animate-pulse bg-seal' : 'bg-ink-faint/45')
                              }
                            />
                            {senderAgent.running ? t('Working') : t('Idle')}
                          </span>
                        ) : null}
                        <span className="tabular-nums text-ink-faint">
                          {firstTime === lastTime ? firstTime : `${firstTime}–${lastTime}`}
                        </span>
                      </div>
                    }
                    items={group.messages.map((m) => ({
                      id: m.id,
                      title: m.title,
                      tags: m.tags,
                      timeLabel: new Date(m.ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
                      node: renderMessageRow(m, true),
                    }))}
                    footer={workDockAfter(group.messages[group.messages.length - 1])}
                  />
                </Fragment>
              )
            })}
          </div>
        ) : (
          <GroupChatEmptyState
            onPickPrompt={applyPromptTemplate}
            agents={agents}
            avatar={groupInfo?.avatar}
            memberIds={groupInfo?.memberIds}
          />
        )}
        </div>
        </div>
        </div>

        <ChatSideToolbar
          onToggleExplorer={onToggleExplorer}
          onOpenTopology={toolbarGoalId && groupInfo?.onOpenTopology ? () => groupInfo.onOpenTopology?.(toolbarGoalId) : undefined}
          onOpenQuestionBank={toolbarGoalId && groupInfo?.onOpenQuestionBank ? () => groupInfo.onOpenQuestionBank?.(toolbarGoalId) : undefined}
          onOpenGlossary={toolbarGoalId && groupInfo?.onOpenGlossary ? () => groupInfo.onOpenGlossary?.(toolbarGoalId) : undefined}
          onOpenGroupSettings={groupInfo?.groupId ? () => requestOpenGroupSettings(groupInfo.groupId!) : undefined}
          follow={{ onClick: restoreFollow, unread, disabled: pinned }}
        />
      </div>

      <div className="chat-composer-slot shrink-0" data-chat-composer-slot>
      <div className="chat-composer-clip">
      <div className="chat-composer-inner moji-chat-column pb-3">
        {disabledReason ? (
          <div className="mb-2 rounded-lg bg-line/25 px-2.5 py-1.5 text-[11px] text-ink-faint">{disabledReason}</div>
        ) : null}
        <div className="relative">
          {dispatchOpen && dispatchAsk ? (
            <GroupDispatchTip
              key={dispatchAsk.message.id}
              agents={dispatchAsk.agents}
              pickIndex={Math.min(dispatchPick, Math.max(0, dispatchAsk.agents.length - 1))}
              waitMs={dispatchWaitMs}
              onPick={(agent) => onAssignDispatch?.(agent.id)}
              onAuto={() => onDispatchAuto?.()}
            />
          ) : null}
          {pickerOpen ? (
            <MentionPicker
              agents={filteredAgents}
              mentionedIds={mentioned.map((a) => a.id)}
              pickIndex={pickIndex}
              onPick={insertMention}
              anchor={composerBoxRef}
            />
          ) : null}
          <div
            ref={composerBoxRef}
            data-group-composer
            className="rounded-2xl border border-line bg-transparent shadow-sm transition focus-within:border-seal/50 focus-within:ring-2 focus-within:ring-seal/10"
          >
            <GroupComposerAttachments
              images={attach.images}
              files={attach.files}
              onOpenImage={setPreviewImage}
              onRemoveImage={attach.removeImage}
              onRemoveFile={attach.removeFile}
            />
            <MentionedAgentChips agents={mentioned} />
            <textarea
              ref={inputRef}
              value={text}
              rows={2}
              onChange={(e) => {
                const next = e.target.value
                const at = e.target.selectionStart ?? next.length
                setText(next)
                setCaret(at)
                textRef.current = next
                caretRef.current = at
                voiceSpanRef.current = null
                setActivePick(0)
                setForcePicker(false)
                setSuppressPicker(false)
                setError('')
              }}
              onFocus={() => setSuppressPicker(false)}
              onPaste={attach.pasteImages}
              onBlur={() => { pushToTalk.onBlur(); setSuppressPicker(true) }}
              onClick={(e) => {
                setCaret(e.currentTarget.selectionStart ?? text.length)
                setSuppressPicker(false)
              }}
              onKeyDown={(e) => {
                if (pushToTalk.onKeyDown(e)) return
                if (pickerOpen && mention && filteredAgents.length) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    setActivePick((i) => Math.min(filteredAgents.length - 1, i + 1))
                    return
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault()
                    setActivePick((i) => Math.max(0, i - 1))
                    return
                  }
                  // Enter / Tab accept the current highlighted candidate; Shift+Tab is left for moving focus, not swallowed.
                  if (isMentionAcceptKey(e)) {
                    e.preventDefault()
                    insertMention(filteredAgents[pickIndex])
                    return
                  }
                }
                if (dispatchOpen && dispatchAsk?.agents.length) {
                  const list = dispatchAsk.agents
                  if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    setDispatchPick((i) => Math.min(list.length - 1, i + 1))
                    return
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault()
                    setDispatchPick((i) => Math.max(0, i - 1))
                    return
                  }
                  // The composer is empty right now: Enter means 'confirm the assignee', not sending a new message
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    const picked = list[Math.min(dispatchPick, list.length - 1)]
                    if (picked) onAssignDispatch?.(picked.id)
                    return
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    onDispatchAuto?.()
                    return
                  }
                }
                if (e.key === 'Escape') {
                  setForcePicker(false)
                  setSuppressPicker(true)
                  return
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void submit()
                }
              }}
              onKeyUp={pushToTalk.onKeyUp}
              onSelect={(e) => {
                const at = e.currentTarget.selectionStart ?? text.length
                setCaret(at)
                caretRef.current = at
                setForcePicker(false)
                setSuppressPicker(false)
              }}
              placeholder={
                disabledReason
                  ? t('Select a learning goal before group chat')
                  : threadRoot
                    ? t('Reply to this thread; send without @ if you like…')
                    : t('Type a message; send without @, or @ a specific member…')
              }
              disabled={Boolean(disabledReason)}
              className="max-h-[160px] min-h-[52px] w-full resize-none bg-transparent px-3.5 pb-1.5 pt-2 text-[13px] leading-relaxed text-ink outline-none placeholder:text-ink-faint/70 disabled:opacity-60"
            />
            <div className="flex items-center gap-1 px-2.5 pb-2">
              <button
                type="button"
                onClick={() => void attach.pickAttachment()}
                disabled={Boolean(disabledReason)}
                title={t('Add attachment')}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-faint transition hover:bg-line/25 hover:text-ink disabled:opacity-40"
              >
                <Paperclip size={15} />
              </button>
              <div className="ml-auto flex min-w-0 shrink items-center gap-1">
                <GroupComposerTools active={composerActive} makeSink={makeVoiceSink} />
                <button
                  type="button"
                  onClick={openMentionPicker}
                  disabled={Boolean(disabledReason)}
                  title={t('@ mention an agent')}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-faint transition hover:bg-line/25 hover:text-ink disabled:opacity-40"
                >
                  <AtSign size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => void submit()}
                  disabled={!canSend || sending}
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-seal text-white transition hover:bg-seal-deep disabled:bg-line disabled:text-ink-faint"
                  title={t('Send')}
                >
                  <Send size={15} />
                </button>
              </div>
            </div>
          </div>
        </div>
        {error ? <div className="mt-1.5 text-[11px] text-rose-600">{error}</div> : null}
      </div>
      </div>
      </div>
      {previewImage ? (
        <PendingLightbox image={previewImage} onClose={() => setPreviewImage(null)} />
      ) : null}
      {menu ? (
        <MessageContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />
      ) : null}
      {triageFallback && triageFallback.agents.length && onAssignTriageFallback ? (
        <GroupTriageFallbackDialog
          message={triageFallback.message.text}
          agents={triageFallback.agents}
          onPick={onAssignTriageFallback}
          onClose={onDismissTriageFallback ?? (() => undefined)}
        />
      ) : null}
    </div>
    </DeliveryPreviewScopeProvider>
  )
}
