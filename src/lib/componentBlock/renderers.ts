/**
 * Structured teaching component renderers (HTML generation).
 *
 * The layout recipes of the design resources, plus the generic fallback card:
 * 1. Notice / Callout   tip box with an eyebrow label (core conclusion / pitfall / thinking anchor)
 * 2. Compare / Duel     two-column concept clash / right-wrong breakdown
 * 3. Formula / Anatomy  theorem / core formula anatomy card
 * 4. Steps / Timeline   step axis with a connecting guide line
 * 5. Pipeline / Chain   horizontal mechanism derivation chain
 * 6. Stat / Dashboard   key metric / parameter board
 * 7. Concept / Term     dictionary-style term card
 * 8. Breakdown          segmented composition bar
 * 9. Quiz / Check       in-class micro quiz / self-check collapsible card
 * 10. Card / Generic    generic card fallback
 *
 * The newer components (Takeaway / Example / Terms) live in `renderersExtra.ts`. Every renderer
 * here only builds **structure**: `mc-*` classes and `data-tone` attributes; all visual decisions
 * belong to `styles/doc-components.css`, and text/tone helpers to `parts.ts`.
 */

import type { ComponentNode, ComponentRenderCtx } from './types'
import { fmt, fmtMath, getSlotText, slotItems, toneAttr, toneOf } from './parts'
import { t } from '../../i18n'

/** 1. Recipe one: tip box with an eyebrow label (Notice / Callout) */
export function renderNotice(node: ComponentNode, ctx: ComponentRenderCtx): string {
  const tone = toneOf(node.attrs.type || node.attrs.tone || 'seal')
  const title = node.attrs.title || getSlotText(node, 'title', 'badge', 'eyebrow') || t('Key note')
  const desc = getSlotText(node, 'describe', 'desc', 'content', 'body') || node.rawText

  const titleHtml = fmt(title, ctx, 'title')
  const descHtml = fmt(desc, ctx, 'describe')

  return (
    `<div class="mc mc-notice moji-component-notice"${toneAttr(tone)}>` +
    `<div class="mc-head"><span class="mc-dot"></span><span class="mc-kicker">${titleHtml}</span></div>` +
    (descHtml ? `<div class="mc-body">${descHtml}</div>` : '') +
    `</div>`
  )
}

/** 2. Recipe two: two-column concept clash / right-wrong breakdown (Compare / Duel / Split) */
export function renderCompare(node: ComponentNode, ctx: ComponentRenderCtx): string {
  const leftSlots = node.slots.left || []
  const rightSlots = node.slots.right || []
  const items = node.slots.item || []

  const leftNode = leftSlots[0] || items[0]
  const rightNode = rightSlots[0] || items[1]

  const column = (
    title: string,
    badge: string,
    toneRaw: string,
    content: string,
  ): string =>
    `<div class="mc-col"${toneAttr(toneOf(toneRaw))}>` +
    `<div class="mc-col-head"><span class="mc-title">${fmt(title, ctx)}</span>` +
    `<span class="mc-kicker">${fmt(badge, ctx)}</span></div>` +
    `<div class="mc-body">${content}</div>` +
    `</div>`

  return (
    `<div class="mc mc-compare moji-component-compare">` +
    column(
      leftNode?.attrs.title || t('Common pitfall'),
      leftNode?.attrs.badge || t('✗ Common mistake'),
      leftNode?.attrs.type || leftNode?.attrs.tone || 'warn',
      fmt(leftNode?.content || '', ctx, 'left'),
    ) +
    column(
      rightNode?.attrs.title || t('Rigorous definition'),
      rightNode?.attrs.badge || t('✓ Correct view'),
      rightNode?.attrs.type || rightNode?.attrs.tone || 'ok',
      fmt(rightNode?.content || '', ctx, 'right'),
    ) +
    `</div>`
  )
}

/** 3. Recipe three: theorem / core formula anatomy card (Formula / Anatomy) */
export function renderFormula(node: ComponentNode, ctx: ComponentRenderCtx): string {
  const title = node.attrs.title || getSlotText(node, 'title', 'badge') || t('Core formula anatomy')
  const expr = node.attrs.expr || getSlotText(node, 'expr', 'formula') || node.rawText
  const items = node.slots.item || []

  const titleHtml = fmt(title, ctx, 'title')
  const exprHtml = fmtMath(expr, ctx, 'expr')

  const itemsHtml = items
    .map((item) => {
      const name = item.attrs.name || item.attrs.label || item.attrs.title || t('Term')
      const tone = toneOf(item.attrs.tone || item.attrs.type || 'seal')
      return (
        `<div class="mc-term"${toneAttr(tone)}>` +
        `<div class="mc-term-name">${fmt(name, ctx)}</div>` +
        `<div class="mc-body">${fmt(item.content, ctx, 'item')}</div>` +
        `</div>`
      )
    })
    .join('')

  return (
    `<div class="mc mc-formula moji-component-formula">` +
    `<div class="mc-formula-main">` +
    `<div class="mc-caption">${titleHtml}</div>` +
    `<div class="mc-formula-expr">${exprHtml}</div>` +
    `</div>` +
    (items.length > 0 ? `<div class="mc-formula-terms">${itemsHtml}</div>` : '') +
    `</div>`
  )
}

