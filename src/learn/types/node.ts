import type { NoteFormat } from '../noteFormat'

export type { NoteFormat }

/**
 * 学习域核心节点类型（纯搬运自 learn/types.ts，对外仍由 learn/types 门面原名转发）：
 * 掌握状态、文档种类、教学文档 / 笔记 / 超级文档、游离挂件池、大纲、目标级持久化函数、
 * 注解与随文便签、知识节点、依赖边与学习目标。跨域引用一律 `import type`，避免值级循环。
 */

/**
 * 探索式学习数据模型（v2）。
 *
 * 与上一版的关键差异：节点的「拆解」不再由 AI 全权负责，而是用户在文档里
 * 选中陌生概念后手动创建子节点。因此：
 * - description：概念简述，**由 Agent 自己写**（不再在创建节点时预生成）
 * - docs：一个节点带多份文档——教学文档（AI 撰写）与笔记文档（学习者与 AI 都能读写），
 *   见 DocKind；文档之间可以用 unyra:nodes 链接互相跳转
 * - goalId：归属的学习目标，决定侧栏分组与回溯根的起点
 *
 * 会话（context）的隔离单位是**目标**而不是节点：一个目标一份上下文，
 * 目标衍生出的所有节点共用它（见 agent/types 的 Conversation.goalId）。
 */

/**
 * 节点的掌握状态只有两种；改动权归 Agent（考试通过后置为 mastered）。
 *
 * 它回答的是「这个节点学完了没有」——一个用于放行/回溯的粗判据。
 * 「最近打开过没有」是另一件事，记在只读视图 DTO `v4/viewTypes` 的 KnowledgeNode.lastStudiedAt（见 learn/recents）。
 */
export type MasteryStatus = 'learning' | 'mastered'

/**
 * 一个节点带哪几份文档。
 *
 * - teaching：教学文档。Agent 讲解与推导的正文，界面上默认展示的就是它。
 * - note：笔记。学习者自己那份——摘录、疑问、自己的例子，Agent 也能读写
 *   （「把刚才讲的整理进我的笔记」这类要求就落到这里）。
 *
 * 教学文档与笔记是平级的：各有各的落盘文件、各自被单独改写，因此可以用 `unyra:nodes`
 * 链接互相跳转（见 lib/nodeLink）。区别在于**笔记不是一份而是多份**：一个节点可以有
 * 任意多份笔记，每份都是一个独立文件（见 NoteFile），可以新建、命名、改名、删除。
 * DocKind 里保留 'note' 是因为 Agent 的 api.doc 仍按这个词寻址（"笔记" / "笔记/名称"）。
 */
export const DOC_KINDS = ['teaching', 'note'] as const
export type DocKind = (typeof DOC_KINDS)[number]

export const DOC_LABEL: Record<DocKind, string> = {
  teaching: '教学文档',
  note: '笔记',
}

/**
 * 节点的文档集合。
 *
 * 现在只剩教学文档一份：笔记改成了「一节点多份独立文件」（见 NoteFile 与 node.notes），
 * 不再挤在这个 Record 里——两处各存一份内容必然会分家。
 */
export interface NodeDocs {
  teaching: string
}

export function emptyDocs(): NodeDocs {
  return { teaching: '' }
}

/**
 * 一份笔记：**一个独立文件**。
 *
 * id 是它的持久 uuid（节点宇宙里笔记节点的身份，见 learn/v4/registry）——改名不改 id，
 * 页签、画布坐标、agent 句柄都靠它稳住。name 既是列表里显示的名字，也是磁盘上的
 * 文件名（`{节点}.notes/{name}.md`）——两者必须一致：用户在界面上改的就是文件名本身，
 * 否则「改名」会变成一句空话。因此它的取值一律过 sanitizeSegment（见 learn/notes 的
 * uniqueNoteName），非法字符在**创建/改名那一刻**就被换掉，而不是等到落盘时才悄悄变形。
 */
