/**
 * 从现有 store 派生一个完整的新学习目标工作区。
 *
 * 为什么单独拆出来：新建目标不只有 `goals` 数组那一行——还要有空的 Agent 会话、
 * Agent 导师页签、结构（大纲）页签与页签归属。启动时「没有任何目标就自动建一个」
 * 和用户点「新建目标」必须走同一条路，否则自动建出来的目标会缺页签、缺会话。
 */
import type { Conversation, LearnStore, LearningGoal, TabRef } from '../../../learn/types'
import { activateIn, claimTab, ensureGoalAgentTeamTab, openAnchorOutline, withOwners } from '../../../learn/groups'
import { tabKey } from '../../../learn/tabs'
import { nodeById } from '../../../learn/v4/view'
import { makeConversation } from '../../../learn/store'
import { upsertAgentTab, withAgentTabs } from '../../../learn/agentTabs'
import { nextDefaultGoalTitle } from './goalNaming'

export interface CreateGoalWorkspaceInput {
  /** 省略就用「新目标 N」，与手动新建按钮同一套命名 */
  title?: string
  /** 测试注入；生产环境省略 */
  goalId?: string
  /** 测试注入；生产环境省略 */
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

  // 创建一个空的 Agent 会话（无首发消息，不主动调用模型）
  const conversation: Conversation = {
    ...makeConversation(goalId),
    messages: [],
    updatedAt: now,
  }

  // 打开 Agent 导师页签置前
  const tab0 = upsertAgentTab(
    store.agentTabs ?? [],
    store.agentActiveTab ?? null,
    { kind: 'goal', goalId, conversationId: conversation.id },
    true,
  )

  // 结构页签（节点宇宙），以目标 id 为锚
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
