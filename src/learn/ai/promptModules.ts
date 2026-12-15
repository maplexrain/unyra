/**
 * This file owns: the layout / writing spec text for content shapes (doc-html,
 * rich-animation).
 *
 * Architecture state after the 2026-11 slim-down refactor: these two specs are
 * **statically injected with the system prompt on the first turn**; they are the
 * high-frequency companion for 'writing teaching docs / animations'. Visual components
 * such as function graphs have moved to the design-resource directory, queried
 * dynamically by the agent via `api.design.component`; static domain-syntax modules are
 * no longer maintained.
 *
 * Discipline:
 * - **Keep text in sync with implementation**: if the renderer changes the writing, the
 *   note here changes too; class names in examples are load-bearing — compressing copy
 *   must not alter the class string.
 * - Charts and other visual components always go through the component directory (Plot /
 *   Chart / …); the HTML recipe carries no charts.
 */
import type { ConversationMessage } from '../../agent/types'
import { t } from '../../i18n'

export interface PromptModule {
  /** Stable identifier */
  key: string
  /** Name shown on the interface divider bar (mark = prompt module · {title}) */
  title: string
  /** Full text injected into context */
  text: string
}

export const PROMPT_MODULES: PromptModule[] = [
  {
    key: 'rich-animation',
    title: '富媒体动画写法',
    text: `富媒体动画（现成的文档动画、SVG SMIL 与内嵌 CSS 动画）。动画要克制：同一屏最多一两个，服务于讲解本身，不做装饰性干扰。
- **先用现成的四个**（正文里当工具类写）：animate-doc-fade、animate-doc-rise、animate-doc-grow（配 origin-bottom 由小变大浮现）、animate-doc-draw（配 pathLength="1" 与 stroke-dasharray="1" 做线条生长）。九成的「动起来才看得懂」用这四个就够。
- SVG 内嵌动画（用 SMIL，适合「动起来才看得懂」的过程：波的传播、向量旋转、极限逼近）：可用 <animate>、<animateTransform>、<animateMotion>、<set>，并加 repeatCount="indefinite" 循环：
  <svg viewBox="0 0 200 60"><circle r="6" fill="#a8432f">
    <animateMotion dur="3s" repeatCount="indefinite" path="M10,30 L190,30"/></circle></svg>
- 内嵌 CSS 动画（用 <style> 定义 @keyframes 做持续运动；适合脉冲、高亮、旋转）：
  <style>.moji-demo-pulse{animation:pulse 1.6s ease-in-out infinite}
  @keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}</style>
  <span class="moji-demo-pulse">正在闪烁的要点</span>
- 内嵌 <style> 里的每条选择器都必须带本项目独有的前缀（如 .moji-demo-xxx），避免样式泄漏；建议每个动画用不同前缀。
- SVG 里 fill / stroke 用具体颜色或 currentColor，深浅色模式下都要能看清（不要只用纯黑或纯白）。
- 内嵌 HTML 必须闭合良好；不确定能否渲染的写法就退回纯 Markdown。`,
  },
  {
    key: 'doc-html',
    title: '文档排版与视觉呈现',
    text: `## 文档排版与视觉呈现（教学讲义排版与组件规范）

> 通篇只有标题和段落的文档不算讲义（渲染器给裸标签的只是兜底样式）。每份教学文档至少落下 **3~4 处结构化视觉组件**（使用 \`\`\`component 围栏，辅以原生表格与公式）。图表、函数图像、AIQA、视频选集、原文引用、PISC 都已内置在组件目录里，**先查 \`api.design.component.list/get\` 再写**；严禁手写繁琐的内嵌 SVG 或原生 HTML 图表。

### 1. 画布前提与设计令牌
1. **画布尺寸**：正文列宽默认 \`1000px\`，可用内容净宽约 \`945px\`。
2. **纸墨风主题令牌（跟随深浅色，严禁硬编码刺眼纯色）**：
   - 背景层：\`bg-paper\`（底纸）/ \`bg-card\`（浮起）/ \`bg-sunken\`（微凹）/ \`bg-inset\`（深凹槽）/ \`bg-mark\`（荧光笔底）
   - 墨色层：\`text-ink-strong\`（主标题）/ \`text-ink\`（正文）/ \`text-ink-soft\`（次要）/ \`text-ink-faint\`（注脚）
   - 线条层：\`border-line\` / \`border-line-strong\`
   - 语义色：\`seal\`（朱砂，主强调）/ \`ok\`（青竹，正确结论）/ \`warn\`（琥珀，易错警告），均有 text- / bg- / border- 前缀
3. **排版铁律**：字号一律 \`em\` 禁 px（正文支持等比缩放；常用档位 0.72 / 0.8 / 0.88 / 0.96em，大号数据 1.45~1.75em）；表格图表编号加 \`tabular-nums\`；**容器与卡片严禁任何圆角**（rounded-lg / md / sm 一律不用，保持纯正直角骨骼感）——仅步骤序号圆圈与微缩状态圆点可用 \`rounded-full\`；边框优先于阴影。

### 2. 四条排版审美纪律（必读）
1. **视觉呼吸感（禁止盒子堆砌）**：不要把整篇文档切成十几个连续卡片——任意两个组件之间必须有 1~2 段平实的 Markdown 正文过渡；留白、字号层级和一条细分隔线比满屏边框耐读。
2. **色彩降噪**：高饱和语义色（seal / ok / warn）只给最核心的 1~2 个焦点数据，其余陪衬用 \`bg-seal/40\`、\`bg-ink-soft/40\` 或 \`bg-sunken\` 压暗——有暗才有亮。
3. **动画克制**：生长 / 描线 / 浮现只用在需要体现「过程感」的图表上，同一屏最多一处动画，静态能讲清的绝不乱动。
4. **图文互文**：每个组件下方配说明，且在紧邻正文里明确点出「请看图中的 X 处」——图表是推理链条的一环，不是凑数的装饰品。`,
  },
]

