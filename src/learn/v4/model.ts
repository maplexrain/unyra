/**
 * V4 持久化模型：节点、边、目标，以及 9 种节点类型的 data 形状。
 *
 * 这里只放磁盘与算子共用的稳定模型；界面账本、切片与注册表契约留在 `types.ts`。
 */

import type { ExamAttempt, ExamKind, ExamLevel, ExamQuestion } from '../exam/types'
import type { LessonCourse } from '../classroom/types'

/* ---------- 类型身份 ---------- */

/** 9 种节点类型（V4 起正式移除 `entry`：目标入口是 `goal.rootNodeId` 的投影，不再是一条节点） */
export type NodeKind =
  | 'doc'
  | 'outline'
  | 'note'
  | 'superdoc'
  | 'exam'
  | 'video'
  | 'project'
  | 'file'
  | 'classroom'

/** 大纲里的一条子目标（与 V3 的 OutlineEntry 同形，key 由写入方从标题归一得到） */
export interface OutlineItem {
  key: string
  title: string
  summary: string
}

/* ---------- 各类型的独有业务字段 ---------- */

/** 「了解」注解：渲染期套在正文对应词上，不改正文 */
export interface DocAnnotation {
  term: string
  body: string
  occurrence?: number
  kind?: string
  /** V3 的注解样式（前景/背景/下划线…）：V4 不解释它，原样留着以免用户格式丢失 */
  style?: Record<string, unknown>
}

export interface DocData {
  teaching: string
  description: string
  status: 'learning' | 'mastered'
  annotations: DocAnnotation[]
  notepads?: unknown[]
  aiqaChats?: Record<string, unknown>
  tint?: string
  origin: 'ai' | 'user'
  lastStudiedAt?: number
}

export interface OutlineData {
  intro: string
  children: OutlineItem[]
  guide?: string
}

export interface NoteData {
  content: string
  format?: string
  summary?: string
}

export interface SuperdocData {
  html: string
}

export interface ExamData {
  examKind: ExamKind
  level: ExamLevel
  minutes: number
  questions: ExamQuestion[]
  attempts: ExamAttempt[]
}

export interface VideoData {
  videoId: string | null
  input: string
  titleCustomized?: boolean
  confirmed?: boolean
}

export interface ProjectData {
  path: string
  pathKind: 'relative' | 'absolute'
}

export interface FileData {
  fileKind: 'local' | 'web'
  url: string
  titleCustomized?: boolean
  domFilter?: string
  whitelist?: string[]
  blacklist?: string[]
  pureMode?: boolean
  cachedContent?: string
  cachedAt?: number
}

export interface ClassroomData {
  course: LessonCourse | null
}

/** 类型 → 业务字段的映射；`NodeRecord<K>` 的 `data` 由它取值 */
export interface NodeDataMap {
  doc: DocData
  outline: OutlineData
  note: NoteData
  superdoc: SuperdocData
  exam: ExamData
  video: VideoData
  project: ProjectData
  file: FileData
  classroom: ClassroomData
}

/* ---------- 唯一的节点 / 边 / 目标 ---------- */

export interface NodeRecord<K extends NodeKind = NodeKind> {
  /** 纯 UUID（无前缀）；跨目标唯一，改名不变 */
  id: string
  goalId: string
  kind: K
  title: string
  createdAt: number
  updatedAt: number
  /** 旧数据展示键（迁移期保留，用于大纲槽位对号）；新节点不写 */
  legacyKey?: string
  data: NodeDataMap[K]
}

/** 一条边：from 是上层（宿主 / 大纲 / 上游），to 是下层。`slot` = 下游认领了上游的哪条目标项 */
export interface NodeEdge {
  from: string
  to: string
  slot?: string
  createdAt: number
}

export interface GoalRecord {
  id: string
  title: string
  question: string
  /**
   * @deprecated 旧数据只读兼容。目标已解耦成工作区，不再有「首页/根文档」；
   * 新目标固定为 null，新建节点也不再生效，业务一律按 goalId 走。
   */
  rootNodeId: string | null
  createdAt: number
  updatedAt: number
}
