/**
 * 结构化教学组件围栏 (```component) 类型定义
 */

/** 组件插槽 / 字段节点 */
export interface ComponentSlotNode {
  /** 节点标签名（div / p / span 等） */
  tag: string
  /** 插槽名（如 #title -> title, #describe -> describe） */
  slotName: string
  /** 节点上携带的键值属性（如 type="warn" label="STAGE 01"） */
  attrs: Record<string, string>
  /** 文本或子内容（保留轻量内联 HTML 与 Markdown，由渲染器再加工） */
  content: string
  /** 是否由 #slot 显式声明；普通 HTML 子标签（ul/li/strong 等）为 false */
  explicitSlot?: boolean
}

/** 顶层组件节点 */
export interface ComponentNode {
  /** 组件标签名（如 Notice / Compare / Steps 等） */
  tag: string
  /** 顶层组件属性（如 type="warn" ratio="3:2"） */
  attrs: Record<string, string>
  /** 命名插槽字典（按 slotName 索引的列表，支持重复 slot 如多个 #step / #item） */
  slots: Record<string, ComponentSlotNode[]>
  /** 顺序子节点列表（保持书写顺序） */
  children: ComponentSlotNode[]
  /** 未分配插槽的直接内容 */
  rawText: string
  /**
   * 开标签与闭标签之间的原始源码（保留换行与 `<` 等字符）。
   * 内置视觉组件（Plot / Chart / AIQA / Videos / Quote / Pisc）用它当 payload，
   * 避免解析器把 JSON、Mermaid 或代码里的尖括号当成子标签。
   */
  rawContent?: string
}

/** 渲染上下文工具接口 */
export interface ComponentRenderCtx {
  escape: (text: string) => string
  renderInline?: (text: string) => string
  /** 当前组件声明为 Markdown 的字段名（属性名 / 插槽名 / 正文别名）；未声明的文本一律按纯文本处理 */
  markdown?: ReadonlySet<string>
  /** 当前组件声明为数学公式的字段名；与 Markdown 分开，避免 LaTeX 下划线被当成强调 */
  math?: ReadonlySet<string>
}

export const COMPONENT_LANG = 'component'
