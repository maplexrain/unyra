/**
 * Document layout recipe component registry (Document Component Registry)
 *
 * 15 built-in: 9 publishing-grade layout recipes + 6 visual components migrated from the original
 * Markdown fences (Plot / Chart / AIQA / Videos / Quote / Pisc). Visual component bodies keep the
 * original fence source; rendering goes to componentBlock/fenceRenderers, sharing one implementation
 * with ```plot / ```mermaid entries.
 *
 * There are also external TSX components in the user dir (`users/<uid>/doc-design/*.tsx`). External
 * components are no longer stored in localStorage: register / update = create or rewrite an external
 * TSX file, the loader compiles dynamically, and it hot-updates after save. Provided:
 * 1. listDocumentComponents: concise list (for api.design.component.list)
 * 2. getDocumentComponent: full signature (for api.design.component.get / the renderer)
 * 3. register / update / delete: manage external TSX files
 */
import {
  deleteExternalModuleFile,
  externalModuleFileName,
  getExternalModule,
  listExternalModules,
  subscribeExternalModules,
  writeExternalModuleFile,
  type ExternalDocComponentDef,
} from '../externalModules'
import { docComponentTemplate, externalModuleSeed } from '../externalModules/templates'
import { getPluginDocumentComponent } from './pluginComponents'
import type { BuiltinVisualKind } from './fenceRenderers'
import { t } from '../../i18n'

export interface ComponentSlotMeta {
  name: string
  description: string
  required?: boolean
}

export interface ComponentAttrMeta {
  name: string
  description: string
  type?: string
  default?: string
}

export interface DocumentComponentDef {
  id: string
  tag: string
  name: string
  description: string
  category: 'callout' | 'layout' | 'formula' | 'timeline' | 'data' | 'quiz' | 'custom'
  source: 'builtin' | 'external' | 'plugin'
  slots?: ComponentSlotMeta[]
  attrs?: ComponentAttrMeta[]
  /**
   * Explicitly declare which fields (property names / slot names / body aliases) have text parseable
   * as Markdown. Undeclared fields are treated as plain text — underscores in titles, LaTeX in
   * formulas are not mistaken for emphasis.
   */
  markdown?: string[]
  /** Explicitly declare which fields render as math formulas (separate from Markdown; `_` in LaTeX is not treated as italic) */
  math?: string[]
  example: string
  /** External component: the React component actually rendered */
  component?: ExternalDocComponentDef['component']
  /** The TSX file holding the external component (relative to the current user dir); built-in components have none */
  file?: string
  /**
   * The original fence type corresponding to a built-in visual component (plot / mermaid / aiqa /
   * videos / quote / pisc). When present, rendering goes to fenceRenderers and the body writes the
   * original fence source directly.
   */
  builtinFence?: BuiltinVisualKind
  /** Body format description for the visual component (tells the agent what to write in the tag body) */
  payload?: string
  createdAt?: number
  updatedAt?: number
}

