/**
 * Module entry for the structured teaching component fence (```component).
 *
 * Syntax spec:
 * ```component
 * <Notice type="warn">
 *   <div #title>Common pitfall · edge cases</div>
 *   <div #describe>When the denominator approaches 0, **do not substitute directly**</div>
 * </Notice>
 * ```
 */

import { escapeHtml, encodeAttr, type FenceRenderContext } from '../fenceContext'
import { renderInline } from '../markdown'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseComponentBlock } from './parser'
import {
  renderBreakdown,
  renderCompare,
  renderConcept,
  renderFormula,
  renderGenericCard,
  renderNotice,
  renderPipeline,
  renderQuiz,
  renderStat,
  renderSteps,
} from './renderers'
import { renderBuiltinVisualComponent } from './fenceRenderers'
import { plotComponentToJson } from './plotComponent'
import { getDocumentComponent } from './registry'
import type { ComponentNode, ComponentRenderCtx } from './types'

/**
 * Component syntax guide for the teaching Agent (used in layout guides and system
 * prompts, replacing the cumbersome, error-prone HTML tags)
 */
export const COMPONENT_SYNTAX_GUIDE = `### 结构化教学排版组件（\`\`\`component 围栏）

教学文档中的结构化卡片排版**严禁手写整页 HTML、样式或脚本**，必须使用 \`\`\`component 代码块：
1. 围栏语言标识为 \`component\`：\`\`\`component ... \`\`\`
2. 使用轻量语义标签定义组件（如 \`<Notice>\`、\`<Compare>\` 等），支持标准属性 \`key="value"\`。
3. 插槽标记：使用带 \`#插槽名\` 属性的子元素指定插槽内容（如 \`<div #title>标题</div>\` 或 \`<div #describe>内容</div>\`）。
4. 分组插槽（如 \`<div #left>\`、\`<div #step>\`）有两种等价写法：
   - 属性写法：\`<div #left title="直觉误区" badge="常见错误">正文</div>\`
   - 嵌套写法：\`<div #left><div #title>直觉误区</div><div #content>正文</div></div>\`
     解析器会把 \`#title / #label / #badge\` 折叠成属性，把 \`#content / #body / #describe\` 折叠成正文；
     省略 \`#content\` 时，\`#title\` 之外的 HTML（如 \`<ul>\`）同样按正文处理。
   两种写法都接受；正文是否解析轻量内联 HTML / Markdown 由组件签名里的 \`markdown\` 字段决定，不要假设所有正文都支持。
5. 使用前**必须**通过 \`api.design.component.get(idOrTag)\` 查一次签名，按签名里的插槽名与属性写；
   不要自造插槽（如把 \`#left\` 的 \`badge\` 写成 \`#tag\`）。拼错时先用签名核对，不要靠猜。
6. 语法示例：
\`\`\`component
<Notice type="warn">
  <div #title>易错陷阱 · 边界条件</div>
  <div #describe>当分母趋近于 0 时，<strong>不能直接代入求值</strong>，必须先通过因式分解或洛必达法则消去零因子。</div>
</Notice>
\`\`\`
7. **哪些文字按 Markdown 解析由组件签名显式声明**：\`markdown\` 数组列出允许 Markdown 的属性 / 插槽，
   \`math\` 数组列出按 LaTeX 公式渲染的字段。未声明的字段一律按纯文本处理——标题里的下划线、
   公式里的 \`_\` 不会被误当成强调。写组件时不要假设「所有正文都支持 Markdown」，按签名写。
8. **内置视觉组件**：\`Plot\` / \`Chart\` / \`AIQA\` / \`Videos\` / \`Quote\` / \`Pisc\` 的正文格式见签名中的 \`payload\` 与 \`example\`。
   其中 \`Plot\` 和其他教学组件一样用 \`#插槽\`（\`#xAxis\`、\`#yAxis\`、\`#fn\`、\`#annotation\` 等），不要再写整段 JSON；
   旧文档的 JSON 写法仍能渲染。其余视觉组件沿用原围栏源码，不要凭记忆套围栏语法。

#### 动态获取组件签名（Execute API）
排版组件配方已解耦为动态注册中心，使用前请通过沙箱 API 动态获取组件签名：
- \`api.design.component.list()\`（亦支持 \`api.design.componet.list()\`）：获取已注册组件清单，仅返回简短描述与组件 id，节省 token。
- \`api.design.component.get(idOrTag)\`：获取组件详细签名（标签、可用插槽 slots、属性 attrs、正文格式 payload、Markdown 字段 markdown、公式字段 math 与示例 example）。
- \`api.design.component.register(...) / update(...) / delete(...)\`：动态注册与管理扩展配方组件。`