export interface NoteFile {
  /** 持久 uuid（创建时分配，改名不变）；老数据在读盘那一刻补上
   *   （见 files/nodeFile 的 contentOfParts / files/parse 的 readNotes） */
  id: string
  /** 笔记名 = 文件名（不含扩展名） */
  name: string
  /** 正文内容 */
  content: string
  /** 笔记源码类型：'markdown' | 'text' | 'html' | 'typst'，缺省为 'markdown' */
  format?: NoteFormat
  /**
   * 笔记总结（可选，≤200 字）：给节点宇宙的笔记卡看的「这篇讲什么」。
   * 只在画布笔记卡右键菜单点「生成总结」时由内部一次性补全生成（不走导师对话）。
   */
  summary?: string
  createdAt: number
  updatedAt: number
}

export function isDocKind(v: unknown): v is DocKind {
  return v === 'teaching' || v === 'note'
}

/**
 * 一份超级文档：Agent 生成的**可交互 HTML 文档**，绑定在一个节点上。
 *
 * 与笔记（NoteFile）同构——一个节点可以有好几份——但它是完整的
 * HTML 而不是 Markdown：里面可以带 <style> 与 <script>。渲染走沙箱化的 iframe
 * （见 components/learn/SuperDocView），脚本**永远不会**跑在应用页面本身里；
 * 脚本里唯一对外的口子是 api.method.call(...)（见 learn/methods），
 * 它把调用转发回宿主执行目标级持久化的函数。
 *
 * id 是持久 uuid（节点宇宙里超级文档节点的身份，改名不变）；名字是显示与页签身份。
 * 只存在 state.json 里、不做磁盘镜像（笔记那种 {节点}.notes/*.md 的待遇）：
 * 它是给渲染器消费的交互件，不是要在文件管理器里直接打开的素材。
 */
export interface SuperDocFile {
  /** 持久 uuid（创建时分配）；老数据在读盘那一刻补上（见 files/nodeFile） */
  id: string
  name: string
  html: string
  createdAt: number
  updatedAt: number
}



/* ---------- 大纲（outline）：每个目标一份，交互页消费 ---------- */

/**
 * 大纲里的一条子目标。
 *
 * key 是标题的归一化形式（normalizeKey）：它与节点创建时的 key 是同一套口径，
  所以「大纲里计划的这个子目标」与「真的建出来的那个节点」靠 key 对上号——
 * 同一目标内 key 唯一（addNode 按它去重），标题一致就必然命中。
 */
export interface OutlineEntry {
  /** 归一化去重键（= normalizeKey(title)，由写入方自动生成，不由模型编） */
  key: string
  /** 子目标的标题（将来创建节点时就用它） */
  title: string
  /** 这个子目标学什么、为什么在这一层：导师规划时写给学习者看的一段话 */
  summary: string
}

/**
 * 一个目标的大纲。
 *
 * **它不是一份普通文档**：教学文档是 Markdown、源码与预览两种看法；大纲是结构化的
 * 计划（导语 + 子目标清单），页签里打开是一个交互页面——条目可以展开（展开的是
 * 那个子目标自己的大纲）、带着每个子目标的学习情况。落盘是每个节点一个
 * `{节点}.outline.json`（与教学文档 `{节点}.md` 一一配对，「创建节点时两份文件同时生成」）。
 *
 * **深度规矩（写进导师的指令，也写进这里）**：大纲只描述**直接子层级**，一层为止——
 * 爷爷知道儿子的存在，但不知道孙子的存在。孙辈出现在哪个大纲里，由子目标自己的
 * outline 负责；交互页展开子条目时读的正是那份 outline，逐层展开直到叶子。
 */
export interface OutlineDoc {
  /** 导语：这个目标本身是什么、路线怎么走（导师写的一两段话） */
  intro: string
  /** 直接子层级目标，顺序即学习顺序；只此一层（见上面的深度规矩） */
  children: OutlineEntry[]
  /**
   * 大纲导读（可选）：导师对**这份大纲本身**的讲解——这条线教什么、为什么这样分层排序、
   * 每层衔接什么。大纲可以没有导读（agent 生成大纲时顺便写；节点菜单的「生成大纲导读」单独补）；
   * 展示在只读的「大纲导读」页签里。
   */
  guide?: string
  updatedAt: number
}