/** 9 built-in publishing-grade layout recipe components */
export const BUILTIN_DOC_COMPONENTS: DocumentComponentDef[] = [
  {
    id: 'notice',
    tag: 'Notice',
    name: '带眉标的提示框',
    description: '核心结论 / 易错警示 / 思考锚点（支持 warn|seal|ok|sky 语义色）',
    category: 'callout',
    source: 'builtin',
    markdown: ['title', 'describe'],
    attrs: [
      { name: 'type', description: '色系：warn(警示/易错) | seal(强调/核心) | ok(正确/定理) | sky(说明/思考)', default: 'seal' },
      { name: 'title', description: '顶部眉标标题（亦可用 #title 插槽传递）' },
    ],
    slots: [
      { name: 'title', description: '顶部状态圆点右侧的眉标标题' },
      { name: 'describe', description: '卡片正文说明（支持内联 Markdown 与 LaTeX 公式）' },
    ],
    example: `<Notice type="warn">
  <div #title>易错陷阱 · 边界条件</div>
  <div #describe>当分母趋近于 0 时，**不能直接代入求值**，必须先通过因式分解消去零因子。</div>
</Notice>`,
  },
  {
    id: 'compare',
    tag: 'Compare',
    name: '双栏概念交锋 / 正误辨析',
    description: '左右双栏网格对比，直观辨析常见直觉误区与严谨定义',
    category: 'layout',
    source: 'builtin',
    markdown: ['left', 'right', 'content'],
    slots: [
      { name: 'left', description: '左栏卡片（属性支持 title, badge, type；也可嵌套 #title / #content）' },
      { name: 'right', description: '右栏卡片（属性支持 title, badge, type；也可嵌套 #title / #content）' },
    ],
    example: `<Compare>
  <div #left title="直觉误区" badge="常见错误" type="warn">认为导数等于 0 的点一定是极值点。</div>
  <div #right title="严格定义" badge="正确认知" type="ok">驻点只是极值点的候选人，需检验两侧是否变号。</div>
</Compare>`,
  },
  {
    id: 'formula',
    tag: 'Formula',
    name: '定理 / 核心公式解剖卡',
    description: '上半部居中大号公式表达式，下半部多栏拆解每项物理/数学含义',
    category: 'formula',
    source: 'builtin',
    markdown: ['item'],
    math: ['expr'],
    attrs: [
      { name: 'title', description: '公式或定理名称' },
      { name: 'expr', description: '核心数学表达式' },
    ],
    slots: [
      { name: 'title', description: '公式名称' },
      { name: 'expr', description: '核心表达式' },
      { name: 'item', description: '拆解项（属性 name 表示项名称，tone 表示强调色）' },
    ],
    example: `<Formula title="贝叶斯定理" expr="P(A|B) = [ P(B|A) · P(A) ] / P(B)">
  <div #item name="P(A|B) 后验概率" tone="seal">看到新证据 B 后对事件 A 发生概率的修正认知。</div>
  <div #item name="P(B|A) 似然度">假定 A 成立前提下观察到现象 B 的可能性。</div>
  <div #item name="P(A) 先验概率">在未见新证据前对 A 的历史初始判断。</div>
</Formula>`,
  },
  {
    id: 'steps',
    tag: 'Steps',
    name: '带贯穿引导线的步骤轴',
    description: '纵向推导过程 / 解题 SOP / 演进阶段，序号圆圈压在线上',
    category: 'timeline',
    source: 'builtin',
    markdown: ['step'],
    slots: [
      { name: 'step', description: '步骤项（属性 title 为步骤标题，num 为序号）' },
    ],
    example: `<Steps>
  <div #step title="定位系统边界与研究对象">明确把哪个物体隔离出来，圈出所有受力来源。</div>
  <div #step title="建立正交坐标系并正交分解">沿加速度方向建立 x 轴并投影受力。</div>
  <div #step title="联立平衡方程或牛二定律求解">分别列出 ΣFx = ma 与 ΣFy = 0 求解。</div>
</Steps>`,
  },
  {
    id: 'pipeline',
    tag: 'Pipeline',
    name: '横向机制推导链',
    description: '横向机制推导流与状态机转化序列，卡片之间带推进箭头',
    category: 'timeline',
    source: 'builtin',
    markdown: ['stage'],
    slots: [
      { name: 'stage', description: '阶段卡片（属性 label 为阶段标号，title 为标题，tone 为状态色）' },
    ],
    example: `<Pipeline>
  <div #stage label="STAGE 01" title="源码输入">字符流读入内存</div>
  <div #stage label="STAGE 02" title="词法与语法分析" tone="seal">生成抽象语法树 AST</div>
  <div #stage label="STAGE 03" title="目标代码生成" tone="ok">输出机器指令序列</div>
</Pipeline>`,
  },
  {
    id: 'stat',
    tag: 'Stat',
    name: '关键指标 / 参数看板',
    description: '顶栏分类标签，中间大号 tabular-nums 数据，底栏一句话解读',
    category: 'data',
    source: 'builtin',
    markdown: ['item'],
    slots: [
      { name: 'item', description: '指标卡片（属性 label 为分类名称，value 为数值，tone 为强调色）' },
    ],
    example: `<Stat>
  <div #item label="时间复杂度（平均）" value="O(n log n)" tone="seal">分治递归的最优平衡点</div>
  <div #item label="最坏退化情况" value="O(n²)" tone="warn">基准值每次选到极值</div>
  <div #item label="原地空间开销" value="O(log n)" tone="ok">仅消耗递归调用栈深度</div>
</Stat>`,
  },
  {
    id: 'concept',
    tag: 'Concept',
    name: '词典式术语名片',
    description: '词条名 + 英文对照 + 领域标签 + 一句话本质定义',
    category: 'callout',
    source: 'builtin',
    markdown: ['describe'],
    slots: [
      { name: 'term', description: '概念词条名' },
      { name: 'en', description: '英文对照或外文原名' },
      { name: 'tag', description: '所属学科或领域徽章' },
      { name: 'describe', description: '本质定义与核心特征阐述' },
    ],
    example: `<Concept>
  <div #term>熵增定律</div>
  <div #en>Law of Increasing Entropy · ΔS ≥ 0</div>
  <div #tag>热力学第二定律</div>
  <div #describe>在孤立系统中，热量总是自发地从高温流向低温，系统的微观无序度永远不会自发减少。</div>
</Concept>`,
  },
  {
    id: 'breakdown',
    tag: 'Breakdown',
    name: '分段式构成条',
    description: '比例拆解 / 时间分配 / 内存布局（彩色拼接进度条 + 底部图例）',
    category: 'data',
    source: 'builtin',
    markdown: [],
    attrs: [
      { name: 'title', description: '构成条标题' },
      { name: 'total', description: '总量标注文案，如「总计 100%」' },
    ],
    slots: [
      { name: 'item', description: '构成项（属性 label 为分类名，value 为百分比，tone 为色调）' },
    ],
    example: `<Breakdown title="训练显存占用构成" total="总计 100%">
  <div #item label="优化器状态" value="55%" tone="seal"></div>
  <div #item label="激活值缓存" value="25%" tone="ok"></div>
  <div #item label="模型权重" value="20%" tone="warn"></div>
</Breakdown>`,
  },
  {
    id: 'quiz',
    tag: 'Quiz',
    name: '随堂微测 / 自检折叠卡',
    description: '上方设问，下方带可交互点击展开的思路与答案解析',
    category: 'quiz',
    source: 'builtin',
    markdown: ['question', 'answer'],
    slots: [
      { name: 'title', description: '小测标题（默认「快问快答 · 概念自检」）' },
      { name: 'question', description: '设问题目正文' },
      { name: 'answer', description: '答案与推导思路揭晓' },
    ],
    example: `<Quiz>
  <div #title>快问快答 · 概念自检</div>
  <div #question>如果将单摆的摆球质量增加一倍，其固有周期 $T$ 会如何变化？</div>
  <div #answer>保持不变。周期 $T = 2\\pi\\sqrt{L/g}$ 仅由摆长与重力加速度决定，与摆球质量无关。</div>
</Quiz>`,
  },
  /* ---------- 6 built-in visual components migrated from the original Markdown fences ---------- */
  {
    id: 'plot',
    tag: 'Plot',
    name: '函数图像',
    description:
      '函数、参数曲线、极坐标、散点、向量与隐函数的矢量图。标签体用 #插槽声明坐标轴、曲线与标注；' +
      '旧文档里直接写 JSON 的写法仍然兼容。乘号写 *，开方写 sqrt(x)，表达式不要包 $。' +
      '可用函数：sin / cos / tan / asin / acos / atan / exp / log / ln / log10 / sqrt / nthRoot / abs / floor / ceil / round / sign / min / max；常量 pi、e。',
    category: 'data',
    source: 'builtin',
    builtinFence: 'plot',
    payload:
      '标签体只写 #插槽：可选 #title、#xAxis、#yAxis、多条 #fn / #parametric / #polar / #points / #vector / #implicit、多条 #annotation。' +
      '曲线标签的正文写表达式（参数曲线也可用 x/y 属性）；不要包 ```plot 围栏，不要写整段 JSON。' +
      '表达式用 sin(x)、cos(x)、sqrt(x) 这类函数写法，不要写 LaTeX（不要写 \\sin、\\frac）。',
    attrs: [
      { name: 'title', description: '可选；图标题（也可写 #title 插槽）' },
      { name: 'height', description: '可选；图像高度（px）' },
      { name: 'width', description: '可选；图像宽度（px）' },
      { name: 'grid', description: '可选；true/false 是否显示网格' },
      { name: 'disableZoom', description: '可选；true/false 是否禁用缩放' },
      { name: 'xDomain', description: '可选；没有 #xAxis 时直接写 x 轴范围，如 "-5,5"' },
      { name: 'yDomain', description: '可选；没有 #yAxis 时直接写 y 轴范围，如 "-1,10"' },
    ],
    slots: [
      { name: 'title', description: '图标题；正文写标题文字' },
      { name: 'xAxis', description: 'x 轴；attrs: domain="[min,max]" label="x" type="linear|log" invert position' },
      { name: 'yAxis', description: 'y 轴；attrs: domain="[min,max]" label="y" type="linear|log" invert position' },
      {
        name: 'fn',
        description:
          '函数曲线；正文写表达式（如 x^2）。attrs: color、range="[a,b]"、nSamples、derivative="2*x"、derivativeAt="1"、graphType',
      },
      {
        name: 'parametric',
        description:
          '参数曲线；attrs: x="cos(t)" y="sin(t)"（也可在正文写 x=…; y=…）、range="[a,b]"、color、graphType',
      },
      { name: 'polar', description: '极坐标曲线；正文写 r 表达式，或 attrs.r="1+cos(theta)"；attrs: range、color、graphType' },
      { name: 'points', description: '散点；attrs.points="1,1;2,4;3,9"（或正文写点列）、color、graphType' },
      { name: 'vector', description: '向量；attrs.vector="1,2" offset="0,0"、color、graphType' },
      { name: 'implicit', description: '隐函数；正文写方程（如 x^2+y^2=1），或 attrs.expr；attrs: color、graphType' },
      { name: 'curve', description: '通用曲线插槽：用 attrs.type 选 fn/parametric/polar/points/vector/implicit' },
      { name: 'annotation', description: '图上的文字标注；attrs.x、attrs.y，正文写标注文字' },
    ],
    example: `<Plot title="正弦曲线与切线" height="360">
  <div #xAxis domain="-6.28,6.28" label="x"></div>
  <div #yAxis domain="-2,2" label="y"></div>
  <div #fn derivative="cos(x)" derivativeAt="0">sin(x)</div>
  <div #annotation x="1.57" y="1">峰值 (pi/2, 1)</div>
</Plot>`,
  },
  {
    id: 'chart',
    tag: 'Chart',
    name: '图表',
    description: 'Mermaid 矢量图：flowchart / sequenceDiagram / stateDiagram-v2 / classDiagram / erDiagram / gantt / pie。',
    category: 'data',
    source: 'builtin',
    builtinFence: 'mermaid',
    payload: '标签体直接写 Mermaid 源码；不要包 ```mermaid 围栏。单图 ≤8 节点，竖排 TD 不超过 6 节。',
    example: `<Chart>
flowchart LR
  A[输入] --> B[处理]
  B --> C[输出]
</Chart>`,
  },
  {
    id: 'aiqa',
    tag: 'AIQA',
    name: 'AI 问答考察',
    description: '随文 AI 考察卡：固定开场问题 + 考官 system 设定，学习者在卡片里追问。',
    category: 'quiz',
    source: 'builtin',
    builtinFence: 'aiqa',
    payload: '标签体写两行：`- system: 考官角色、考察目标与引导策略`，`- question: 卡片首行的固定问题`。',
    example: `<AIQA>
- system: 你是经验丰富的计算机体系结构老师，依次考察虚拟地址转换、TLB 命中率与缺页中断，范围仅限内存管理核心概念。
- question: 请简单叙述从虚拟地址到物理地址的转换过程。
</AIQA>`,
  },
  {
    id: 'videos',
    tag: 'Videos',
    name: '视频选集链路',
    description: '把视频节点的选集范围嵌进文档；点击条目跳到对应视频章节。',
    category: 'data',
    source: 'builtin',
    builtinFence: 'videos',
    payload: '标签体两行：第一行视频节点 UUID（可用 {{uuid}} 模板）；第二行选集范围（如 1-20, 23, 29-30 或 all）。',
    example: `<Videos>
{{videoNodeUUID}}
1-20, 23, 29-30
</Videos>`,
  },
  {
    id: 'quote',
    tag: 'Quote',
    name: '原文引用',
    description: '引用本地文件的指定行段并做行列高亮 / 批注；说明文字与引用指令可混排。',
    category: 'callout',
    source: 'builtin',
    builtinFence: 'quote',
    payload:
      '标签体写说明文字与引用行：`@文件路径(行范围){ mark(r1:c1, r2:c2) / comment(r, 注解) }`；' +
      '非 @ 行按普通说明显示，行号从 1 开始闭区间。',
    example: `<Quote>
这段代码的关键在状态更新顺序：
@E:/demo/index.html(10-34){
  mark(15:5, 16:7)
  comment(22, 先读后写会覆盖旧值)
}
</Quote>`,
  },
  {
    id: 'pisc',
    tag: 'Pisc',
    name: '参数化可交互仿真',
    description: 'Canvas 上运行一段受限 JS 的参数化仿真卡；适合物理 / 算法 / 数学的“调参看变化”。',
    category: 'data',
    source: 'builtin',
    builtinFence: 'pisc',
    payload:
      '标签体直接写 JS，函数体只使用注入的 `card`（640x360 Canvas）；禁止 window/document/网络/本地存储，' +
      '禁止 emoji；用 card.addEventListener 监听 pointer/click；返回清理函数或 card.onDestroy。',
    attrs: [
      { name: 'title', description: '可选标题，显示在卡片顶部' },
    ],
    example: `<Pisc title="简谐振动">
const ctx = card.getContext('2d')
let t = 0
function frame() {
  ctx.clearRect(0, 0, card.width, card.height)
  ctx.beginPath()
  ctx.arc(card.width / 2, card.height / 2, 60 + 40 * Math.sin(t), 0, Math.PI * 2)
  ctx.fillStyle = card.isDark ? '#e8e3da' : '#2f2a24'
  ctx.fill()
  t += 0.02
  requestAnimationFrame(frame)
}
frame()
</Pisc>`,
  },
]