/** 4. Recipe four: step axis with a connecting guide line (Steps / Timeline) */
export function renderSteps(node: ComponentNode, ctx: ComponentRenderCtx): string {
  const steps = slotItems(node, 'step', 'item')

  const stepsHtml = steps
    .map((s, idx) => {
      const isLast = idx === steps.length - 1
      const num = ctx.escape(s.attrs.num || String(idx + 1))
      const title = s.attrs.title || t('Step {0}', String(idx + 1).padStart(2, '0'))
      // The closing step of a rail is inked rather than accented: the end of a derivation is not
      // another step of the same kind, it is where the chain lands.
      const tone = toneOf(s.attrs.tone || s.attrs.type || (isLast ? 'ink' : 'seal'))
      const content = fmt(s.content, ctx, 'step')

      return (
        `<li class="mc-step"${toneAttr(tone)}>` +
        `<span class="mc-step-num"><span>${num}</span></span>` +
        `<div class="mc-step-main">` +
        `<div class="mc-title">${fmt(title, ctx)}</div>` +
        (content ? `<div class="mc-body">${content}</div>` : '') +
        `</div>` +
        `</li>`
      )
    })
    .join('')

  return `<ol class="mc mc-steps moji-component-steps">${stepsHtml}</ol>`
}

/** 5. Recipe five: horizontal mechanism derivation chain (Pipeline / Chain) */
export function renderPipeline(node: ComponentNode, ctx: ComponentRenderCtx): string {
  const stages = slotItems(node, 'stage', 'item')

  const stagesHtml = stages
    .map((s, idx) => {
      const label = s.attrs.label || `STAGE 0${idx + 1}`
      const title = s.attrs.title || t('Stage {0}', idx + 1)
      // A stage only takes the accent when the author asked for it; the default chain stays quiet.
      const tone = toneOf(s.attrs.tone || s.attrs.type || 'ink')
      const labelClass = s.attrs.tone || s.attrs.type ? 'mc-kicker' : 'mc-caption mc-num'
      const content = fmt(s.content, ctx, 'stage')

      const card =
        `<div class="mc-stage"${toneAttr(tone)}>` +
        `<div class="${labelClass}">${fmt(label, ctx)}</div>` +
        `<div class="mc-title">${fmt(title, ctx)}</div>` +
        (content ? `<div class="mc-body">${content}</div>` : '') +
        `</div>`

      return idx < stages.length - 1
        ? card + `<span class="mc-arrow" aria-hidden="true">→</span>`
        : card
    })
    .join('')

  return (
    `<div class="mc mc-pipeline moji-component-pipeline">` +
    `<div class="mc-pipeline-row">${stagesHtml}</div>` +
    `</div>`
  )
}

/** 6. Recipe six: key metric / parameter board (Stat / Dashboard) */
export function renderStat(node: ComponentNode, ctx: ComponentRenderCtx): string {
  const items = slotItems(node, 'item', 'stat')

  const cardsHtml = items
    .map((item) => {
      const label = item.attrs.label || item.attrs.title || t('Metric')
      const val = item.attrs.value || item.attrs.val || item.content || '-'
      const tone = toneOf(item.attrs.tone || item.attrs.type || 'seal')
      const note = item.attrs.value ? fmt(item.content, ctx, 'item') : ''

      return (
        `<div class="mc-metric"${toneAttr(tone)}>` +
        `<div class="mc-caption">${fmt(label, ctx)}</div>` +
        `<div class="mc-metric-value">${fmt(val, ctx)}</div>` +
        (note ? `<div class="mc-note">${note}</div>` : '') +
        `</div>`
      )
    })
    .join('')

  return `<div class="mc mc-stat moji-component-stat">${cardsHtml}</div>`
}