/**
 * One module message: a hidden **assistant** message; promptModule serves
 * de-duplication.
 *
 * A module is a **declaration** of 'how to do it' (layout recipe, procedure) — fixed
 * content, declared once, not repeated in the same context, on the assistant side; the
 * instruction of 'what to do' (workflow, user message) is user. Same shape family as
 * personaMessage, also a **prompt injection** (inject: 'prompt'): it does not split
 * turns; in the UI it is laid out item by item alongside thoughts and tool calls (see
 * agent/messageKind and panel/partGroups).
 */
export function promptModuleMessage(mod: PromptModule, uuid: string, at: number): ConversationMessage {
  return {
    id: uuid,
    role: 'assistant',
    parts: [{ type: 'text', text: mod.text }],
    ts: at,
    hidden: true,
    mark: t('提示词模块 · {0}', mod.title),
    promptModule: mod.key,
    inject: 'prompt',
  }
}

/**
 * De-duplication criterion: which modules in keys are **not yet** present in the live
 * context.
 *
 * Both shapes count as 'already injected':
 * - a prompt-module fragment in a reply (mid-loop boundary injection, see agent/types);
 * - a standalone hidden message injected at turn start (workflow trigger; the field is
 *   on the message).
 * Only !retired count — something folded away by compression no longer enters context
 * and must be allowed to re-inject (same criterion as needsPersonaAnnounce). The message
 * list the caller passes must share the same source as the history actually sent this
 * request (the same Conversation.messages).
 */
export function missingPromptModules(messages: ConversationMessage[], keys: string[]): string[] {
  const alive = new Set<string>()
  for (const m of messages) {
    if (m.retired) continue
    if (m.promptModule) alive.add(m.promptModule)
    for (const p of m.parts) {
      if (p.type === 'prompt-module') alive.add(p.key)
    }
  }
  return [...new Set(keys)].filter((k) => !alive.has(k))
}

/**
 * UI display: the title of one module key. Unknown keys (leftovers from legacy
 * conversations — retired modules, deleted procedures) return null; the caller falls
 * back to the key itself; 'wf:<id>' is the prompt module of a registered workflow (see
 * learn/workflows's workflowModules).
 */
export function promptModuleTitleOf(key: string): string | null {
  if (key.startsWith('wf:')) return '工作流规程'
  return PROMPT_MODULES.find((m) => m.key === key)?.title ?? null
}

/** Fetch one module's full text (throws when not found) */
export function moduleTextOf(key: string): string {
  const mod = PROMPT_MODULES.find((m) => m.key === key)
  if (!mod) throw new Error('未知的提示词模块：' + key)
  return mod.text
}
