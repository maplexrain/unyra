/**
 * Derive a complete new learning-goal workspace from the current store.
 *
 * Creation order (by product rule): create the group chat first and pull the three built-in
 * agents in (each binding creates that agent's group conversation), then create the goal bound
 * one-to-one to that group. The goal's outline anchor, Agent tab and document-area ownership are
 * added as before.
 */
import type { Conversation, LearnStore, LearningGoal, TabRef } from '../../../learn/types'
import { activateIn, claimTab, ensureGoalAgentTeamTab, openAnchorOutline, withOwners } from '../../../learn/groups'
import { tabKey } from '../../../learn/tabs'
import { nodeById } from '../../../learn/v4/view'
import { upsertAgentTab, withAgentTabs } from '../../../learn/agentTabs'
import { ensureGoalGroupChat } from '../../../learn/groupBindings'
import { groupConversationForAgent } from '../../../learn/roleWork/roles'
import { nextDefaultGoalTitle } from './goalNaming'

export interface CreateGoalWorkspaceInput {
  /** Omit to use 'New Goal N', same naming as the manual new-goal button */
  title?: string
  /** Test injection; omitted in production */
  goalId?: string
  /** Test injection; omitted in production */
  now?: number
}

export interface CreateGoalWorkspaceResult {
  store: LearnStore
  goal: LearningGoal
  conversation: Conversation
}

export function createGoalWorkspace(
  store: LearnStore,
  input: CreateGoalWorkspaceInput = {},
): CreateGoalWorkspaceResult {
  const now = input.now ?? Date.now()
  const goalId = input.goalId ?? crypto.randomUUID()
  const title = input.title?.trim() || nextDefaultGoalTitle(store.goals)

  // Group first: group id = goal id keeps legacy `group:<goalId>` / `cv:<role>:<goalId>` ids stable.
  // ensureGoalGroupChat is called before the goal record exists, then the goal points back at it.
  let prepared = ensureGoalGroupChat(store, { goalId, groupId: goalId, title })

  const goal: LearningGoal = {
    id: goalId,
    title,
    question: title,
    groupChatId: goalId,
    rootNodeId: null,
    createdAt: now,
    updatedAt: now,
  }

  // Active conversation is the tutor's group-bound conversation created by the binding step.
  const conversation = groupConversationForAgent(prepared, goalId, 'tutor')
  if (!conversation) throw new Error('Goal group binding did not create the tutor conversation')

  // Open the Agent mentor tab and bring it to front
  const tab0 = upsertAgentTab(
    prepared.agentTabs ?? [],
    prepared.agentActiveTab ?? null,
    { kind: 'goal', goalId, conversationId: conversation.id },
    true,
  )

  // Structure tab (node universe), anchored by goal id
  const rootRef: TabRef & { kind: 'outline' } = { kind: 'outline', nodeId: goalId, goalId }
  const rootId = tabKey(rootRef)

  const docAreaWithAnchor = openAnchorOutline(
    prepared.docArea,
    prepared.docArea.focus,
    rootRef,
    (id) => (id === goalId ? goalId : (nodeById(prepared, id)?.goalId ?? null)),
    now,
  )

  const docAreaActivated = activateIn(docAreaWithAnchor, docAreaWithAnchor.focus, rootId)
  const docArea = ensureGoalAgentTeamTab(docAreaActivated, goalId, now, {
    targetGroupId: docAreaActivated.focus,
    activate: true,
  })
  const claimedOwners = claimTab(docArea.tabOwners, goalId, rootId)

  const nextStore: LearnStore = {
    ...prepared,
    ...withAgentTabs(prepared, tab0.tabs, tab0.active),
    goals: [goal, ...prepared.goals],
    activeGoalId: goalId,
    activeNodeId: null,
    activeConversationId: conversation.id,
    docArea: withOwners(docArea, claimedOwners),
    lastGroupChatId: goalId,
  }
  // Re-run binding now that the goal exists so the goal's groupChatId/conversation mirror is consistent.
  prepared = ensureGoalGroupChat(nextStore, { goalId, groupId: goalId, title })

  return {
    goal,
    conversation,
    store: prepared,
  }
}
