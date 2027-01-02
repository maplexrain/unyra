import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowLeft, Bot, GraduationCap } from 'lucide-react'
import type { AgentTabRef } from '../../../learn/types'
import { newWebKey } from '../../../learn/tabs'
import {
  embeddedWebPagesSnapshot,
  subscribeEmbeddedWebPages,
} from '../../../learn/web/embeddedWebPages'
import { pinLiveWebPages } from '../../../learn/web/webPageMessages'
import { openWebPageInTab } from '../../../learn/web/openWebPageInTab'
import { releaseIntervention } from '../../../learn/web/browserControl'
import { agentTabKey } from '../../../learn/agentTabs'
import { queueOf } from '../../../learn/agentQueue'
import { conversationById, deleteMessage, nodeById, resolveDisplayedConversation, updateMessageText } from '../../../learn/v4/view'
import { getNodesByGoal } from '../../../learn/v4/selectors'
import { setAgentViewMode } from '../../agent/agentViewMode'
import { useOpenWorkMindTarget } from './useOpenWorkMind'
import { openGlobalAgentSettingsTab, openPromptFileTab } from './agentSlotTabs'
import {
  AgentSettingsCardProvider,
  AgentSettingsMessageCard,
  agentSettingsMessageId,
  buildAgentSettingsMessage,
} from '../../agent/panel/agentSettingsMessage'
import type { AgentPart, ChannelStamp, Conversation, PendingFile, PendingImage } from '../../../agent/types'
import type { AskAnswers } from '../../../agent/tools'
import { userAbsPath } from '../../../lib/storage'
import { focusAgentInput } from '../../../lib/agentFocus'
import { fileChipUserRel } from '../../../learn/chipRef'
import { AgentTabPane } from './AgentTabPane'
import { useGroupDefaultOpen } from './useGroupDefaultOpen'
import { useLocale } from '../../../i18n/useLocale'
import { useExternalAgentRoster } from './useExternalAgentRoster'
import { useAgentRosterDisplay } from './agentRosterDisplay'
import { goalConvByGoal, goalFocusByGoal } from './goalFocus'
import { AgentRosterSidebar } from '../agent-team/AgentRosterSidebar'
import {
  defaultAgentNameOf,
  type AgentVoice,
} from '../../../agent/agentProfile'
import { roleOfConversation } from '../../../learn/roleWork/roles'
import { inboundEnvelope, peerOf, userPeer } from '../../../learn/roleWork/channels'
import { linkInRolePanel, linkMatchesChannel } from '../../../learn/roleWork/binding'
import { GroupChatPanel } from '../../agent/panel/GroupChatPanel'
import { useChatReadRevision } from '../../agent/panel/messageReadIndex'
import { removeGroupMessage } from '../../../learn/groupChat'
import { useGroupAdminActions } from './useGroupAdminActions'
import { useAgentConversationActions } from './useAgentConversationActions'
import { buildAgentSessionMenu } from './agentSessionMenu'
import { useGroupChatSelection } from './useGroupChatSelection'
import { useRosterGroups } from './useRosterGroups'
import { useRosterVoiceStats } from './useRosterVoiceStats'
import { useRememberRecentGroup } from './useRememberRecentGroup'
import { requestOpenGroupSettings } from '../../../learn/groupSettingsAttention'
import { groupConversationsByScope } from './agentConversationBuckets'
import {
  getTipRequestMessages,
  maybeRequestTipRequest,
  removeTipRequestMessage,
  subscribeTipRequests,
} from '../../../learn/tipRequest'
import { GROUP_DISPATCH_ASK_MS, useGroupChatBridge } from './useGroupChatBridge'
import { groupAgentsOf } from './groupAgentRoster'
import { useGroupMentionOpen } from './useGroupMentionOpen'
import { useOpenAgentConversation } from './useOpenAgentConversation'
import type { WorkInlineSource } from '../../../lib/workInline'
import { AGENT_ROSTER_META } from '../agent-team/agentRoster'
import { buildAgentVoiceStats } from './agentVoiceStats'
import { AgentAvatarGlyph } from '../agent-team/AgentAvatarGlyph'
import type { AgentTeamMode } from '../agent-team/conversationList'
import type { AgentSlotDeps } from './agentSlotDeps'
import { t } from '../../../i18n'

export type { AgentSlotDeps } from './agentSlotDeps'

const EMPTY_CONVERSATIONS: Conversation[] = []
const EMPTY_WORK_RUNS: Array<{ conversationId: string; workId: string; runId: string; ts: number; parts: AgentPart[] }> = []

/**
 * Two-pane agent-team workspace:
 * the left pane splits vertically (height ratio 2:1) — upper block voice roster, lower block the
 * selected voice's chat history (with new / goal switch / settings gear) + center pane
 * (keepalive AgentPanel). There is no right pane anymore.
 */
