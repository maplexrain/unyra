/**
 * V4 扁平全图：数据模型与「类型注册表」契约。
 *
 * 与 V3 的三点差别：
 * 1. **只有一张 nodes 表**：9 种类型同构，`data` 装各自的业务字段，不再有
 *    `notes[]` / `superdocs[]` / `outline` / `boundTo[]` 这类嵌套镜像；
 * 2. **只有一张 edges 表**：归属与挂载都是边；每个节点最多一个上游，下游不限；
 * 3. **id 是纯 UUID**：`o:` / `entry:` 这类前缀、以及「大纲 id 由宿主文档 id 派生」的耦合都不再存在。
 *
 * 本文件只放类型与常量，不放实现——实现按职责分在 `graph.ts` / `ops.ts` / `persist.ts`。
 */

import type { GoalRecord, NodeDataMap, NodeEdge, NodeKind, NodeRecord } from './model'
import type { LayoutMode } from '../structure'
import type { Annotation } from '../types/node'
import type { LearnLinkEntry } from '../../lib/nodeLink'

export type {
  NodeKind,
  DocAnnotation,
  DocData,
  SuperdocData,
  ExamData,
  VideoData,
  ProjectData,
  FileData,
  FileOcrCache,
  FileOcrLine,
  FileOcrPage,
  ClassroomData,
  GroupData,
  NodeDataMap,
  NodeRecord,
  NodeEdge,
  GoalRecord,
} from './model'


/** 与节点生命周期联动的精简状态（删节点时一次性清理的那些） */
export interface TmpValue {
  value: unknown
  createdAt: number
  expiresAt: number
}

export interface DraftEntry {
  /** 正文所属节点（清理依据） */
  nodeId: string
  text: string
  updatedAt: number
}

export interface FavoriteEntry {
  id: string
  goalId: string
  /** 绑定的节点；网页收藏为 null */
  nodeId: string | null
  at: number
  group?: string
}

export interface KnowledgeItem {
  id: string
  term: string
  summary: string
  /** 来源节点；节点删掉后只置空这一项，知识本身保留 */
  sourceNodeId?: string
  /** 来源节点标题快照 */
  sourceTitle?: string
  createdAt: number
  updatedAt?: number
  /** 完整注解载荷（了解 / 注解 / 标记）；旧词条没有 */
  annotation?: Annotation
}

/** 纯图引擎操作的最小不可变状态切片 */
/** 纯图核：拓扑算子只需要这三张表，`LearnStore` 本身直接可传入（零投影）。 */
export interface V4GraphCore {
  goals: GoalRecord[]
  nodes: Record<string, NodeRecord>
  edges: NodeEdge[]
}

export interface V4GraphSlice extends V4GraphCore {
  positions: Record<string, { x: number; y: number }>
  /** 键 = goalId；缺省 / 没选过的目标按 folded 处理 */
  layoutModes?: Record<string, LayoutMode>
  tmp: Record<string, Record<string, TmpValue>>
  /** 键 = 草稿 id，值是正文草稿（带 nodeId 以便删节点时清理） */
  drafts: Record<string, DraftEntry>
  /** 键 = 节点 id */
  docScroll: Record<string, number>
  favorites: FavoriteEntry[]
  /** 键 = goalId */
  knowledge: Record<string, KnowledgeItem[]>
  /**
   * 迁移留痕：goalId → { 旧 id: 新 id }。只写给需要换新 id 的实体（`o:` 开头的大纲），
   * 让迁移可重入（重跑时优先复用这里记下的映射，不另生成一批新 UUID）。
   */
  legacyIdMap?: Record<string, Record<string, string>>
}

/* ---------- 注册表契约 ---------- */

export interface NodePatch {
  title?: string
  /** 语义标签列表；传空数组清除 */
  tags?: string[]
  data?: unknown
}

/**
 * 校验上下文：算子本身拿不到的「外部世界」事实。
 *
 * `knownResourceIds` 由宿主注入（目标资源库的清单）；没给就只做格式校验——
 * 这是纯图引擎可以离线跑的前提，也是资源归属校验真正闭环的地方。
 */
export interface ValidateCtx {
  knownResourceIds?: ReadonlySet<string>
}

export interface CreateCheck<K extends NodeKind = NodeKind> {
  ok: boolean
  data?: NodeDataMap[K]
  error?: string
  /** 「建得成、但不建议」的提醒；与 update 的 diagnostics 同一口径 */
  diagnostics?: string[]
}

export interface ValidateResult<K extends NodeKind = NodeKind> {
  ok: boolean
  data?: NodeDataMap[K]
  error?: string
  diagnostics?: string[]
}

