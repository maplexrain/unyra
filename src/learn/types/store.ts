/**
 * 顶层 store：V4 单一节点表 + 一张边表是唯一真相。
 * 其余字段只放目标元数据、界面状态与目标级附属账本。
 */
import type { Conversation } from '../../agent/types'
import type { Drafts } from '../drafts'
import type { DocWorkspace } from '../groups'
import type { ScheduleStore } from '../schedule'
import type { StaticResource } from '../static'
import type { StructureMap } from '../structure'
import type { FavoriteItem, FixSideState, AgentTabRef, LocalFile } from './tabs'
import type { VideoResource } from './media'
import type { MemoryStore } from './memory'
import type { WorkflowBook } from './workflow'
import type { GoalKnowledgeItem } from './knowledge'
import type { MethodStore } from './node'
import type { GoalRecord, NodeEdge, NodeRecord } from '../v4/types'

export interface LearnStore {
  /** 磁盘状态文件格式版本（历史沿用 2；与 V2/V3 架构代号无关，当前模型是 V4 单节点表）。 */
  version: 2
  /** 全仓唯一节点表：id → NodeRecord（9 种类型同构） */
  nodes: Record<string, NodeRecord>
  /** 全仓唯一边表：归属 / 挂载 / 大纲槽位 */
  edges: NodeEdge[]
  goals: GoalRecord[]
  knowledge?: Record<string, GoalKnowledgeItem[]>
  conversations: Conversation[]
  tmp: TmpStore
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
  fixSide?: FixSideState
}

export type DocScroll = Record<string, number>

export interface TmpEntry {
  value: unknown
  expiresAt: number
  createdAt: number
}

export type TmpStore = Record<string, Record<string, TmpEntry>>