export function AgentSlot({ deps }: { deps: AgentSlotDeps }) {
  const {
    store,
    getLatest,
    set,
    agent,
    onToast,
    openTab,
    hasKey,
    providerName,
    vision,
    agentSettings,
    setSettingsEpoch,
    agentPanes,
    activeAgentTab,
    activeAgentTabId,
    activateAgentTab,
    selectTutorGoal,
    selectConversationIn,
    pruneImagesOf,
    shouldWaitInLine,
    tabActive = true,
    tabGoalId,
    persistLayout = true,
  } = deps

  const containerRef = useRef<HTMLDivElement | null>(null)
  const [containerWidth, setContainerWidth] = useState<number | null>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const syncWidth = (w: number) => {
      if (Number.isFinite(w) && w > 0) {
        setContainerWidth((prev) => (prev === Math.round(w) ? prev : Math.round(w)))
      }
    }
    syncWidth(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width
      if (typeof w === 'number') syncWidth(w)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const hasMeasuredWidth = containerWidth !== null && containerWidth > 0
  // Width < 800: the left sidebar is no longer a "collapsed, disabled 48px rail", but a top bar above the chat area
  const rosterTopBar = hasMeasuredWidth && containerWidth < 800
  const workRunsAll = agent.workRunsAll ?? EMPTY_WORK_RUNS
  const externalAgents = useExternalAgentRoster()

  // When the workspace has no active goal yet, allow the user to stay on "tutor" and show the goal-picker empty state
  const [emptyTutorMode, setEmptyTutorMode] = useState(false)
  /**
   * A voice **with no conversation yet** is selected (non-chat voice: conversations are only
   * triggered by workflow and delegation): the center shows that voice's blank page instead of
   * the previous conversation. Derived during render, self-proving — once the voice has a
   * conversation (landed by workflow / delegation), the blank state yields to the normal
   * derivation automatically; no effect cleanup needed.
   */
  const [emptyVoiceMode, setEmptyVoiceMode] = useState<AgentTeamMode | null>(null)
  /**
   * Group chat page: a fixed extra card in the roster; it is not any role's conversation, only
   * reads the group channel stream. Group chat is selected by default (except when mounted
   * directly from a work tab); once the page opens, externally switching the active tab exits
   * automatically. See useGroupDefaultOpen for the exact rules.
   */
  const [groupOpen, setGroupOpen] = useGroupDefaultOpen(activeAgentTab, activeAgentTabId)
  /** Message id carried over from the global @ push: after the group page opens, scroll to this entry and flash it */
  const [groupFocusMessageId, setGroupFocusMessageId] = useState<string | null>(null)
  /** After tapping the work status block in a chat bubble: which conversation and which work to land on (used by the mind list) */
  const [mindFocus, setMindFocus] = useState<{ workId: string; conversationId: string } | null>(null)

  const tutorGoalId = useMemo(() => {
    if (tabGoalId) return tabGoalId
    if (activeAgentTab?.kind === 'goal') return activeAgentTab.goalId
    if (activeAgentTab?.kind === 'work') {
      return conversationById(store, activeAgentTab.conversationId)?.goalId ?? store.activeGoalId ?? null
    }
    return store.activeGoalId ?? null
  }, [tabGoalId, activeAgentTab, store])

  const goalTitleOf = (goalId: string): string => {
    const goal = store.goals.find((g) => g.id === goalId)
    if (!goal) return ''
    return goal.title || goal.question || nodeById(store, goal.rootNodeId)?.title || t('Untitled goal')
  }

  // One goal = one group chat; goal-bound groups switch the goal, independent groups open in place.
  const { activeGroupId, activeGroupGoalId, openGroupChat, clearIndependentGroup } = useGroupChatSelection({
    store, getLatest, tutorGoalId, setGroupOpen, setEmptyTutorMode, setEmptyVoiceMode, setGroupFocusMessageId,
  })
  const conversationActions = useAgentConversationActions({ getLatest, set })

  /**
   * Conversations are bucketed by goal × voice (agent team split: store.conversations holds both
   * tutor dialogues and the work conversations carried by voices — each voice's sublist, active
   * conversation, and stats use their own bucket; see voiceConvs).
   */
  const goalConversationsByGoal = useMemo(
    () => groupConversationsByScope(store.conversations),
    [store.conversations],
  )
  const voiceChatsOf = (voice: AgentTeamMode): Conversation[] =>
    tutorGoalId ? (goalConversationsByGoal.get(tutorGoalId)?.[voice] ?? EMPTY_CONVERSATIONS) : EMPTY_CONVERSATIONS
  const sortedGoalChats = useMemo(
    () => (tutorGoalId ? (goalConversationsByGoal.get(tutorGoalId)?.tutor ?? EMPTY_CONVERSATIONS) : EMPTY_CONVERSATIONS),
    [goalConversationsByGoal, tutorGoalId],
  )
  /** The left pane keeps only the roster and goal picker; the work context list has moved to the bottom of the corresponding agent's chat list. */
  const activeTutorConvId = useMemo(() => {
    if (!activeAgentTab) return null
    if (activeAgentTab.kind === 'conv') return activeAgentTab.conversationId
    if (activeAgentTab.kind === 'work') {
      const workConv = conversationById(store, activeAgentTab.conversationId)
      if (!tabGoalId || workConv?.goalId === tabGoalId) return activeAgentTab.conversationId
    }
    if (activeAgentTab.kind === 'goal' && (!tabGoalId || activeAgentTab.goalId === tabGoalId)) {
      if (
        activeAgentTab.conversationId &&
        conversationById(store, activeAgentTab.conversationId)?.goalId === activeAgentTab.goalId
      ) {
        return activeAgentTab.conversationId
      }
      return resolveDisplayedConversation(store, activeAgentTab.goalId) ?? sortedGoalChats[0]?.id ?? null
    }
    if (tabGoalId) {
      const remembered = goalConvByGoal.get(tabGoalId)
      if (remembered && conversationById(store, remembered)?.goalId === tabGoalId) {
        return remembered
      }
      return resolveDisplayedConversation(store, tabGoalId) ?? sortedGoalChats[0]?.id ?? null
    }
    return null
  }, [activeAgentTab, store, sortedGoalChats, tabGoalId])

  /** Which voice this current dialogue belongs to (the conversation the goal tab points at is itself the identity). */
  const activeVoice: AgentTeamMode = roleOfConversation(
    conversationById(store, activeTutorConvId ?? ''),
  ) as AgentTeamMode

  /** A voice with no conversation is selected (blank-page state): yields automatically once workflow / delegation lands the conversation. */
  const emptyVoiceActive: AgentTeamMode | null =
    emptyVoiceMode && tutorGoalId && voiceChatsOf(emptyVoiceMode).length === 0 ? emptyVoiceMode : null

  const mode: AgentTeamMode =
    emptyVoiceActive ??
    (activeAgentTab ? activeVoice : 'tutor')

  
  const workViewMeta = useMemo(() => {
    if (activeAgentTab?.kind !== 'work') return null
    const conv = conversationById(store, activeAgentTab.conversationId)
    if (!conv) return null
    if (tabGoalId && conv.goalId && conv.goalId !== tabGoalId) return null
    const work = conv.works?.sessions.find((w) => w.id === activeAgentTab.workId)
    if (!work) return null
    return {
      key: agentTabKey(activeAgentTab),
      goalId: conv.goalId,
      conversationId: conv.id,
      workId: work.id,
      name: work.name,
    }
  }, [activeAgentTab, store, tabGoalId])

  /** Recent stats per role: a fixed goal sees only that goal; global sees everything filtered by role. */
  const readRevision = useChatReadRevision()
  const voiceStats = useMemo(
    () => buildAgentVoiceStats({ store, tabGoalId, goalConversationsByGoal, externalAgents, workRunsAll, agent, readRevision }),
    // agent.* tables are state slots; listed together so stats refresh as runs change
    [tabGoalId, store, agent, workRunsAll, goalConversationsByGoal, readRevision, externalAgents],
  )
  const rosterVoiceStats = useRosterVoiceStats({ store, goalConversationsByGoal, externalAgents, workRunsAll, agent, readRevision })

  const scheduleFocus = () => {
    window.setTimeout(() => focusAgentInput(), 30)
  }

  /**
   * Open group chat: group chat is a fixed roster entry, not part of any goal/role conversation.
   * On open, clear settings state and empty state, swap the center for the group panel; without a
   * goal the panel stays, input disabled.
   */
  const handleOpenGroup = (messageId?: string) => {
    setEmptyTutorMode(false)
    setEmptyVoiceMode(null)
    clearIndependentGroup()
    // The roster button's onClick passes the event as its first argument; only a string means "locate a message"
    setGroupFocusMessageId(typeof messageId === 'string' ? messageId : null)
    setGroupOpen(true)
  }
  // Global group message push: only the "current goal" AgentSlot catches it; after consuming pending, switch to group chat and locate that message.
  useGroupMentionOpen(tutorGoalId, handleOpenGroup)

  // Top-bar unread entry tapped on an agent: close group chat / other views, land on its direct chat.
  useOpenAgentConversation(tutorGoalId, (conversationId) => {
    const conv = conversationById(getLatest(), conversationId)
    if (!conv) return
    if (tabGoalId && conv.goalId && conv.goalId !== tabGoalId) return
    setEmptyTutorMode(false)
    setEmptyVoiceMode(null)
    setGroupOpen(false)
    clearIndependentGroup()
    setMindFocus(null)
    setAgentViewMode('chat')
    conversationActions.openConversation(conv.id)
    scheduleFocus()
  })

  const handleSelectMode = (next: AgentTeamMode) => {
    setGroupOpen(false)
    clearIndependentGroup()
    setEmptyVoiceMode(null)
    if (workViewMeta) {
      /*
       * Tapping "the same role" in the work view = return to its role dialogue;
       * tapping another one (including external agents) must switch over as usual, not be swallowed by the work view.
       */
      const workRole = roleOfConversation(conversationById(store, workViewMeta.conversationId))
      if (next !== workRole) {
        // Continue into the role-selection logic below
      } else {
        activateAgentTab('ga:' + workViewMeta.goalId + ':' + workViewMeta.conversationId)
        scheduleFocus()
        return
      }
    }
    setEmptyTutorMode(false)
    // Direct chat entry: legacy goal role chat (if any) opens in place; otherwise latest
    // unassociated direct conversation, or a fresh one. Group conversations are never auto-picked.
    conversationActions.selectAgent(next, tabGoalId, selectConversationIn)
    scheduleFocus()
  }

  /**
   * In-memory settings message: whose settings, and **which channel it was opened from** (the
   * group chat puts it in the group list, a direct chat in that agent's list). React state only —
   * it never enters the learn store, the tabs, or localStorage, and never reaches the model, so a
   * refresh drops it. Closing removes it from the list entirely (conditional render, not CSS).
   */
  const [settingsBubble, setSettingsBubble] = useState<{ agentId: AgentTeamMode; channel: 'user' | 'group' } | null>(
    null,
  )
  const settingsBubbleAgentId = settingsBubble?.agentId ?? null
  const settingsBubbleChannel = settingsBubble?.channel ?? 'user'
  const closeSettingsBubble = () => setSettingsBubble(null)

  /**
   * The settings entry on the roster avatar / strategy picker: posts **this agent's own** settings
   * as one message into the channel the reader is looking at (separate data from the "global
   * agents" section in the settings page). A second tap on the same agent closes it.
   */
  const openAgentSettingsFor = (agentId: AgentTeamMode) => {
    setSettingsBubble((prev) => (prev?.agentId === agentId ? null : { agentId, channel: groupOpen ? 'group' : 'user' }))
  }

  /** Work status block in a chat bubble → the corresponding role's mind list (caught only by the active AgentSlot). */
  useOpenWorkMindTarget(tabActive, (target) => {
    const conv = conversationById(store, target.conversationId)
    if (!conv?.goalId) return
    if (tabGoalId && conv.goalId !== tabGoalId) return
    setGroupOpen(false)
    clearIndependentGroup()
    setEmptyVoiceMode(null)
    setEmptyTutorMode(false)
    if (tutorGoalId !== conv.goalId) selectTutorGoal(conv.goalId)
    selectConversationIn({ kind: 'goal', goalId: conv.goalId, conversationId: conv.id }, conv.id)
    setMindFocus({ workId: target.workId, conversationId: conv.id })
    setAgentViewMode('mind')
    scheduleFocus()
  })

  const { agentNames, agentAvatarIds, agentBios } = useAgentRosterDisplay(agentSettings, externalAgents)
  /** Group chat members: all registered built-in roles + external agents, synced automatically with the agent directory */
  const locale = useLocale()
  const groupAgents = useMemo(
    () => groupAgentsOf({ agentNames, agentAvatarIds, agentBios, externalAgents, voiceStats }),
    [agentAvatarIds, agentBios, agentNames, externalAgents, voiceStats, locale],
  )

  /**
   * Work panel data per agent in group chat: that role's work ledger and live runs under the
   * current goal. A role has only one conversation under a goal; take whichever one has work.
   */
  const groupWorkDocks = useMemo(() => {
    const out = new Map<string, { source: WorkInlineSource; convId: string }>()
    if (!activeGroupGoalId) return out
    const bucket = goalConversationsByGoal.get(activeGroupGoalId)
    if (!bucket) return out
    for (const [voice, list] of Object.entries(bucket)) {
      const conv = (list ?? []).find((c) => (c.works?.sessions?.length ?? 0) > 0)
      if (!conv) continue
      // The group panel shows only work started from **this group** (tasks started from direct chat or another group do not appear here)
      const sessions = (conv.works?.sessions ?? []).filter((w) =>
        linkMatchesChannel(w.link, { channel: 'group', goalId: activeGroupGoalId ?? undefined, groupId: activeGroupId ?? undefined }) ||
        (activeGroupId ? conv.groupId === activeGroupId && (!w.link || w.link.channel === 'group') : false),
      )
      if (!sessions.length) continue
      out.set(voice, {
        source: {
          sessions,
          live: workRunsAll
            .filter((r) => r.conversationId === conv.id)
            .map(({ workId, runId, ts, parts }) => ({ workId, runId, ts, parts })),
        },
        convId: conv.id,
      })
    }
    return out
  }, [goalConversationsByGoal, activeGroupGoalId, activeGroupId, workRunsAll])

  // Remember the most recently opened group chat; topology bootstraps from its bound goal.
  useRememberRecentGroup(activeGroupId, groupOpen, getLatest, set)

  const groupBridge = useGroupChatBridge({
    goalId: activeGroupGoalId,
    groupId: activeGroupId,
    agents: groupAgents,
    getLatest,
    set,
  })
  const groupMessagesForGoal = groupBridge.messages
  /**
   * Ephemeral sponsorship request (learn/tipRequest): render-only, lives five minutes, never
   * persisted and never enters any context. Appended after the goal's own messages.
   */
  const tipMessages = useSyncExternalStore(subscribeTipRequests, getTipRequestMessages, getTipRequestMessages)
  const tipMessagesForGoal = useMemo(
    () => (activeGroupId ? tipMessages.filter((m) => (m.groupId ?? m.goalId) === activeGroupId) : []),
    [tipMessages, activeGroupId],
  )
  /**
   * Agent settings opened from the group chat: append the render-only message to the group list so
   * it draws there (avatar + name + bubble), exactly like the direct-chat case. Never stored.
   */
  const groupMessagesWithSettings = useMemo(() => {
    if (!settingsBubble || settingsBubble.channel !== 'group') return groupMessagesForGoal
    return [
      ...groupMessagesForGoal,
      buildAgentSettingsMessage({
        agentId: settingsBubble.agentId,
        channel: 'group',
        name: agentNames?.[settingsBubble.agentId]?.trim() || settingsBubble.agentId,
        ...(activeGroupGoalId ? { goalId: activeGroupGoalId } : {}),
      }),
    ]
  }, [groupMessagesForGoal, settingsBubble, agentNames, activeGroupGoalId])

  /*
   * Pages agents opened with api.browser.open while the group runtime was the one running: they are
   * **persisted** into the group channel (the channel the work happened in), and a still-live one is
   * pinned to the bottom of that list.
   */
  const groupPageStore = useSyncExternalStore(subscribeEmbeddedWebPages, embeddedWebPagesSnapshot)
  const groupMessagesWithPages = useMemo(() => {
    if (!activeGroupId) return groupMessagesWithSettings
    void groupPageStore
    return pinLiveWebPages([...groupMessagesWithSettings, ...tipMessagesForGoal])
  }, [groupMessagesWithSettings, activeGroupId, groupPageStore, tipMessagesForGoal])

  // Daily sponsorship request: fires when the learner opens the group chat (rules live in learn/tipRequest)
  useEffect(() => {
    if (!activeGroupId || !groupOpen || !tabActive) return
    maybeRequestTipRequest(activeGroupId, groupMessagesForGoal, Date.now(), activeGroupGoalId)
  }, [activeGroupId, activeGroupGoalId, groupOpen, tabActive, groupMessagesForGoal])

  /*
   * Open in the group channel scrolls the group list to the settings row (the host's "locate one
   * message" path: it detaches follow, aligns the row's top edge, then clears the pending id so
   * reopening does not yank the list again).
   */
  const groupSettingsFocusId =
    settingsBubble && settingsBubble.channel === 'group' ? agentSettingsMessageId(settingsBubble.agentId) : null
  const rosterGroups = useRosterGroups({ store, agents: groupAgents, activeGroupId, groupActive: groupOpen })
  const groupAdmin = useGroupAdminActions({
    getLatest, set, onToast,
    onGroupDeleted: (groupId) => {
      // Deleting another group from the roster menu must not close the group chat currently open.
      if (groupId !== activeGroupId) return
      clearIndependentGroup()
      setGroupOpen(false)
    },
  })

  /** The full AgentPanel props for one agent runtime entry. */
  const agentTabProps = (tab: AgentTabRef) => {
    const isWork = tab.kind === 'work'
    const isConv = tab.kind === 'conv'
    // The work tab's conversationId is the role conversation it belongs to
    const workConv = isWork ? (conversationById(store, tab.conversationId) ?? null) : null
    const directConv = isConv ? (conversationById(store, tab.conversationId) ?? null) : null
    const goalId = isConv ? (directConv?.goalId ?? null) : isWork ? (workConv?.goalId ?? null) : tab.goalId
    const convId = isConv
      ? (directConv?.id ?? null)
      : isWork
        ? (workConv?.id ?? tab.conversationId)
        : tab.conversationId && conversationById(store, tab.conversationId)?.goalId === tab.goalId
          ? tab.conversationId
          : (resolveDisplayedConversation(store, tab.goalId) ?? null)
    const nodeId = goalId
      ? (goalFocusByGoal.get(goalId) ??
          (store.goals.find((g) => g.id === goalId)?.rootNodeId ||
            getNodesByGoal(store, goalId)[0]?.id ||
            null))
      : null
    const conv = isWork ? workConv : convId ? (conversationById(store, convId) ?? null) : null
    const target = convId
      ? {
          goalId: goalId ?? '',
          nodeId: nodeId || null,
          conversationId: convId,
          groupId: conv?.groupId ?? null,
          voice: roleOfConversation(conv) as AgentVoice,
          ...(conv?.agentId ? { agentId: conv.agentId } : {}),
        }
      : null
    const works = conv?.works?.sessions ?? []
    /**
     * Work in the message list and the right status panel matches by **goal ownership** only:
     * all this goal's work is on this page.
     *
     * Must not match by channel kind: a work's link is the inbound snapshot of the round that
     * created it, while the role's same conversation gets woken in turn by direct input / group
     * @ / work reply; most delegation happens in the group round, so the snapshot lands as
     * `channel: 'group'`. Matching by "direct chat only recognizes user" would make this group's
     * work disappear wholesale from the role page (no work row in the thinking timeline, empty
     * status panel; neither place can open or stop it). See roleWork/binding. Old data without a
     * link still matches as "show anywhere".
     */
    const dockWorks = works.filter((w) => linkInRolePanel(w.link, goalId))
    const work = isWork ? (works.find((x) => x.id === tab.workId) ?? null) : null
    const stream = convId ? agent.streams[convId] : undefined
    // The panel's conversation list shows only this role's (tutor dialogue and specialists' work conversations never cross)
    const convVoice = roleOfConversation(conv) as AgentTeamMode
    // Under keepalive multiple role tabs are mounted at once: each panel's header / fallback avatar must follow its own conversation's role,
    // not the global mode (otherwise "avatar rendering mismatched" appears)
    const panelVoice = (conv ? convVoice : mode) as AgentTeamMode
    const goalConversations = goalId
      ? (goalConversationsByGoal.get(goalId)?.[convVoice] ?? EMPTY_CONVERSATIONS)
      : EMPTY_CONVERSATIONS
    return {
      goalId,
      emptyVoice: panelVoice,
      emptyName: agentNames?.[panelVoice]?.trim() || defaultAgentNameOf(panelVoice),
      agentAvatarId: agentAvatarIds[panelVoice],
      agentNames,
      agentAvatars: agentAvatarIds,
      conversation: conv,
      conversations: goalConversations,
      sessionMenu: buildAgentSessionMenu(store, panelVoice, convId, {
        ...conversationActions,
        deleteConversation: conversationActions.deleteDirectConversation,
        groups: rosterGroups,
        openGroup: (groupId) => {
          const group = rosterGroups.find((item) => item.id === groupId)
          if (!group) return
          // Open the group context inside this direct chat; the composer still sends via user channel.
          setGroupOpen(false)
          clearIndependentGroup()
          setEmptyTutorMode(false)
          setEmptyVoiceMode(null)
          conversationActions.openGroupConversation(panelVoice, group.id, group.goalId)
          scheduleFocus()
        },
        activeGroupId: groupOpen ? activeGroupId : null,
      }),
      streaming: stream?.parts ?? null,
      streamingMessageId: stream?.messageId ?? null,
      running: !!(convId && agent.runningByConversation[convId]),
      onSend: (text: string, images: PendingImage[], files: PendingFile[]) => {
        if (!target) return 'sent' as const
        // user channel inbound: the dialogue layer only reads channels; the user's own words also need a source and timestamp.
        // A pure-attachment message still needs an envelope (attachment references are backfilled by runTurn after transfer), otherwise the whole entry is invisible on the direct page.
        const stored = conversationById(getLatest(), target.conversationId)
        let channel: ChannelStamp | undefined
        if (stored && (text.trim() || images.length || files.length)) {
          const envelope = inboundEnvelope({
            channel: 'user',
            from: userPeer(),
            to: peerOf('agent', target.voice, agentNames?.[target.voice]?.trim() || defaultAgentNameOf(target.voice)),
            text,
          })
          channel = { channel: 'user', from: envelope.from, to: envelope.to, ts: envelope.ts, envelopeId: envelope.id }
          set({
            ...getLatest(),
            conversations: getLatest().conversations.map((c) =>
              c.id === stored.id
                ? { ...c, channels: [...(c.channels ?? []), envelope].slice(-200), updatedAt: Date.now() }
                : c,
            ),
          })
        }
        if (shouldWaitInLine(target.conversationId)) {
          // A message typed while the agent runs still ends any browser intervention it is holding.
          releaseIntervention(target.conversationId)
          agent.enqueueMessage({
            conversationId: target.conversationId,
            target,
            text,
            images,
            files,
            ...(channel ? { channel } : {}),
          })
          return 'queued' as const
        }
        agent.send(text, {
          target,
          ...(images.length || files.length
            ? { images: images.length ? images : undefined, files: files.length ? files : undefined }
            : {}),
          ...(channel ? { channel } : {}),
        })
        return 'sent' as const
      },
      queue: queueOf(agent.queues, convId),
      onQueueDrop: (id: string) => {
        if (convId) agent.dropQueuedMessage(convId, id)
      },
      onQueueSendNow: (id: string) => {
        if (convId) agent.sendQueuedNow(convId, id)
      },
      onStop: () => agent.stop(convId ?? undefined),
      onCompact: () => {
        if (convId) void agent.compactNow(convId)
      },
      compacting: !!(convId && agent.compactingConvId === convId),
      onEditMessage: (messageId: string, text: string) => {
        set(updateMessageText(getLatest(), convId ?? '', messageId, text))
      },
      onDeleteMessage: (messageId: string) => {
        const next = deleteMessage(getLatest(), convId ?? '', messageId)
        set(next)
        pruneImagesOf(next)
      },
      onResumeInterrupted: () => {
        if (target) agent.resumeInterrupted(target)
      },
      ask: (convId ? agent.pendingAskByConv[convId] : null) ?? null,
      onAskSubmit: (answers: AskAnswers) => {
        if (convId) agent.submitAsk(answers, convId)
      },
      onAskCancel: () => {
        if (convId) agent.cancelAsk(convId)
      },
      onAskSubmitById: agent.submitAskById,
      onAskCancelById: agent.cancelAskById,
      onAskExpireById: agent.expireAskById,
      onAskHoverById: agent.setAskHover,
      tps: (convId ? agent.tpsByConv[convId] : null) ?? null,
      liveUsage: (convId ? agent.liveUsageByConv[convId] : null) ?? null,
      work: {
        sessions: dockWorks,
        running: workRunsAll.some((r) => r.conversationId === convId),
        live: workRunsAll
          .filter((r) => r.conversationId === convId)
          .map(({ workId, runId, ts, parts }) => ({ workId, runId, ts, parts })),
      },
      viewWorkId: work?.id ?? (mindFocus && mindFocus.conversationId === conv?.id ? mindFocus.workId : null),
      onStopWork: (wid: string) => {
        if (convId) agent.stopWork(wid, convId)
      },
      onPauseWork: (wid: string) => {
        if (convId) agent.pauseWork(wid, convId)
      },
      onStartWork: (wid: string) => {
        if (convId) agent.startWork(wid, convId)
      },
      onStopWorkWithStatement: (wid: string, statement: string) => {
        if (convId) agent.stopWorkWithStatement(wid, statement, convId)
      },
      onDeleteWork: (wid: string) => {
        if (convId) agent.deleteWork(wid, convId)
      },
    }
  }

  const showCenterPane = groupOpen || emptyTutorMode || Boolean(tutorGoalId) || agentPanes.length > 0

  const scopedPanes = useMemo(() => {
    if (!tabGoalId) return agentPanes
    const out = agentPanes.filter((tab) => {
      if (tab.kind === 'conv') return Boolean(conversationById(store, tab.conversationId))
      if (tab.kind === 'goal') return tab.goalId === tabGoalId
      if (!tab.conversationId) return false
      return conversationById(store, tab.conversationId)?.goalId === tabGoalId
    })
    const hasActiveGoalPane = activeTutorConvId
      ? out.some(
          (tab) => tab.kind === 'goal' && tab.goalId === tabGoalId && tab.conversationId === activeTutorConvId,
        )
      : out.some((tab) => tab.kind === 'goal' && tab.goalId === tabGoalId)
    if (!hasActiveGoalPane) {
      out.push({ kind: 'goal', goalId: tabGoalId, conversationId: activeTutorConvId })
    }
    return out
  }, [agentPanes, tabGoalId, store, activeTutorConvId])

  const renderedActivePaneId = useMemo(() => {
    if (groupOpen) return null
    if (workViewMeta) return workViewMeta.key
    if (activeAgentTab?.kind === 'conv' && activeAgentTabId) return activeAgentTabId
    if (tabGoalId) {
      // A learning goal may have multiple conversation tabs side by side in agentTabs (ga:<goalId>:<convId>);
      // must match the active conversation precisely by activeTutorConvId, otherwise it always hits only the first one.
      const matched =
        (activeTutorConvId
          ? scopedPanes.find(
              (t) =>
                t.kind === 'goal' &&
                t.goalId === tabGoalId &&
                t.conversationId === activeTutorConvId,
            )
          : undefined) ?? scopedPanes.find((t) => t.kind === 'goal' && t.goalId === tabGoalId)
      return matched ? agentTabKey(matched) : activeAgentTabId
    }
    return activeAgentTabId
  }, [groupOpen, mode, workViewMeta, tabGoalId, activeTutorConvId, scopedPanes, activeAgentTabId])

  return (
    <AgentSettingsCardProvider
      render={(agentId) => (
        <AgentSettingsMessageCard
          agentId={agentId}
          onClose={closeSettingsBubble}
          onToast={onToast}
          onOpenPromptFile={(file) => openPromptFileTab(openTab, onToast, agentId as AgentTeamMode, file)}
        />
      )}
    >
    <div
      ref={containerRef} data-agent-slot
      data-agent-roster-top={rosterTopBar ? 'true' : undefined}
      className={
        'flex h-full min-h-0 w-full overflow-hidden ' + (rosterTopBar ? 'flex-col' : 'flex-row')
      }
    >
      {/* Agent list (chat / tutor only): normally the left sidebar; below width < 800 it switches to top-bar shape */}
      <AgentRosterSidebar
        mode={mode}
        onSelectMode={handleSelectMode}
        activeGoalTitle={null}
        voiceStats={rosterVoiceStats}
        variant={rosterTopBar ? 'top' : 'side'}
        persistCollapsed={persistLayout}
        activeGoalId={tutorGoalId}
        goalLocked={Boolean(tabGoalId)}
        goals={store.goals}
        goalTitleOf={goalTitleOf}
        onSelectGoal={(goalId) => {
          setEmptyTutorMode(false)
          setEmptyVoiceMode(null)
          clearIndependentGroup()
          selectTutorGoal(goalId)
          scheduleFocus()
        }}
        onOpenSettings={openAgentSettingsFor}
        onDeletedAgent={(id) => {
          if (mode === id) handleSelectMode('tutor')
        }}
        onOpenGlobalSettings={() => openGlobalAgentSettingsTab(openTab)}
        onToast={onToast}
        agentNames={agentNames}
        agentAvatars={agentAvatarIds}
        agentBios={agentBios}
        groups={rosterGroups}
        groupAgents={groupAgents}
        onOpenGroupChat={openGroupChat}
        onOpenGroupSettings={(groupId) => {
          openGroupChat(groupId)
          requestOpenGroupSettings(groupId)
        }}
        onDeleteGroupChat={(groupId) => groupAdmin.deleteGroup(groupId)}
        onCreateGoal={deps.onCreateGoal}
        onCreateGroupChat={() => openGroupChat(groupAdmin.createGroupChat())}
      />

      {/*
        Center chat main workspace: **the side pane is not here**.
        The side pane is the document area's second layout (left column chat, right column stacked
        tabs + body), split into two columns by that document-area layer itself (see
        workspace/agentPane and GroupBody's data-doc-split) — chat is the left column itself, so
        this segment no longer needs an aside or draggable divider. Delivery items preview in their
        message bubble; "open in tab" goes through the regular top-bar content-browser opener.
      */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-paper-deep/40">
        {workViewMeta && mode === 'tutor' && !groupOpen && (
          <div className="flex shrink-0 items-center gap-2 border-b border-line/70 bg-card/70 px-3.5 py-1.5 text-[12px]">
            <button
              type="button"
              onClick={() => activateAgentTab('ga:' + workViewMeta.goalId + ':' + workViewMeta.conversationId)}
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-ink-soft transition hover:bg-line/50 hover:text-ink-strong"
            >
              <ArrowLeft size={13} />
              <span>{t('Back to role chat')}</span>
            </button>
            <span aria-hidden="true" className="h-3.5 w-px bg-line" />
            <Bot size={13} className="shrink-0 text-seal" />
            <span className="truncate font-medium text-ink-strong">{workViewMeta.name}</span>
            <span className="truncate text-[11px] text-ink-faint">{t('Work layer · separate context')}</span>
          </div>
        )}

        {!showCenterPane && !emptyVoiceActive ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-sky-500/12 text-sky-600 dark:text-sky-300">
              <GraduationCap size={22} />
            </div>
            <div className="space-y-1">
              <div className="text-[14px] font-medium text-ink-strong">{t('Super Tutor')}</div>
              <p className="max-w-[280px] text-[12px] leading-relaxed text-ink-faint">
                {store.goals.length > 0
                  ? t('No learning goal is currently selected. Pick a goal below to start talking with the tutor:')
                  : t('Open or create a learning goal and its tutor will appear here.')}
              </p>
            </div>
            {store.goals.length > 0 && (
              <div className="mt-1 flex max-w-[420px] flex-wrap items-center justify-center gap-2">
                {store.goals.map((g) => {
                  const title = goalTitleOf(g.id)
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        setEmptyTutorMode(false)
                        setEmptyVoiceMode(null)
                        selectTutorGoal(g.id)
                        scheduleFocus()
                      }}
                      className="rounded-xl border border-line/80 bg-card/80 px-3 py-1.5 text-[12px] font-medium text-ink-strong transition hover:border-line-strong hover:bg-card"
                    >
                      {title}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        ) : null}

        {/* A voice with no conversation is selected: this voice's blank page (the conversation appears only after workflow / delegation triggers it) */}
        {emptyVoiceActive ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
            <span
              className={
                'flex h-11 w-11 items-center justify-center overflow-hidden rounded-full border ' +
                AGENT_ROSTER_META[emptyVoiceActive].avatarClass
              }
            >
              <AgentAvatarGlyph
                avatarId={agentAvatarIds[emptyVoiceActive]}
                fallback={AGENT_ROSTER_META[emptyVoiceActive].fallbackIcon}
                size={24}
                imgSize={44}
                imgClassName="h-11 w-11 rounded-full"
              />
            </span>
            <div className="space-y-1">
              <div className="text-[14px] font-medium text-ink-strong">
                {agentNames?.[emptyVoiceActive]?.trim() || defaultAgentNameOf(emptyVoiceActive)}
              </div>
              <p className="max-w-[280px] text-[12px] leading-relaxed text-ink-faint">
                {t(AGENT_ROSTER_META[emptyVoiceActive].emptyHint)}
              </p>
            </div>
          </div>
        ) : null}

        <div className={showCenterPane && !emptyVoiceActive ? 'relative min-h-0 flex-1' : 'hidden'}>
          {/*
           * The group pane stays **mounted** while a direct chat is open: it hosts embedded browser
           * pages, and an unmounted panel destroys the guest, so coming back to the group reloaded the
           * page the agent was on. Hidden (not removed) keeps the page alive; the composer is muted so
           * the hidden panel never steals focus.
           */}
          {activeGroupId || groupOpen ? (
            <div className={groupOpen ? 'absolute inset-0 z-10 overflow-hidden bg-card/45' : 'hidden'}>
              <GroupChatPanel
                messages={groupMessagesWithPages}
                agents={groupAgents}
                groupName={groupBridge.groupName}
                groupInfo={{
                  groupId: activeGroupId ?? undefined,
                  avatar: groupBridge.groupRecord?.avatar,
                  goalId: activeGroupGoalId,
                  memberIds: groupBridge.groupRecord?.agentIds ?? null,
                  onSetAvatar: (rel) => { if (activeGroupId) groupAdmin.setAvatar(activeGroupId, rel) },
                  onAddMember: (agentId) => { if (activeGroupId) groupAdmin.addMember(activeGroupId, agentId) },
                  onRemoveMember: (agentId) => { if (activeGroupId) groupAdmin.removeMember(activeGroupId, agentId) },
                  onDeleteGroup: () => { if (activeGroupId) groupAdmin.deleteGroup(activeGroupId) },
                  onToggleExplorer: deps.onToggleExplorer,
                  onOpenTopology: deps.onOpenTopology,
                  onOpenQuestionBank: deps.onOpenQuestionBank,
                  onOpenGlossary: deps.onOpenGlossary,
                  onToast,
                }}
                onRenameGroup={(name) => { if (activeGroupId) groupAdmin.renameGroup(activeGroupId, name) }}
                onDeleteMessage={(m) => {
                  // Context is never touched: this only removes the row from the visible group feed
                  if (m.tipRequest) removeTipRequestMessage(m.id)
                  else if (m.agentSettings) setSettingsBubble(null)
                  else removeGroupMessage(m.id)
                  onToast?.(t('Message deleted. Agent context is unchanged.'))
                }}
                disabledReason={
                  activeGroupId
                    ? undefined
                    : t('Group chats belong to a learning goal: choose a goal first, then chat with its agents.')
                }
                onSend={(text, targets, threadId, opts) => {
                  // Typing ends any browser intervention: control goes back to the agent, and a
                  // handoff that was holding this conversation is settled as cancelled.
                  releaseIntervention()
                  return groupBridge.send(text, targets, threadId, opts)
                }}
                focusMessageId={groupSettingsFocusId ?? groupFocusMessageId}
                onFocusMessageHandled={() => setGroupFocusMessageId(null)}
                onOpenWebPage={(url, tabId) => {
                  if (!tabId || !openWebPageInTab(tabId, url)) openTab({ kind: 'web', url, key: newWebKey() })
                }}
                triageFallback={groupBridge.triageFallback}
                onAssignTriageFallback={groupBridge.assignTriageFallback}
                onDismissTriageFallback={groupBridge.dismissTriageFallback}
                dispatchAsk={groupBridge.dispatchAsk}
                dispatchingIds={groupBridge.dispatchingIds}
                onAssignDispatch={groupBridge.assignDispatch}
                onDispatchAuto={groupBridge.letDispatchAuto}
                dispatchWaitMs={GROUP_DISPATCH_ASK_MS}
                resetKey={activeGroupId ?? ''}
                onAskSubmit={agent.submitAskById}
                onAskCancel={agent.cancelAskById}
                onAskExpire={agent.expireAskById}
                onAskHover={agent.setAskHover}
                onToast={onToast}
                composerActive={groupOpen && (tabActive ?? true)}
                workDockOf={(roleId) => {
                  const hit = groupWorkDocks.get(roleId)
                  if (!hit) return undefined
                  return {
                    source: hit.source,
                    actions: {
                      onPause: (wid: string) => agent.pauseWork(wid, hit.convId),
                      onStop: (wid: string) => agent.stopWork(wid, hit.convId),
                      onStart: (wid: string) => agent.startWork(wid, hit.convId),
                      onDelete: (wid: string) => agent.deleteWork(wid, hit.convId),
                    },
                  }
                }}
                onOpenFile={(pathOrRel, title) => {
                  const norm = pathOrRel.replace(/\\/g, '/')
                  const isAbs = /^[a-zA-Z]:[/\\]|^[/\\]{2}|^\//.test(norm)
                  const targetGoalId = tutorGoalId ?? (store.activeGoalId ?? undefined)
                  const rel = isAbs ? null : fileChipUserRel(getLatest(), norm, targetGoalId)
                  const abs = isAbs ? norm : rel ? (userAbsPath(rel) ?? rel) : (userAbsPath(norm) ?? norm)
                  openTab({ kind: 'local', path: abs, ...(title ? { title } : {}) })
                }}
              />
            </div>
          ) : null}
          {scopedPanes.map((tab) => {
            const key = agentTabKey(tab)
            const on = tabActive && showCenterPane && !groupOpen && key === renderedActivePaneId
            const props = agentTabProps(tab)
            /*
             * Which agent this chat page belongs to (external agents use their own entity id,
             * built-in roles use voice): the settings / policy entry in chat must open **this
             * agent's own** settings page, not the global one.
             */
            const paneAgent = (props.conversation?.agentId || props.conversation?.voice || 'tutor') as AgentTeamMode
            return (
              <AgentTabPane
                key={key}
                tabKey={key}
                active={on}
                hasKey={hasKey}
                providerLabel={providerName}
                onModelChanged={() => setSettingsEpoch((n) => n + 1)}
                vision={vision}
                onNotice={onToast}
                onOpenAgentSettings={() => openAgentSettingsFor(paneAgent)}
                onOpenSettings={() => openAgentSettingsFor(paneAgent)}
                settingsBubbleAgentId={on ? settingsBubbleAgentId : null}
                settingsBubbleChannel={settingsBubbleChannel}
                onOpenFile={(pathOrRel, title) => {
                  const norm = pathOrRel.replace(/\\/g, '/')
                  const isAbs = /^[a-zA-Z]:[/\\]|^[/\\]{2}|^\//.test(norm)
                  const targetGoalId = tab.kind === 'goal' ? tab.goalId : (store.activeGoalId ?? undefined)
                  const rel = isAbs ? null : fileChipUserRel(getLatest(), norm, targetGoalId)
                  const abs = isAbs ? norm : rel ? (userAbsPath(rel) ?? rel) : (userAbsPath(norm) ?? norm)
                  openTab({ kind: 'local', path: abs, ...(title ? { title } : {}) })
                }}
                onOpenWebPage={(url, tabId) => {
                  if (!tabId || !openWebPageInTab(tabId, url)) openTab({ kind: 'web', url, key: newWebKey() })
                }}
                {...props}
              />
            )
          })}
        </div>
      </div>
    </div>
    </AgentSettingsCardProvider>
  )
}