/* ---------- External TSX components: dynamically loaded from doc-design/ ---------- */

type Listener = () => void

function notify(): void {
  for (const fn of listeners) {
    try {
      fn()
    } catch {}
  }
}

const listeners = new Set<Listener>()
subscribeExternalModules(notify)

/** Subscribe to recipe component change events (built-in do not change; fired after external file save / delete) */
export function onDocumentComponentsChange(cb: Listener): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

function toDocumentComponent(record: {
  id: string
  file: string
  loadedAt: number
  def: Record<string, unknown>
}): DocumentComponentDef {
  const raw = record.def as unknown as ExternalDocComponentDef
  const category = raw.category as DocumentComponentDef['category'] | undefined
  return {
    id: record.id,
    tag: String(raw.tag ?? record.id),
    name: String(raw.name ?? raw.tag ?? record.id),
    description: String(raw.description ?? '外部注册教学组件'),
    category: category && ['callout', 'layout', 'formula', 'timeline', 'data', 'quiz', 'custom'].includes(category)
      ? category
      : 'custom',
    source: 'external',
    slots: (raw.slots ?? []) as ComponentSlotMeta[],
    attrs: (raw.attrs ?? []) as ComponentAttrMeta[],
    ...(Array.isArray(raw.markdown) ? { markdown: raw.markdown.map(String) } : { markdown: ['describe'] }),
    ...(Array.isArray(raw.math) ? { math: raw.math.map(String) } : {}),
    example: String(raw.example ?? `<${String(raw.tag ?? record.id)}>\n  <div #describe>外部组件内容</div>\n</${String(raw.tag ?? record.id)}>`),
    component: typeof raw.component === 'function' ? raw.component : undefined,
    file: record.file,
    createdAt: record.loadedAt,
    updatedAt: record.loadedAt,
  }
}

