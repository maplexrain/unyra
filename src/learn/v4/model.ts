/**
 * V4 持久化模型：节点、边、目标，以及 9 种节点类型的 data 形状。
 *
 * 这里只放磁盘与算子共用的稳定模型；界面账本、切片与注册表契约留在 `types.ts`。
 */

import type { ExamAttempt, ExamKind, ExamLevel, ExamQuestion } from '../exam/types'
import type { LessonCourse } from '../classroom/types'
import type { Annotation, AnnotationAnchor, AnnotationKind, AnnotationTurn } from '../types/node'

/* ---------- 类型身份 ---------- */

/** 9 种节点类型（`note` 已并入文件节点，`project` 已更名为目录节点） */
export type NodeKind =
  | 'doc'
  | 'superdoc'
  | 'exam'
  | 'video'
  | 'directory'
  | 'file'
  | 'web'
  | 'classroom'
  | 'group'

/* ---------- 各类型的独有业务字段 ---------- */

/** 「了解」注解：渲染期套在正文对应词上，不改正文 */
export interface DocAnnotation {
  /** 稳定身份；旧数据可以没有 */
  id?: string
  term: string
  body: string
  occurrence?: number
  /** 精确位置；旧数据按 occurrence/term 推断 */
  anchor?: AnnotationAnchor
  kind?: AnnotationKind
  /** 「了解」的追问往来：首次释义仍在 body，这里只存后续问答 */
  thread?: AnnotationTurn[]
  /** 注解样式：前景/背景/下划线… */
  style?: Annotation['style']
  createdAt?: number
}

export interface DocData {
  teaching: string
  description: string
  status: 'learning' | 'mastered'
  /** 指向目标知识库的注解 id；正文与位置不落节点 */
  annotationIds?: string[]
  notepads?: unknown[]
  aiqaChats?: Record<string, unknown>
  tint?: string
  origin: 'ai' | 'user'
  lastStudiedAt?: number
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
  /** 这条路径是否已经“绑定锁死”（文件节点与目录节点共用） */
  pathBound?: boolean
  /** 路径输入来自拓扑手动创建：未点击标题打开前不自动绑定 */
  manualPath?: boolean
}

/** 一页 OCR 文字层缓存：跟着文件节点落盘，换机器 / 清浏览器缓存后仍能复原挂贴 */
export interface FileOcrLine {
  text: string
  bbox: { x: number; y: number; width: number; height: number }
  /** 已吸附到画布墨迹（见 lib/ocr/pdfTextLayer 的 snapLinesToInk） */
  inkBox?: boolean
}

export interface FileOcrPage {
  lines: FileOcrLine[]
  isScanned: boolean
  rawOcrText?: string
  modelId?: string
  createdAt: number
}

export interface FileOcrCache {
  version: 1
  /** 页码（1 起）→ 该页文字层；只缓存识别出的页，空页不入表 */
  pages: Record<string, FileOcrPage>
}

/** 文件节点可选的专用查看器（超级文档 / 课堂 / 试卷） */
export type FileViewer = 'superdoc' | 'classroom' | 'exam'

export interface FileViewerMeta {
  /** superdoc：HTML 字符数（画布副标题） */
  chars?: number
  /** classroom：画面数 */
  scenes?: number
  /** exam：题目数量 / 历史作答数量（画布副标题与删除确认的轻量摘要） */
  questions?: number
  attempts?: number
  examKind?: 'quiz' | 'test' | 'exam'
  level?: 'easy' | 'medium' | 'hard' | 'extreme'
  minutes?: number
}

