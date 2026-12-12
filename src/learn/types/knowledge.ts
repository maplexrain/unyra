/**
 * 目标级知识库类型定义：
 * 存储于目标目录下的 knowledge.json 中，为整个学习目标所有文档共享。
 *
 * 从「注解统一入知识库」起，这里同时承载两类条目：
 * - 词条（没有 annotation）：旧的共享释义；
 * - 注解 / 标记（有 annotation）：完整数据；节点只留 annotationIds 索引。
 */

import type { Annotation } from './node'

export interface GoalKnowledgeItem {
  id: string
  term: string
  summary: string
  sourceNodeId?: string
  /** 来源节点标题快照：节点删除后知识还在，列表仍能说清它从哪来 */
  sourceTitle?: string
  createdAt: number
  updatedAt?: number
  /**
   * 完整注解载荷：了解 / 注解 / 标记都在这里，节点实体不存正文与位置。
   * 旧词条没有这一项。
   */
  annotation?: Annotation
}
