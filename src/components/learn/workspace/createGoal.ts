/**
 * Derive a complete new learning-goal workspace from the current store.
 *
 * Split out on its own: creating a goal is not just the one `goals` array entry — it
 * also needs an empty Agent conversation, an Agent mentor tab, a structure (outline)
 * tab, and tab ownership. The startup 'auto-create a goal when there are none' and
 * the user's 'new goal' click must go through the same path, otherwise the
 * auto-created goal would miss tabs and conversations.
 */
import type { Conversation, LearnStore, LearningGoal, TabRef } from '../../../learn/types'
import { activateIn, claimTab, ensureGoalAgentTeamTab, openAnchorOutline, withOwners } from '../../../learn/groups'
import { tabKey } from '../../../learn/tabs'
import { nodeById } from '../../../learn/v4/view'
import { makeConversation } from '../../../learn/store'
import { upsertAgentTab, withAgentTabs } from '../../../learn/agentTabs'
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

  const goal: LearningGoal = {
    id: goalId,
    title,
    question: title,
    rootNodeId: null,
    createdAt: now,
    updatedAt: now,
  }

  // Create an empty Agent conversation (no first message, does not call the model on its own)
  const conversation: Conversation = {
    ...makeConversation(goalId),
    messages: [],
    updatedAt: now,
  }

  // Open the Agent mentor tab and bring it to front
  const tab0 = upsertAgentTab(
    store.agentTabs ?? [],
    store.agentActiveTab ?? null,
    { kind: 'goal', goalId, conversationId: conversation.id },
    true,
  )

  // Structure tab (node universe), anchored by goal id
  const rootRef: TabRef & { kind: 'outline' } = { kind: 'outline', nodeId: goalId, goalId }
  const rootId = tabKey(rootRef)

  const docAreaWithAnchor = openAnchorOutline(
    store.docArea,
    store.docArea.focus,
    rootRef,
    (id) => (id === goalId ? goalId : (nodeById(store, id)?.goalId ?? null)),
    now,
  )

  const docAreaActivated = activateIn(docAreaWithAnchor, docAreaWithAnchor.focus, rootId)
  const docArea = ensureGoalAgentTeamTab(docAreaActivated, goalId, now, {
    targetGroupId: docAreaActivated.focus,
    activate: true,
  })
  const claimedOwners = claimTab(docArea.tabOwners, goalId, rootId)

  return {
    goal,
    conversation,
    store: {
      ...store,
      ...withAgentTabs(store, tab0.tabs, tab0.active),
      goals: [goal, ...store.goals],
      conversations: [...store.conversations, conversation],
      activeGoalId: goalId,
      activeNodeId: null,
      activeConversationId: conversation.id,
      docArea: withOwners(docArea, claimedOwners),
    },
  }
}
