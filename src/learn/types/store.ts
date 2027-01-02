/**
 * Top-level store: the single V4 node table + one edge table are the only truth.
 * Other fields hold goal metadata, UI state, and goal-level subsidiary ledgers only.
 */
import type { Conversation } from '../../agent/types'
import type { Drafts } from '../drafts'
import type { DocWorkspace } from '../groups'
import type { ScheduleStore } from '../schedule'
import type { StaticResource } from '../static'
import type { StructureMap } from '../structure'
import type { FavoriteItem, AgentTabRef, LocalFile } from './tabs'
import type { VideoResource } from './media'
import type { MemoryStore } from './memory'
import type { WorkflowBook } from './workflow'
import type { GoalKnowledgeItem } from './knowledge'
import type { QuestionBankItem } from './questionBank'
import type { MethodStore } from './node'
import type { RelayStore } from './relay'
import type { GoalRecord, NodeEdge, NodeRecord } from '../v4/types'

export interface LearnStore {
  /** On-disk state file format version (historically 2; unrelated to the V2/V3 architecture codenames; the current model is the V4 single node table). */
  version: 2
  /** The repo's single node table: id -> NodeRecord (9 kinds isomorphic) */
  nodes: Record<string, NodeRecord>
  /** The repo's single edge table: ownership / mounting */
  edges: NodeEdge[]
  goals: GoalRecord[]
  knowledge?: Record<string, GoalKnowledgeItem[]>
  /** Goal-level question bank: goalId → flat list of individual questions (see learn/questionBank). */
  questionBank?: Record<string, QuestionBankItem[]>
  conversations: Conversation[]
  /** 数据中转站：goalId → (name → record)，目标内全 agent 共享（见 lib/relayStore） */
  relay: RelayStore
  memory?: MemoryStore
  methods?: MethodStore
  workflows?: WorkflowBook
  structure?: Record<string, StructureMap>
  schedule?: ScheduleStore
  videos?: VideoResource[]
  resources: Record<string, StaticResource[]>
  activeGoalId: string | null
  activeNodeId: string | null
  activeConversationId: string | null
  docArea: DocWorkspace
  drafts: Drafts
  docScroll: DocScroll
  localFiles: LocalFile[]
  favorites?: FavoriteItem[]
  favGroups?: string[]
  agentTabs?: AgentTabRef[]
  agentActiveTab?: string | null
  /** Most recently opened group chat; topology falls back to its goal when present. */
  lastGroupChatId?: string | null
}

export type DocScroll = Record<string, number>