/** Dispatch the matching renderer by component tag name */
function renderSingleComponent(node: ComponentNode, ctx: ComponentRenderCtx): string {
  const customDef = getDocumentComponent(node.tag)
  const markdownFields = new Set(customDef?.markdown ?? (customDef ? [] : ['describe', 'content', 'body']))
  const mathFields = new Set(customDef?.math ?? [])
  const scopedCtx: ComponentRenderCtx = { ...ctx, markdown: markdownFields, math: mathFields }

  /*
   * Built-in visual components migrated from native fences: the body is the original
   * fence source; Plot has moved to #slot syntax, converted first to function-plot JSON
   * by plotComponentToJson before reaching the original renderer; the rest
   * (Chart/AIQA/...) pass through verbatim. Output is byte-identical to entry points such
   * as ```mermaid.
   */
  if (customDef?.builtinFence) {
    const body =
      customDef.builtinFence === 'plot'
        ? plotComponentToJson(node)
        : (node.attrs.data ?? node.attrs.source ?? node.rawContent ?? node.rawText)
    return renderBuiltinVisualComponent(
      customDef.builtinFence,
      body,
      { escape: ctx.escape, attr: encodeAttr },
      node.attrs.title ?? '',
    )
  }

  if (customDef?.component) {
    try {
      const slots: Record<string, string> = {}
      for (const [name, items] of Object.entries(node.slots)) {
        slots[name] = items
          .map((it) => {
            if (!it.content) return ''
            if (mathFields.has(name) && ctx.renderInline) {
              const tex = it.content.trim()
              const wrapped = /[$]|\\\(|\\\[/.test(tex) ? tex : `$${tex}$`
              try {
                return ctx.renderInline(wrapped)
              } catch {
                return ctx.escape(tex)
              }
            }
            if (markdownFields.has(name) && ctx.renderInline) return ctx.renderInline(it.content)
            return ctx.escape(it.content)
          })
          .join('\n')
      }
      const out = renderToStaticMarkup(
        createElement(customDef.component, {
          tag: node.tag,
          attrs: node.attrs,
          slots,
          content: slots.describe ?? node.rawText,
          node,
        }),
      )
      if (out) return out
    } catch (err) {
      console.warn('[componentBlock] 外部 React 组件渲染失败，退回通用卡片:', err)
    }
  }

  const tag = node.tag.toLowerCase()

  switch (tag) {
    case 'notice':
    case 'callout':
    case 'alert':
    case 'tip':
      return renderNotice(node, scopedCtx)

    case 'compare':
    case 'duel':
    case 'diff':
    case 'split':
      return renderCompare(node, scopedCtx)

    case 'formula':
    case 'anatomy':
    case 'theorem':
      return renderFormula(node, scopedCtx)

    case 'steps':
    case 'timeline':
    case 'procedure':
    case 'sop':
      return renderSteps(node, scopedCtx)

    case 'pipeline':
    case 'chain':
    case 'flow':
      return renderPipeline(node, scopedCtx)

    case 'stat':
    case 'dashboard':
    case 'metrics':
    case 'indicator':
      return renderStat(node, scopedCtx)

    case 'concept':
    case 'term':
      return renderConcept(node, scopedCtx)

    case 'breakdown':
    case 'segments':
    case 'progress':
      return renderBreakdown(node, scopedCtx)

    case 'quiz':
    case 'check':
    case 'question':
      return renderQuiz(node, scopedCtx)

    case 'card':
    case 'banner':
    default:
      return renderGenericCard(node, scopedCtx)
  }
}

/**
 * Main render function for the component fence.
 */
export function componentBlock(source: string, ctx: FenceRenderContext, _info?: string): string {
  const clean = source.trim()
  if (!clean) return ''

  try {
    const nodes = parseComponentBlock(clean)
    if (!nodes.length) return ''

    const renderCtx: ComponentRenderCtx = {
      escape: ctx.escape,
      renderInline: (text: string) => renderInline(text),
    }

    return nodes.map((node) => renderSingleComponent(node, renderCtx)).join('\n\n')
  } catch (err) {
    console.warn('[componentBlock] 解析失败，退回源码展示:', err)
    return (
      `<div class="moji-component-error border border-warn/40 bg-sunken/40 p-3 text-[0.85em]">` +
      `<pre><code>${ctx.escape(clean)}</code></pre>` +
      `</div>`
    )
  }
}

/**
 * Convenience utility: render component DSL source (e.g. recipe examples) to display
 * HTML (for the settings panel style preview).
 */
export function renderComponentPreview(source: string): string {
  const ctx: FenceRenderContext = {
    escape: escapeHtml,
    attr: encodeAttr,
  }
  return componentBlock(source, ctx)
}

export * from './types'
export * from './parser'
export * from './renderers'
export * from './registry'
