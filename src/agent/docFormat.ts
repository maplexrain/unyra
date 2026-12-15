import type { ConversationMessage } from './types'
import { t } from '../i18n'

/**
 * Document format strategy: three modes for "how to lay out, what to write with" the
 * teaching document.
 *
 * **Same mechanism as the tutor persona** (see the note at the top of agent/persona): it does
 * not enter the system prompt; it enters context as one hidden user message. The reason is
 * the same as for the persona:
 *
 * 1. **Prefix cache**: the system prompt is the segment at the very front of context.
 *    Writing the format in means every format switch differs from the first token,
 *    invalidating the whole server cache — yet the format is precisely something switched
 *    mid-chat (this piece wants plain Markdown, the next a richly laid-out handout).
 * 2. **No history resend**: when the format changes, just add one line at the switch moment
 *    "from now on use this format"; no prior conversation needs retelling.
 *
 * The fixed typography guide in the system prompt (SHARED_TYPOGRAPHY_GUIDE, wrapped into
 * `<content_layout>` at runtime) is fixed and immutable — so the "plain Markdown / plain
 * HTML" override states especially rely on the instructions here bending the rule back in
 * context: the instruction explicitly states "override the system prompt's typography
 * guide".
 *
 * The cost is the same as for the persona: "when to add this line" needs a rule (see
 * needsDocFormatAnnounce) — once per conversation, and re-added after compaction.
 */

/** Format id. Built-in hybrid | markdown | html; custom extensions supported */
export type DocFormatId = string

export interface DocFormat {
  id: DocFormatId
  /** Name in the list: hybrid (Markdown-first) / plain Markdown / plain HTML */
  label: string
  /** Short name: for button hints and tight spaces */
  short: string
  /** One-line description (subtitle in the secondary menu) */
  desc: string
  /** The whole instruction segment entering context (self-contained: the model sees no other explanation) */
  instruction: string
  /** Whether it is a user-defined format strategy */
  isCustom?: boolean
}

/**
 * Hybrid (default/recommended): Markdown-first, HTML only as supplement — **anything
 * Markdown can do stays Markdown**; HTML is reserved for interaction and complex structure
 * (two-column comparison, callout box, timeline, chart container).
 *
 * It still needs its own instruction text (not "no injection by default"): when the user
 * switches back from another format, a new instruction must bend the rule back to the
 * default, otherwise the last effective requirement in context is still the old format's.
 */
const HYBRID = [
  '【文档格式 · 混合（Markdown 为主）】',
  '从现在起，你写的教学文档采用「混合」格式（这是默认/推荐策略）：**Markdown 能实现的一律用 Markdown，HTML 只作补充**——',
  '- 标题、段落、列表、强调、表格、引用、代码块：全部用标准 Markdown 语法表达；数学公式照旧用 LaTeX（$…$ / $$…$$）；',
  '- HTML + Tailwind 只用在 Markdown 做不到的地方：交互（按钮、折叠）与复杂结构（两栏对照、提示框、时间轴、图表容器）；',
  '- 用 HTML 时遵守正文排版规范（em 字号、主题令牌、宽度上限），完整配方见 doc-html 提示词模块。',
].join('\n')

/**
 * Plain Markdown: the whole piece uses only standard Markdown syntax (including LaTeX and
 * ```plot), no HTML element written.
 *
 * The instruction must explicitly declare "override the system prompt" — otherwise the
 * model sees opposite requirements on both sides and compromises into half-cooked prose
 * (half HTML, half Markdown). "Mainstream editor compatibility" is a hard requirement of
 * this tier: besides this app's renderer, the written body must still render verbatim in
 * places like Obsidian / Typora / GitHub.
 */
const MARKDOWN = [
  '【文档格式 · 纯 Markdown】',
  '从现在起，你写的教学文档只用标准 Markdown 语法——**这条策略覆盖系统提示词里的排版规范：不写任何 HTML 元素**（标签、Tailwind 类、内联样式、内嵌 SVG 与动画，全都不用）：',
  '- 标题 #/##/###、强调 **……**、列表 -、引用 >、表格用 Markdown 表格、代码块用围栏；',
  '- 数学公式用 LaTeX（$…$ / $$…$$）；图形用 ```plot 等 Markdown 生态内的表达；',
  '- **兼容性优先**：只用主流 Markdown 编辑器（Obsidian / Typora / GitHub 等）都能识别的标准写法，不用方言扩展；',
  '- 需要排版层次时用 Markdown 自身的层级（引用块、分隔线、列表嵌套）表达；',
  '- 已有文档的局部修改保持它当前的写法；只有新建或整篇重写才完全按本策略。',
].join('\n')

/**
 * Plain HTML: the whole piece expressed in HTML (this project's previous default layout
 * strategy); the only exception is math formulas — kept in $…$ / $$…$$ LaTeX form.
 */
