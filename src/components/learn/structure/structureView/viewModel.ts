/**
 * 结构画布的视图模型类型：CardView（一张卡的视图模型，组件只认它、不碰 store）、
 * 大纲目标项行、试卷考试记录行、派生连线 CanvasEdge 与整图 CanvasView。
 * 从 structureView.ts 拆出（纯搬运，逻辑与注释原样）。
 */

import type { Annotation, FileNodeKind, ProjectPathKind } from '../../../../learn/types'
import type { NodeKind } from '../../../../learn/v4/types'
import type { HeightOf } from '../../../../learn/structure'

/* ---------- 卡片与目标项 ---------- */

/** 大纲卡片里的一行目标项 */
export interface OutlineSlotView {
  /** 目标项的 key（= normalizeKey(标题)） */
  key: string
  title: string
  index: number
  /** 已经挂上来的子文档 uuid；null = 这个接入点还空着（点一下就挂一份空文档） */
  childId: string | null
}

/**
 * 归纳卡里的一行被内嵌节点。**行就是那张节点的下游接入点**：
 * 它映射到真实的节点 uuid，连线仍从那个节点出发 / 落到那个节点上。
 */
export interface GroupMemberView {
  uuid: string
  title: string
  kind: NodeKind
  /** 这个被内嵌节点自己有几个直接子级（只用于卡面提示，不参与连线） */
  childCount: number
  /** 文件节点：用于选文件类型图标、显示完整后缀 */
  fileUrl?: string
  /** 创建时间（归纳列表第三级排序） */
  createdAt?: number | string
}

/** 一张卡的视图模型（组件只认它，不碰 store） */
export interface CardView {
  uuid: string
  kind: NodeKind
  title: string
  subtitle: string
  /** 文档卡的两行正文摘要 */
  excerpt?: string
  /** 空文档卡：正文还没有，卡片上给一颗「生成」 */
  blank?: boolean
  /** 用户贴在卡片上的便条（存进坐标表） */
  note?: string  /** 大纲卡的目标项行（kind = outline 时才有） */
  slots?: OutlineSlotView[]
  /** 归纳卡的被内嵌节点行（kind = group 时才有；`uuid` 是真实节点） */
  members?: GroupMemberView[]
  /** 这张文档卡是本图的入口（目标的根）——卡片上挂「入口」徽章；一张图有且只有一个 */
  entry?: boolean
  /** 游离大纲卡（独立实体，没有宿主文档）：空卡给「添加目标项」而不是「生成大纲」 */
  free?: boolean
  /** 大纲卡：已生成过大纲导读（OutlineDoc/OutlineEntity 的 guide）——右键菜单的「大纲导读」据此出现 */
  hasGuide?: boolean
  /** 笔记卡：已生成的笔记总结（≤200 字，NoteFile.summary），卡面上直接展示 */
  summary?: string
  /** 试卷卡的考试记录行（kind = exam 时才有；一行一次作答） */
  attempts?: ExamAttemptRow[]
  /**
   * 项目卡的路径声明（kind = project 时才有）。解析出的绝对路径一并给——
   * 卡上的目录树展开、授权提示都以它为准；解析失败（null）卡上显示待解析。
   */
  project?: { path: string; pathKind: ProjectPathKind; resolved: string | null; pathBound?: boolean }
  file?: { fileKind: FileNodeKind; url: string; pathBound?: boolean }
  /** 网页卡：logo、页面截图，以及地址（空串 = 待绑定，卡面出地址输入框；不显示 url 本身） */
  web?: { url: string; icon?: string; shot?: string; shotAspect?: number }
  video?: { videoId: string | null; input: string; confirmed: boolean }
  /**
   * 教学文档 / 网页节点上的全部标注（标记 + 注解 + 了解）。
   * 拓扑卡片只读它来画注解统计列表；增删仍回原文里做。
   */
  annotations?: Annotation[]
  /** 新节点标记：卡片右上角显示 NEW，选中一次后消失 */
  isNew?: boolean
  /** 节点语义标签：标题下方以小标签展示，也参与 node.search */
  tags?: string[]
  /** 节点创建时间：标题下方与 tags 同排展示 */
  createdAt?: number
  x: number
  y: number
}

/** 试卷卡上的一行考试记录 */
export interface ExamAttemptRow {
  /** 第几次（从 1 起） */
  n: number
  label: string
  /** 那次作答的 id：点行打开只读副本页签用 */
  attemptId: string
}

/** 一条派生连线（from → to，方向即读图方向） */
export interface CanvasEdge {
  from: string
  to: string
  /** 这条树边认领的是大纲里的哪条目标项；有它就不必再从 target 反查 childId */
  slot?: string
  /**
   * 归纳卡的**视觉中转节点**：`from` 是归纳卡、`to` 是某个子级时，`via` 说明
   * 这条线实际从哪个被内嵌节点出发（连线锚点落在它对应的那一行）。
   * 数据层没有这条边；它只是派生层为了画线携带的渲染信息。
   */
  via?: string
}

export interface CanvasView {
  cards: CardView[]
  edges: CanvasEdge[]
  heightOf: HeightOf
}