function externalDocumentComponents(): DocumentComponentDef[] {
  return listExternalModules('doc-component').map(toDocumentComponent)
}

/** Query every registered document component (built-in + external TSX) */
export type ListedDocumentComponent = Omit<DocumentComponentDef, 'source'> & {
  source: 'builtin' | 'external'
}

export function listDocumentComponents(opts: {
  source?: 'builtin' | 'external'
  query?: string
} = {}): ListedDocumentComponent[] {
  const custom = externalDocumentComponents()
  let all: DocumentComponentDef[] = []

  if (opts.source === 'builtin') {
    all = [...BUILTIN_DOC_COMPONENTS]
  } else if (opts.source === 'external') {
    all = [...custom]
  } else {
    all = [...BUILTIN_DOC_COMPONENTS, ...custom]
  }

  if (opts.query?.trim()) {
    const q = opts.query.trim().toLowerCase()
    return all.filter(
      (c) =>
        c.id.toLowerCase().includes(q) ||
        c.tag.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q),
    ) as ListedDocumentComponent[]
  }

  return all as ListedDocumentComponent[]
}

/** Tag mapping for legacy spellings / semantic aliases (used to look up signatures and Markdown declarations) */
const DOC_TAG_ALIASES: Record<string, string> = {
  callout: 'notice',
  alert: 'notice',
  tip: 'notice',
  duel: 'compare',
  diff: 'compare',
  split: 'compare',
  anatomy: 'formula',
  theorem: 'formula',
  timeline: 'steps',
  procedure: 'steps',
  sop: 'steps',
  chain: 'pipeline',
  flow: 'pipeline',
  dashboard: 'stat',
  metrics: 'stat',
  indicator: 'stat',
  term: 'concept',
  segments: 'breakdown',
  progress: 'breakdown',
  check: 'quiz',
  question: 'quiz',
}