/** 7. Recipe seven: dictionary-style term card (Concept / Term) */
export function renderConcept(node: ComponentNode, ctx: ComponentRenderCtx): string {
  const term = node.attrs.term || getSlotText(node, 'term', 'title') || t('Concept term')
  const en = node.attrs.en || getSlotText(node, 'en', 'subtitle') || ''
  const tag = node.attrs.tag || getSlotText(node, 'tag', 'badge') || ''
  const desc = getSlotText(node, 'describe', 'desc', 'content', 'def') || node.rawText

  return (
    `<div class="mc mc-concept moji-component-concept">` +
    `<div class="mc-head">` +
    `<span class="mc-concept-term">${fmt(term, ctx)}</span>` +
    (en ? `<span class="mc-concept-en">${fmt(en, ctx)}</span>` : '') +
    (tag ? `<span class="mc-caption">${fmt(tag, ctx)}</span>` : '') +
    `</div>` +
    (desc ? `<div class="mc-body">${fmt(desc, ctx, 'describe')}</div>` : '') +
    `</div>`
  )
}

/** 8. Recipe eight: segmented composition bar (Breakdown / Segments) */
export function renderBreakdown(node: ComponentNode, ctx: ComponentRenderCtx): string {
  const title = node.attrs.title || getSlotText(node, 'title') || t('Composition breakdown')
  const total = node.attrs.total || getSlotText(node, 'total') || t('Total 100%')
  const items = slotItems(node, 'item')

  /*
   * The width is parsed, not pasted: an attribute value goes straight into a `style` attribute, and
   * a value like `10%;background:url(…)` would otherwise smuggle declarations into the document.
   * A value that is not a number keeps its text in the legend but gets a neutral width.
   */
  const percentOf = (raw: string): string | null => {
    const pct = Number.parseFloat(raw)
    return Number.isFinite(pct) ? `${Math.max(0, Math.min(100, pct))}%` : null
  }

  const bars = items
    .map((item) => {
      const val = item.attrs.value || item.attrs.val || '10%'
      const tone = toneOf(item.attrs.tone || item.attrs.type || 'seal')
      return `<span class="mc-bar-seg"${toneAttr(tone)} style="width:${percentOf(val) ?? '10%'}"></span>`
    })
    .join('')

  const legends = items
    .map((item) => {
      const label = item.attrs.label || t('Category')
      const val = item.attrs.value || item.attrs.val || ''
      const tone = toneOf(item.attrs.tone || item.attrs.type || 'seal')
      const shown = percentOf(val) ?? val
      return (
        `<span class="mc-legend-item"${toneAttr(tone)}>` +
        `<i class="mc-swatch"></i>` +
        `${fmt(label, ctx)} <b>${fmt(shown, ctx)}</b>` +
        `</span>`
      )
    })
    .join('')

  return (
    `<div class="mc mc-breakdown moji-component-breakdown">` +
    `<div class="mc-head"><span class="mc-title">${fmt(title, ctx)}</span>` +
    `<span class="mc-caption mc-num">${fmt(total, ctx)}</span></div>` +
    `<div class="mc-bar">${bars}</div>` +
    `<div class="mc-legend">${legends}</div>` +
    `</div>`
  )
}

/** 9. Recipe nine: in-class micro quiz / self-check collapsible card (Quiz / Check) */
export function renderQuiz(node: ComponentNode, ctx: ComponentRenderCtx): string {
  const title = node.attrs.title || getSlotText(node, 'title') || t('Quick check · Concept self-test')
  const question = getSlotText(node, 'question', 'q', 'stem') || node.rawText
  const answer = getSlotText(node, 'answer', 'a', 'explain', 'solution')

  return (
    `<div class="mc mc-quiz moji-component-quiz"${toneAttr('seal')}>` +
    `<div class="mc-kicker">${fmt(title, ctx)}</div>` +
    `<div class="mc-quiz-q">${fmt(question, ctx, 'question')}</div>` +
    (answer
      ? `<details class="mc-fold"><summary>${t('Show reasoning and answer')}</summary>` +
        `<div class="mc-fold-body mc-body">${fmt(answer, ctx, 'answer')}</div></details>`
      : '') +
    `</div>`
  )
}

/** 10. Generic card fallback (Card / Generic Tag) */
export function renderGenericCard(node: ComponentNode, ctx: ComponentRenderCtx): string {
  const title = node.attrs.title || getSlotText(node, 'title', 'header')
  const eyebrow = node.attrs.eyebrow || getSlotText(node, 'eyebrow', 'badge')
  const content = getSlotText(node, 'describe', 'content', 'body') || node.rawText

  return (
    `<div class="mc mc-card moji-component-card">` +
    (eyebrow ? `<div class="mc-kicker">${fmt(eyebrow, ctx)}</div>` : '') +
    (title ? `<div class="mc-title">${fmt(title, ctx)}</div>` : '') +
    (content ? `<div class="mc-body">${fmt(content, ctx, 'describe')}</div>` : '') +
    `</div>`
  )
}