export interface FileData {
  fileKind: 'local' | 'web'
  url: string
  /**
   * 这份本地文件该用哪个专用查看器打开：
   * - `superdoc`：可交互 HTML（files 里的 .html，带 unyra-viewer meta）；
   * - `classroom`：课堂 XML（files 里的 .lesson.xml）；
   * - `exam`：试卷 XML（files 里的 .exam.xml）。
   * 缺省 = 普通文件，走 LocalDoc 的文本 / 媒体 / PDF 预览。
   */
  viewer?: FileViewer
  /** 查看器需要的轻量摘要（画布副标题 / 迁移回执用，不参与渲染判断） */
  viewerMeta?: FileViewerMeta
  /**
   * 试卷查看器的卷面与作答缓存。
   *
   * 事实源是 `files/…/*.exam.xml`（卷面）与这里的历史 attempts；XML 负责「文件独立、
   * 可手改」，节点缓存负责「画布、考试窗口、agent 都能同步读到」。更新卷面时两边
   * 一起写，attempts 只进节点、不写进 XML。
   */
  exam?: ExamData
  /**
   * 路径是否已绑定：非拓扑手动创建的文件节点为 true（隐藏输入框）；拓扑里拖出来的
   * 空文件卡为 false，填好路径并点节点标题打开后才置 true。路径失效时界面仍允许改。
   */
  pathBound?: boolean
  /** 从拓扑顶部列表手动拖出来的空文件卡（决定 pathBound 的初值与自动绑定时机） */
  manualPath?: boolean
  /** 这份文件从哪来（建节点时复制进目标 files 之前的磁盘路径）：同源去重用 */
  sourcePath?: string
  titleCustomized?: boolean
  /**
   * 这个文件是「只有骨架、还没有内容」的空壳（普通文本 / Word / HTML）。
   * 超级文档 / 课堂 / 试卷用 viewerMeta.chars / scenes / questions 判断，不走它。
   * 用户或 agent 写入内容后置 false；缺省 = 不知道，按非空处理。
   */
  contentEmpty?: boolean
  domFilter?: string
  whitelist?: string[]
  blacklist?: string[]
  pureMode?: boolean
  cachedContent?: string
  cachedAt?: number
  /** 文件阅览产生的标注 / 标记只存索引，完整数据在目标知识库 */
  annotationIds?: string[]
  /** PDF 文字层缓存：存在节点上，不在 localStorage */
  ocrCache?: FileOcrCache
}

/**
 * 网页节点（**不再寄居在 file 里**）：一张网页自己的卡。
 *
 * `url` 在建成那一刻定死，之后只是只读——网页换了地址就是另一张卡（「07-12 那篇
 * 关于 X 的文章」，而不是一个会漂移的书签）。所以这里没有 fileKind，也没有可改写的
 * 绑定表单；渲染层只认 `url` 里那一页。
 *
 * 其余字段都是**网页自己长出来的**、随节点一起落盘的东西（分享拓扑图也带得走）：
 * - `title` / `icon`：加载完成后回写（站点标题、favicon 的 data URL）；
 * - `shot` / `shotAt`：页面快照（低画质 JPEG data URL），首次渲染、切出、关闭前各覆盖一次；
 * - `cachedContent` / `cachedAt`：正文快照，请求失败时兜底显示。
 */
export interface WebData {
  url: string
  titleCustomized?: boolean
  icon?: string
  shot?: string
  /** 截图高 / 宽：卡面按这个比例完整展开，不再固定裁一条 */
  shotAspect?: number
  shotAt?: number
  cachedContent?: string
  cachedAt?: number
  /** 页内标注 / 标记只存索引，完整数据在目标知识库 */
  annotationIds?: string[]
}

export interface ClassroomData {
  course: LessonCourse | null
}

/**
 * 归纳节点：**只存被归纳节点的引用，不存实体**。
 *
 * 归纳节点与被归纳节点在图里是同一父级下的兄弟——这里没有 parent 字段，
 * 父子关系仍只由 `edges` 表达；`memberIds` 是纯渲染层面的「把这几张卡收进这张卡里」。
 * 连线、接入点、业务语义都直接落在被归纳节点自己身上，归纳节点不记录接入。
 */
export interface GroupData {
  /** 被内嵌节点的 uuid（顺序即卡面行顺序）；重复 / 失效的引用在派生时滤掉 */
  memberIds: string[]
}

/** 类型 → 业务字段的映射；`NodeRecord<K>` 的 `data` 由它取值 */
export interface NodeDataMap {
  doc: DocData
  superdoc: SuperdocData
  exam: ExamData
  video: VideoData
  directory: ProjectData
  file: FileData
  web: WebData
  classroom: ClassroomData
  group: GroupData
}

/* ---------- 唯一的节点 / 边 / 目标 ---------- */

export interface NodeRecord<K extends NodeKind = NodeKind> {
  /** 纯 UUID（无前缀）；跨目标唯一，改名不变 */
  id: string
  goalId: string
  kind: K
  title: string
  /** 可选的语义标签列表（如 ['数学', '待复习']）：用于 node.search 的 tags 过滤 */
  tags?: string[]
  createdAt: number
  updatedAt: number
  /**
   * 新节点标记：节点创建时置 true，用户在拓扑里选中过之后清掉。
   * 旧数据没有这个字段，按「不是新节点」处理。
   */
  isNew?: boolean
  /** 旧数据展示键（迁移期保留）；新节点不写 */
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