/** Look up a specific component (by id or tag, case-insensitive); legacy tag aliases supported */
export function getDocumentComponent(idOrTag: string): DocumentComponentDef | undefined {
  if (!idOrTag) return undefined
  const target = idOrTag.trim().toLowerCase()
  const all = listDocumentComponents()
  return (
    all.find((c) => c.id.toLowerCase() === target || c.tag.toLowerCase() === target) ??
    all.find((c) => c.id === DOC_TAG_ALIASES[target]) ??
    getPluginDocumentComponent(idOrTag)
  )
}

export interface RegisterDocumentComponentInput {
  id?: string
  tag: string
  name: string
  description: string
  category?: DocumentComponentDef['category']
  slots?: ComponentSlotMeta[]
  attrs?: ComponentAttrMeta[]
  markdown?: string[]
  math?: string[]
  example?: string
  /** Provide the full TSX source directly (external components take the file as source; if given, the template generated from other fields above is ignored) */
  source?: string
}

/** Register / overwrite an external document component: write doc-design/<kind>--<id>.tsx, then hot-update */
export async function registerDocumentComponent(
  def: RegisterDocumentComponentInput,
): Promise<{ ok: boolean; component?: DocumentComponentDef; file?: string; error?: string }> {
  const tag = def.tag.trim()
  if (!tag) return { ok: false, error: '组件标签 tag 不能为空' }
  const id = (def.id?.trim() || tag.toLowerCase()).replace(/[^a-zA-Z0-9_-]/g, '_')

  if (BUILTIN_DOC_COMPONENTS.some((b) => b.id === id || b.tag.toLowerCase() === tag.toLowerCase())) {
    return { ok: false, error: `不能覆盖内置组件: ${id}` }
  }

  const existing = getDocumentComponent(id)
  const merged = {
    id,
    tag,
    name: def.name.trim() || tag,
    description: def.description.trim() || '外部注册教学组件',
    category: def.category || 'custom',
    slots: def.slots ?? existing?.slots,
    attrs: def.attrs || existing?.attrs || [],
    markdown: def.markdown ?? existing?.markdown,
    math: def.math ?? existing?.math,
    example: def.example?.trim() || existing?.example,
  }

  const source = def.source ?? docComponentTemplate(merged)
  const fileName = externalModuleFileName('doc-component', id)
  const written = await writeExternalModuleFile(fileName, source)
  if (!written.ok) return { ok: false, error: written.error, file: written.file }

  const record = listExternalModules('doc-component').find((r) => r.id === id)
  const component = record ? toDocumentComponent(record) : undefined
  return { ok: true, component, file: written.file }
}

