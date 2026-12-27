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
import { renderExample, renderTakeaway, renderTerms } from './renderersExtra'
import type { ComponentNode, ComponentRenderCtx } from './types'

/**
 * Component syntax guide for the teaching Agent (used in layout guides and system
 * prompts, replacing the cumbersome, error-prone HTML tags)
 */
export const COMPONENT_SYNTAX_GUIDE = `### Structured teaching layout components (\`\`\`component fence)

For structured card layouts in teaching documents, never hand-write whole-page HTML, styles, or scripts; use a \`\`\`component code block:
1. The fence language is \`component\`: \`\`\`component ... \`\`\`
2. Define components with lightweight semantic tags (such as \`<Notice>\`, \`<Compare>\`) and standard \`key="value"\` attributes.
3. Slot markers: use child elements with a \`#slot-name\` attribute to fill slots (e.g. \`<div #title>Title</div>\` or \`<div #describe>Content</div>\`).
4. Grouped slots (e.g. \`<div #left>\`, \`<div #step>\`) have two equivalent forms:
   - Attribute form: \`<div #left title="Common misconception" badge="Common error">Body</div>\`
   - Nested form: \`<div #left><div #title>Common misconception</div><div #content>Body</div></div>\`
     The parser folds \`#title / #label / #badge\` into attributes and \`#content / #body / #describe\` into body text;
     when \`#content\` is omitted, HTML other than \`#title\` (such as \`<ul>\`) is also treated as body text.
   Both forms are accepted; whether the body parses lightweight inline HTML / Markdown is determined by the \`markdown\` field in the component signature — do not assume all bodies support Markdown.
5. Before use you must check the signature once via \`api.design.component.get(idOrTag)\` and follow its slot names and attributes;
   do not invent slots (e.g. writing \`badge\` of \`#left\` as \`#tag\`). If misspelled, check the signature — do not guess.
6. Syntax example:
\`\`\`component
<Notice type="warn">
  <div #title>Common pitfall · Boundary conditions</div>
  <div #describe>When the denominator approaches 0, <strong>do not substitute directly</strong>; first eliminate the zero factor via factoring or L'Hôpital's rule.</div>
</Notice>
\`\`\`
7. Which text is parsed as Markdown is explicitly declared by the component signature: the \`markdown\` array lists attributes / slots that allow Markdown,
   and the \`math\` array lists fields rendered as LaTeX formulas. Undeclared fields are always plain text — underscores in titles or \`_\` in formulas will not be mistaken for emphasis. When writing components do not assume "all bodies support Markdown"; follow the signature.
8. Built-in visual components: body formats for \`Plot\` / \`Chart\` / \`AIQA\` / \`Videos\` / \`Quote\` / \`Pisc\` are given by the \`payload\` and \`example\` fields in their signatures.
   \`Plot\`, like other teaching components, uses \`#slots\` (\`#xAxis\`, \`#yAxis\`, \`#fn\`, \`#annotation\`, etc.) — do not write raw JSON; legacy document JSON still renders. Other visual components keep their original fence syntax — do not apply fence syntax from memory.

#### Dynamically fetch component signatures (Execute API)
Component recipes are decoupled into a dynamic registry; before use fetch signatures via sandbox APIs:
- \`api.design.component.list()\` (also supports \`api.design.componet.list()\`): list registered components, returning only short descriptions and component ids to save tokens.
- \`api.design.component.get(idOrTag)\`: fetch detailed signature (tag, available slots, attrs, payload format, markdown fields, math fields, example).
- \`api.design.component.register(...) / update(...) / delete(...)\`: dynamically register and manage extended recipe components.`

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
      console.warn('[componentBlock] External React component rendering failed, falling back to the generic card:', err)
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

    case 'takeaway':
    case 'takeaways':
    case 'keypoints':
    case 'recap':
      return renderTakeaway(node, scopedCtx)

    case 'example':
    case 'worked':
    case 'exercise':
      return renderExample(node, scopedCtx)

    case 'terms':
    case 'glossary':
    case 'vocab':
      return renderTerms(node, scopedCtx)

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
    console.warn('[componentBlock] Parsing failed, falling back to source display:', err)
    return (
      `<div class="moji-component-error">` +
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
export * from './renderersExtra'
export * from './registry'