/** 建节点时同步生成的那份空大纲：教学文档与大纲两个文件在这一刻同时成形 */
export function emptyOutline(): OutlineDoc {
  return { intro: '', children: [], updatedAt: 0 }
}



/**
 * 一条目标级持久化函数（method，见 learn/methods）。
 *
 * code 是一段**匿名 async 函数源码**（与 execute 的 body 同一种写法），
 * 第一个参数是 api（沙箱的整套 api），其余参数是调用方传的实参：
 *
 *     ((api, path, needle) => { ... return (await (await api.node.get(uuid)).content).teaching.includes(needle) })
 *
 * name 就是身份（同目标内唯一，create 同名覆盖）。它存在的意义是「复用」：
 * 超级文档的按钮调 api.method.call('函数名', 实参)，宿主编译执行并把结果送回去——
 * 函数体里照样能用 doc.read 那一整套，于是「查某文档有多少个句号」这类活
 * 写一次，任何一份超级文档都能调。
 */
export interface MethodEntry {
  name: string
  code: string
  createdAt: number
  updatedAt: number
}

/** 目标 id → 函数清单。跟着 state.json 一起落盘（与 minds 同一种归档方式） */
export type MethodStore = Record<string, MethodEntry[]>

/**
 * 「了解」/「注解」：不建节点，只在正文某处挂一段释义或学习者自己的批注。
 *
 * 存在节点数据里而不是正文里，是为了不往 Markdown 源文插入任何语法——
 * 否则注解词若位于粗体/斜体内部，插入的链接会顶开强调定界符，
 * 导致 `**` 退化成字面量（见 MarkdownView 的渲染期注解）。
 */

/**
 * 注解来源：
 * - understand：选中后点「了解」，由 AI 生成的一两句短释义，只读
 * - note：选中后点「注解」，用户自己写的批注，支持 Markdown，可修改/删除
 *   （kind 的取值 'note' 是历史命名，界面上叫「注解」，与笔记文档是两回事）
 * 两者共用同一套悬停浮层；用户批注的浮层带操作按钮，因此是可交互的。
 */
export type AnnotationKind = 'understand' | 'note'

/**
 * 注解文字的显示样式：让用户给自己标记过的文字加视觉区分。
 *
 * 颜色只存调色板的 key（如 'seal'），渲染时映射成主题变量——
 * 这样深色模式自动适配，也避免把任意 CSS 写进数据。
 */
export interface AnnotationStyle {
  /** 前景色（调色板 key） */
  fg?: string
  /** 背景色（调色板 key，渲染为低透明度底色） */
  bg?: string
  underline?: boolean
  strike?: boolean
  bold?: boolean
  italic?: boolean
}

export interface AnnotationRect {
  /** 页面内百分比坐标（0–100），与缩放无关 */
  left: number
  top: number
  width: number
  height: number
}

/**
 * 「了解」追问的一轮对话：用户问、AI 答，按时间顺序存。
 *
 * 首次释义不进 thread（它就是注解的 body）；thread 只记后续追问，
 * 因此悬停 tip 上的「N 条追问」数的就是 user 轮次。
 */
export interface AnnotationTurn {
  role: 'user' | 'assistant'
  content: string
  at: number
}

/**
 * 一条标注到底钉在正文的哪一段。
 *
 * 这是标注的**位置身份**，不是显示用的词条：
 * - 文档 / 网页：选区发生时量出的精确区间 + 原文引文；正文重排、改渲染都不影响。
 * - PDF：页码 + 页面百分比矩形，本来就是精确坐标。
 * - term：旧数据兼容；以及「了解」条目要标全文所有出现处的场景。
 *
 * 新数据一律写 doc / web / pdf anchor；`term` anchor 只出现在旧数据和
 * 无 occurrence 的「了解」上。渲染、删除、修改都不能再拿 `term` 当身份。
 */