export interface UpdateDocumentComponentPatch extends Partial<Omit<DocumentComponentDef, 'id' | 'source' | 'createdAt' | 'file' | 'component'>> {
  /** Replace the external TSX source directly; omitted regenerates the template from metadata (custom components are lost) */
  source?: string
}

/** Update an external document component. The TSX file is the source: a custom component must pass source. */
export async function updateDocumentComponent(
  id: string,
  patch: UpdateDocumentComponentPatch,
): Promise<{ ok: boolean; component?: DocumentComponentDef; file?: string; error?: string }> {
  if (!id) return { ok: false, error: '缺少组件 id' }
  if (BUILTIN_DOC_COMPONENTS.some((b) => b.id === id)) {
    return { ok: false, error: '内置组件不允许直接修改' }
  }

  const current = getDocumentComponent(id)
  if (!current || current.source !== 'external') {
    return { ok: false, error: `未找到外部组件: ${id}` }
  }
  if (!patch.source && current.component) {
    return { ok: false, error: '这个组件使用 React component，更新请直接传 source（TSX 源码）' }
  }

  const merged = {
    id: current.id,
    tag: patch.tag ?? current.tag,
    name: patch.name ?? current.name,
    description: patch.description ?? current.description,
    category: patch.category ?? current.category,
    slots: patch.slots ?? current.slots ?? [],
    attrs: patch.attrs ?? current.attrs ?? [],
    markdown: patch.markdown ?? current.markdown,
    math: patch.math ?? current.math,
    example: patch.example ?? current.example,
  }
  const source = patch.source ?? docComponentTemplate(merged)
  const fileName = externalModuleFileName('doc-component', current.id)
  const written = await writeExternalModuleFile(fileName, source)
  if (!written.ok) return { ok: false, error: written.error, file: written.file }

  const record = listExternalModules('doc-component').find((r) => r.id === current.id)
  return { ok: true, component: record ? toDocumentComponent(record) : undefined, file: written.file }
}

