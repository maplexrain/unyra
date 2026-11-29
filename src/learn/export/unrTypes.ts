/**
 * `.unr` 分享包的旧 DTO 形状。
 *
 * 这些类型只服务导出/导入兼容，不是 LearnStore 持久化模型。运行时节点一律用
 * `v4/types` 的 NodeRecord / NodeEdge；新代码不要从这里 import。
 */
import type { NoteFile, OutlineEntry, SuperDocFile } from '../types/node'

/** 旧游离挂件池（仅导出包形状兼容；运行时已没有 detached 分池）。 */
export interface DetachedPool {
  notes: NoteFile[]
  superdocs: SuperDocFile[]
}

/** 旧游离大纲实体（仅导出包形状兼容；运行时统一为 outline 节点）。 */
export interface OutlineEntity {
  id: string
  goalId: string
  title: string
  intro: string
  children: OutlineEntry[]
  guide?: string
  createdAt: number
  updatedAt: number
}

/** 旧依赖边（仅导出包形状兼容；运行时统一为 NodeEdge）。 */
export interface DependencyEdge {
  from: string
  to: string
  createdAt: number
  portKey?: string
}