export type AnnotationAnchor =
  | {
      type: 'doc'
      /** 左闭右开。doc 是 Markdown 源文偏移 */
      start: number
      end: number
      /** 选区当时的原文，用来校验锚点是否仍然对得上 */
      quote: string
      /** 前后各一小段上下文，正文变动后用来重新锚定 */
      prefix?: string
      suffix?: string
    }
  | {
      type: 'web'
      /** 左闭右开。web 是页面文字流偏移 */
      start: number
      end: number
      quote: string
      prefix?: string
      suffix?: string
    }
  | {
      type: 'pdf'
      pageNum: number
      rects: AnnotationRect[]
    }
  | {
      type: 'term'
      term: string
      occurrence?: number
    }

export interface Annotation {
  /** 稳定 id：一条标注的身份。旧数据可以没有，读取时用 legacy key 兜底 */
  id?: string
  /** 被注解的词 */
  term: string
  /** 悬停显示的释义，可含 Markdown 与 LaTeX */
  body: string
  /** 省略视为 understand（兼容旧数据） */
  kind?: AnnotationKind
  /**
   * 「了解」的追问记录（持久化在注解上，换机器 / 重开文档都还在）。
   * 只有 kind === 'understand' 会用到；首次释义仍是 body，这里只存追问往返。
   */
  thread?: AnnotationTurn[]
  /** 文字样式（可选） */
  style?: AnnotationStyle
  /** 落在 PDF 第几页（1 起）；文档 / 网页标注没有这一项 */
  pageNum?: number
  /** PDF 上的高亮矩形（页面百分比）；文档 / 网页标注没有这一项 */
  rects?: AnnotationRect[]
  createdAt?: number
  /**
   * 词条是正文里第几次出现（从 0 起）。省略 = 第一次（兼容旧数据）。
   *
   * 新数据不再依赖它定位：位置由 `anchor` 决定。它只留给旧数据兼容，
   * 以及没有 anchor 的「了解」全文条目。
   */
  occurrence?: number
  /**
   * 精确位置。旧数据没有这个字段，读取时由 `annotationAnchorOf` 按
   * pageNum/rects、occurrence、term 推断；新写入一律带 anchor。
   */
  anchor?: AnnotationAnchor
}

/**
 * 教学文档中的随文便签（Notepad）。
 *
 * 数据完全记录在节点上（node.notepads），绝不污染或篡改教学文档原文（node.docs.teaching）。
 */
export interface DocNotepadItem {
  id: string
  content: string
  /** 对应插入在正文第几个渲染块之后（-1 表示最顶部，0 表示第 0 个块之后，依此类推） */
  blockIndex: number
  createdAt: number
  updatedAt: number
  /** 展示形态：block=独占一个块位（缺省，老数据零迁移）；inline=浮动在锚定块内部，正文环绕 */
  mode?: 'block' | 'inline'
  /** inline 形态的浮动侧（缺省 left） */
  float?: 'left' | 'right'
  /** inline 形态的卡片宽度（px；拖拽调节，松手落盘） */
  width?: number
}

/**
 * AIQA 问答块中的一条对话消息。
 */
export interface AiqaChatMessage {
  role: 'user' | 'assistant'
  content: string
  createdAt?: number
}

/**
 * AIQA 问答块的对话会话状态。
 *
 * 持久化在 `v4/viewTypes` 的 KnowledgeNode.aiqaChats 视图字段上，数据完全独立于文档正文（不写入文档源码）。
 */
export interface AiqaChatSession {
  id: string
  messages: AiqaChatMessage[]
  updatedAt: number
}

export interface LearningGoal {
  id: string
  title: string
  /**
   * @deprecated 旧数据的只读兼容字段。目标 = 工作区，不再绑定任何根节点/首页文档；
   * 新目标固定写 null，业务判断一律按 `goalId`，不要再用它当默认入口。
   */
  rootNodeId: string | null
  question: string
  createdAt: number
  updatedAt: number
}

export const MASTERY_LABEL: Record<MasteryStatus, string> = {
  learning: '学习中',
  mastered: '已掌握',
}