/** Delete an external document component: remove the corresponding TSX file under doc-design/ */
export async function deleteDocumentComponent(id: string): Promise<{ ok: boolean; error?: string }> {
  if (!id) return { ok: false, error: '缺少组件 id' }
  if (BUILTIN_DOC_COMPONENTS.some((b) => b.id === id)) {
    return { ok: false, error: '内置组件不允许删除' }
  }
  const record = getExternalModule('doc-component', id)
  if (!record) return { ok: false, error: `未找到外部组件: ${id}` }
  return deleteExternalModuleFile(record.fileName)
}

/**
 * Create a new external component TSX file with a full template.
 *
 * The settings panel's 'New' no longer opens a form: here a unique id / tag is generated and a
 * runnable TSX template is written; the caller opens it in the in-app file tab to edit after getting
 * the file. The loader hot-updates after the file is saved.
 */
export async function createDocumentComponentFile(): Promise<{
  ok: boolean
  component?: DocumentComponentDef
  file?: string
  error?: string
}> {
  const seed = externalModuleSeed('custom')
  const suffix = seed.replace(/^custom-/, '').replace(/-/g, '').toUpperCase()
  return registerDocumentComponent({
    id: seed,
    tag: `Custom${suffix}`,
    name: t('未命名文档组件'),
    description: t('直接编辑这个 TSX 文件里的 tag / name / description / component；保存后自动热更新。'),
  })
}