const HTML = [
  '【文档格式 · 纯 HTML】',
  '从现在起，你写的教学文档整篇用 HTML 表达：除数学公式外，一切内容都用 HTML 标签书写，不借助 Markdown 兜底渲染——',
  '- 标题 <h2>/<h3>、段落 <p>、列表 <ul>/<ol>/<li>、强调 <strong>/<em>、行内代码 <code>、表格 <table>，全部带 Tailwind 字号与墨色类；',
  '- 布局、提示框、时间轴、图表、动画一律走 HTML 配方（见 doc-html 提示词模块）；',
  '- **唯一例外是数学公式**：照旧圈在 $…$ / $$…$$ 里用 LaTeX 写，不受「全 HTML」约束；',
  '- 已有文档的局部修改保持它当前的写法；只有新建或整篇重写才完全按本策略。',
].join('\n')

export const DOC_FORMATS: DocFormat[] = [
  {
    id: 'hybrid',
    label: '混合（Markdown 为主）',
    short: '混合',
    desc: 'Markdown 优先，HTML 只做交互与复杂结构',
    instruction: HYBRID,
  },
  {
    id: 'markdown',
    label: '纯 Markdown',
    short: 'Markdown',
    desc: '只用 Markdown 语法（含 LaTeX / plot），最大兼容',
    instruction: MARKDOWN,
  },
  {
    id: 'html',
    label: '纯 HTML',
    short: 'HTML',
    desc: '整篇 HTML 表达，仅公式保留 $$',
    instruction: HTML,
  },
]

/** Default format. Used when a legacy settings file has no such entry */
export const DEFAULT_DOC_FORMAT: DocFormatId = 'hybrid'

/** Get all document format strategies (built-in + custom) */
export function allDocFormats(customDocFormats?: DocFormat[]): DocFormat[] {
  return [...DOC_FORMATS, ...(customDocFormats ?? [])]
}

/** Recognize an id (a hand-edited settings file / legacy data may carry another string); unrecognized falls back to the default one */
export function docFormatOf(id: unknown, customDocFormats?: DocFormat[]): DocFormat {
  const all = allDocFormats(customDocFormats)
  return all.find((f) => f.id === id) ?? DOC_FORMATS[0]
}

/**
 * Whether the current format has already been stated in this conversation.
 *
 * Same criterion as needsPersonaAnnounce: is there one live message carrying this format
 * id — inactive ones (already folded into the summary) do not count; those messages no
 * longer enter context, the model cannot see them. So after compaction the format is
 * re-added automatically; halfway through a long chat it does not quietly revert to the
 * default layout.
 */
export function needsDocFormatAnnounce(messages: ConversationMessage[], id: DocFormatId): boolean {
  return !messages.some((m) => !m.retired && m.docFormat === id)
}

/**
 * That hidden message: "from now on write in this format".
 *
 * hidden + mark: same shape family as personaMessage, also a **prompt injection**
 * (inject: 'prompt', no divider bar, merged into the process group — see agent/messageKind).
 * The id is supplied by the caller (only the host layer has crypto.randomUUID).
 * **role is assistant**: the format is a declaration of "how to do it" (see the division
 * note in personaMessage).
 */
export function docFormatMessage(
  id: DocFormatId,
  at: number,
  uuid: string,
  customDocFormats?: DocFormat[],
): ConversationMessage {
  const format = docFormatOf(id, customDocFormats)
  return {
    id: uuid,
    role: 'assistant',
    parts: [{ type: 'text', text: format.instruction }],
    ts: at,
    hidden: true,
    mark: t('文档格式 · {0}', t(format.label)),
    docFormat: format.id,
    inject: 'prompt',
  }
}

/**
 * Layout reminder for the whole teaching document written: when the body carries no layout
 * trace at all, note one line in the receipt.
 *
 * Why it belongs in the receipt: document quality is **invisible**. The model hands over a
 * plain text with no layout, and the receipt likewise only says "body N chars" — it has no
 * signal about what it did wrong. The prompt's guide gets diluted over a long chat, while the
 * receipt sits in view every round.
 *
 * **The format strategy participates in the judgment**: the plain Markdown tier says
 * nothing overall — its body should carry no class anyway, and the reminder would only push
 * the model the wrong way; under hybrid and plain HTML, HTML classes and Markdown
 * structural traces (quote / table / code fence) all count as "has layout", and a draft is
 * one with none of them.
 *
 * Three boundaries, all "do not nag": only teaching documents count (notes are where the
 * learner writes); only whole-document writes count (appending a prose paragraph, changing a
 * wording should not carry layout); too-short ones do not count (taking a placeholder spot is
 * normal). format is passed in by the caller (loadAgentSettings().docFormat) — this file
 * cannot depend back on settings.
 */

/** Markdown-side structural traces: leading quote blocks, table rows, plot / pisc fences (counted together with HTML classes as "has layout") */
const MD_STRUCTURE = /(?:^>|^\s*\|.*\||^```(?:plot|pisc))/m

export function layoutHintOf(kind: 'teaching' | 'note', content: string, format: DocFormatId): string {
  if (kind !== 'teaching') return ''
  if (content.length < 400) return ''
  if (format === 'markdown') return ''
  if (/class\s*=/.test(content)) return ''
  if (MD_STRUCTURE.test(content)) return ''
  return (
    '\n（提醒：这份正文里一处排版痕迹都没有。教学文档要有结构——Markdown 的引用 / 表格 / 图表围栏，' +
    '或按「文档排版与视觉呈现」补上提示框 / 两栏 / 步骤 / 图表（以当前「文档格式」策略为准），' +
    '再整份写回一次。）'
  )
}
