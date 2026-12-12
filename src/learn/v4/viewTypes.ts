/**
 * KnowledgeNode：**只读视图 DTO**，不是持久化模型。
 *
 * 持久化真相只有 LearnStore.nodes（NodeRecord）。本类型由 4/view.ts 在读取时
 * 从 V4 图投影出来，供尚未改签名的 UI 组件消费；任何写入都必须走 storeOps，禁止
 * 把它当作可回写的节点实体。
 */
import type {
  AiqaChatSession,
  Annotation,
  DocNotepadItem,
  MasteryStatus,
  NodeDocs,
  NoteFile,
  SuperDocFile,
} from '../types/node'

export interface KnowledgeNode {
  id: string
  title: string
  /** 节点标签列表（可选），与 NodeRecord.tags 同源 */
  tags?: string[]
  /** 归一化去重键（normalizeKey 生成），在同一目标内唯一 */
  key: string
  /** 概念描述；由 Agent 写，供界面展示与「这是什么」的快速回看 */
  description: string
  /** 教学文档（AI 写的讲解正文），Agent 可读写 */
  docs: NodeDocs
  /**
   * 随文便签（Notepad）集合；每个元素插在正文指定 blockIndex 处，数据完全独立于正文原文。
   */
  notepads?: DocNotepadItem[]
  /**
   * 文档内 AIQA 随文问答考察块的对话会话（按块 id 索引），不存正文，独立持久化在节点上。
   */
  aiqaChats?: Record<string, AiqaChatSession>
  /**
   * 这个节点下的全部笔记，顺序即列表顺序（新建的追加在末尾）。
   * 每份都是一个独立文件，可以单独命名 / 改名 / 删除（见 NoteFile）。
   */
  notes: NoteFile[]
  /** 这个节点下的全部超级文档（可交互 HTML，见 SuperDocFile）；老数据没有按空数组处理 */
  superdocs?: SuperDocFile[]
  /** 「了解」注解；渲染期套在正文对应词上，不改动 content */
  annotations: Annotation[]
  /**
   * 思维导图上这个节点自定义的底色（右键节点改色）。
   *
   * 存的是调色板的**名字**（见 learn/tint 的 TINT_PALETTE），
   * 不是色值——色值跟着主题走（浅色/深色/纸色几套主题各有一套映射），存色值会在换主题时
   * 变成一块对不上号的颜色。没这一项就是「随分支走」（默认）。
   */
  tint?: string
  status: MasteryStatus
  /** 最近一次打开这个知识点的时间（「最近打开」排序用，见 learn/recents）；没打开过就没有 */
  lastStudiedAt?: number
  origin: 'ai' | 'user'
  goalId: string
  createdAt: number
  updatedAt: number
  /** 新节点标记（创建后未在拓扑里选中过）；旧节点没有这一项 */
  isNew?: boolean
}
