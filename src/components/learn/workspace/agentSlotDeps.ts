/**
 * Host dependency shape for AgentSlot.
 *
 * Split out of AgentSlot (file size gate): this component is already the assembly layer for
 * 'roster + chat + settings + group chat', with enough deps to stand alone as a file. Types live
 * here; AgentSlot keeps only render and interaction.
 */
import type { Dispatch, SetStateAction } from 'react'
import type { AgentTabRef, DocView, LearnStore, TabRef } from '../../../learn/types'
import type { ReasoningEffort } from '../../../ai/types'
import type { loadAgentSettings } from '../../../agent/settings'
import type { useAgent } from '../../../learn/useAgent'
import type { useWorkflowStarters } from './useWorkflowStarters'

type AgentApi = ReturnType<typeof useAgent>
type StartersApi = ReturnType<typeof useWorkflowStarters>
type AgentSettings = ReturnType<typeof loadAgentSettings>

/**
 * Host capabilities and derived values needed by the agent bar (the left Agent list: upper roster
 * block + lower current-voice chat history + the keepalive panel between).
 */
export interface AgentSlotDeps {
  store: LearnStore
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  agent: AgentApi
  onToast: (msg: string) => void
  openTab: (ref: TabRef, preferredView?: DocView) => void
  effort: ReasoningEffort
  setGlobalEffort: (next: ReasoningEffort) => void
  hasKey: boolean
  providerName: string
  vision: boolean
  agentSettings: AgentSettings
  setSettingsEpoch: Dispatch<SetStateAction<number>>
  /** List of kept-alive panels = all tabs. */
  agentPanes: AgentTabRef[]
  activeAgentTab: AgentTabRef | null
  activeAgentTabId: string | null
  activateAgentTab: (key: string) => void
  openAgentTab: (ref: AgentTabRef, activate?: boolean) => void
  selectTutorGoal: (goalId: string) => void
  handleNewGoalConversation?: (goalId?: string) => void
  removeConversation: (conversationId: string) => void
  newConversationIn?: (tab: AgentTabRef) => void
  selectConversationIn: (tab: AgentTabRef, conversationId: string) => void
  pruneImagesOf: (s: LearnStore) => void
  startSuperLab: StartersApi['startSuperLab']
  newExam: StartersApi['newExam']
  shouldWaitInLine: (convId: string) => boolean
  /** Whether the host's Tab is currently visible (drops to false when the agentTeam tab stays alive in background, reactivates on switch back). */
  tabActive?: boolean
  /** When mounted by the goal-specific agent-team tab, pin to that goal (only chat still shares across goals). */
  tabGoalId?: string
  /** The host's group slot: when deliverables open into the side pane it must recognize 'which slot's chat page'; omitted = current focused slot. */
  groupId?: string
  /** Whether to persist the side-bar collapse state to localStorage (set false inside the transmission pane, to avoid affecting the original tab). */
  persistLayout?: boolean
  /** Create a new learning goal from the roster's create-goal button */
  onCreateGoal?: () => void
  /** Open the unified workspace window on its resources tab from a goal-bound group chat */
  onToggleExplorer?: (goalId?: string) => void
  /** Open the topology overlay for a goal-bound group chat's goal */
  onOpenTopology?: (goalId: string) => void
  /** Open the goal's question bank window from a goal-bound group chat */
  onOpenQuestionBank?: (goalId: string) => void
  /** Open the goal's definitions window from a goal-bound group chat */
  onOpenGlossary?: (goalId: string) => void
}