/** 画布呈现的纯数据计算上下文（不依赖 React；由派生出 `storeToV4Slice(store)` 现造） */
export interface CanvasCtx {
  kindOf: (id: string) => NodeKind | null
  titleOf: (id: string) => string
  childCount: (id: string) => number
  parentOf: (id: string) => string | null
  /** 出边（下游节点）；仅存档用途，卡面拓扑由派生出边表本身决定 */
  linksOf?: (id: string) => Array<{ id: string }>
  /** 认领的上级目标项标题：占位名文档（「新文档」）据此显示接口名 */
  claimLabelOf?: (id: string) => string
  /** 没有任何入边的游离实体（笔记 / 试卷 / 超级文档 / 归纳）：卡面文案带「游离」 */
  isDetached?: (id: string) => boolean
  /** 视频资源（切片里暂无 resources 池，桥接层临时注入）：绑定后补标题与来源 */
  videoOf?: (videoId: string) => { title: string; input: string } | null
  /** 项目路径解析结果（目录节点；依赖 LearnStore 的目录根基，桥接层注入） */
  projectResolved?: (nodeId: string) => string | null
  /** 文件节点绑定的 url（归纳列表按后缀选图标、显示完整后缀） */
  fileOf?: (id: string) => { fileKind: 'local' | 'web'; url: string } | null
  /** 节点创建时间（归纳列表第三级排序） */
  createdAtOf?: (id: string) => number | string | undefined
  /** 节点卡面副标题（归纳行悬停 tip 的具体信息） */
  summaryOf?: (id: string) => string | undefined
  /** 节点语义标签（归纳行悬停 tip） */
  tagsOf?: (id: string) => string[] | undefined
  /** 文档正文里的 learn 入口（拓扑卡概念列表与卡高共用；按节点缓存） */
  learnOf?: (id: string) => LearnLinkEntry[] | undefined
}

export interface AttemptRow {
  n: number
  label: string
  attemptId: string
}

/** 归纳卡的一行：引用一个真实节点（不复制实体） */
export interface GroupMemberRow {
  uuid: string
  title: string
  kind: NodeKind
  childCount: number
  /** 文件节点：用于选文件类型图标、显示完整后缀 */
  fileUrl?: string
  /** 创建时间；没有创建时间的老数据留空 */
  createdAt?: number | string
  /** 卡面副标题（悬停 tip 的具体信息） */
  subtitle?: string
  /** 节点语义标签（悬停 tip） */
  tags?: string[]
}

/**
 * 一张卡的呈现数据（纯文本 + 少量结构化附注）。
 * 结构化附注（attempts / video / project / file）是卡面专属的展示载荷，
 * 不参与节点数据本身；组件照着画即可。
 */
export interface CardPresentation {
  title: string
  subtitle: string
  excerpt?: string
  /** 文档正文里的 learn 入口（拓扑卡概念列表） */
  learn?: LearnLinkEntry[]
  blank?: boolean
  tags?: string[]
  /** 归纳卡：被内嵌节点的引用行（仅渲染层） */
  members?: GroupMemberRow[]
  summary?: string
  hasGuide?: boolean
  free?: boolean
  attempts?: AttemptRow[]
  video?: { videoId: string | null; input: string; confirmed: boolean }
  project?: { path: string; pathKind: 'relative' | 'absolute'; resolved: string | null }
  file?: { fileKind: 'local' | 'web'; url: string; pathBound?: boolean; viewer?: 'superdoc' | 'classroom' | 'exam' }
  /**
   * 网页卡：logo（favicon）、页面截图与**有没有绑地址**，都是节点数据里的东西。
   * 卡面不显示 url；`url` 只为「待绑定」判断用（空串 = 还没填地址，卡面给输入框）。
   */
  web?: { url: string; icon?: string; shot?: string; shotAspect?: number }
}

/** 一种节点类型的全部声明：拓扑 + 数据生命周期 + agent 文档 + 画布 */
export interface NodeKindSpec<K extends NodeKind = NodeKind> {
  kind: K
  label: string
  createData: (input: unknown) => CreateCheck<K>
  validateUpdate?: (
    prev: NodeRecord<K>,
    patch: NodePatch,
    state: V4GraphSlice,
    ctx?: ValidateCtx,
  ) => ValidateResult<K>
  onAfterUpdate?: (state: V4GraphSlice, prev: NodeRecord<K>, next: NodeRecord<K>) => V4GraphSlice
  agentDoc: {
    summary: string
    createFields: string
    updateFields: string
  }
  toAgentView?: (node: NodeRecord<K>, state: V4GraphSlice) => Record<string, unknown>
  canvas: {
    width: number
    measureHeight: (node: NodeRecord<K>, ctx: CanvasCtx) => number
    present: (node: NodeRecord<K>, ctx: CanvasCtx) => CardPresentation
  }
}

/* ---------- 统一删除撤销 ---------- */

export interface DeleteUndoSnapshot {
  nodes: NodeRecord[]
  edges: NodeEdge[]
  positions: Record<string, { x: number; y: number }>
  rootFallbacks: Array<{ goalId: string; prevRootId: string | null }>
}

