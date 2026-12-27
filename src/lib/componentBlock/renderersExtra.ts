/**
 * The newer layout components of the design resources.
 *
 * They were added after the original nine recipes, so they live in their own module rather than
 * growing `renderers.ts`: the file-size gate prefers new logic in a new file, and these three share
 * nothing with the recipes except the vocabulary in `parts.ts` and the stylesheet.
 *
 * 11. Takeaway  numbered key points that close a section
 * 12. Example   worked example: problem on top, reasoning and answer folded below
 * 13. Terms     two-column glossary of terms and their meanings
 */

import type { ComponentNode, ComponentRenderCtx } from './types'
import { fmt, getSlotText, slotItems, toneAttr, toneOf } from './parts'
import { t } from '../../i18n'

/** 11. Key takeaways: a numbered list of one-line conclusions (Takeaway / KeyPoints) */
export function renderTakeaway(node: ComponentNode, ctx: ComponentRenderCtx): string {
  const tone = toneOf(node.attrs.tone || node.attrs.type)
  const title = node.attrs.title || getSlotText(node, 'title', 'eyebrow') || t('Key takeaways')
  const points = slotItems(node, 'point', 'item')

  const pointsHtml = points
    .map((point, idx) => {
      // A point may carry a short bold lead-in (`title` / `label` attribute); the body carries the
      // sentence itself, so a list reads as "lead-in — claim" without a second line of markup.
      const lead = point.attrs.title || point.attrs.label
      const leadHtml = lead ? `<strong class="mc-point-title">${fmt(lead, ctx, 'title')}</strong> ` : ''
      return (
        `<li class="mc-point">` +
        `<span class="mc-point-num">${idx + 1}</span>` +
        `<div class="mc-body">${leadHtml}${fmt(point.content, ctx, 'point')}</div>` +
        `</li>`
      )
    })
    .join('')

  return (
    `<div class="mc mc-takeaway moji-component-takeaway"${toneAttr(tone)}>` +
    `<div class="mc-kicker">${fmt(title, ctx, 'title')}</div>` +
    (pointsHtml ? `<ol class="mc-points">${pointsHtml}</ol>` : '') +
    `</div>`
  )
}

/** 12. Worked example: problem statement on top, reasoning and answer folded below (Example) */
export function renderExample(node: ComponentNode, ctx: ComponentRenderCtx): string {
  const tone = toneOf(node.attrs.tone || node.attrs.type)
  const kicker = node.attrs.eyebrow || t('Worked example')
  const title = node.attrs.title || getSlotText(node, 'title')
  const problem = getSlotText(node, 'problem', 'question', 'stem', 'q') || node.rawText
  const idea = getSlotText(node, 'idea', 'hint', 'approach')
  const answer = getSlotText(node, 'answer', 'solution', 'explain', 'a')

  const part = (label: string, html: string): string =>
    `<div class="mc-example-part"><span class="mc-kicker">${label}</span>` +
    `<div class="mc-body">${html}</div></div>`

  const parts = [
    idea ? part(t('Idea'), fmt(idea, ctx, 'idea')) : '',
    answer ? part(t('Solution'), fmt(answer, ctx, 'answer')) : '',
  ].join('')

  return (
    `<div class="mc mc-example moji-component-example"${toneAttr(tone)}>` +
    `<div class="mc-head"><span class="mc-kicker">${fmt(kicker, ctx)}</span>` +
    (title ? `<span class="mc-title">${fmt(title, ctx, 'title')}</span>` : '') +
    `</div>` +
    (problem ? `<div class="mc-example-problem">${fmt(problem, ctx, 'problem')}</div>` : '') +
    (parts
      ? `<details class="mc-fold"><summary>${t('Show reasoning and answer')}</summary>` +
        `<div class="mc-fold-body">${parts}</div></details>`
      : '') +
    `</div>`
  )
}

/** 13. Glossary: term (with optional English equivalent) on the left, meaning on the right (Terms) */
export function renderTerms(node: ComponentNode, ctx: ComponentRenderCtx): string {
  const title = node.attrs.title || getSlotText(node, 'title', 'eyebrow')
  const rows = slotItems(node, 'term', 'item')

  const rowsHtml = rows
    .map((row) => {
      const name = row.attrs.name || row.attrs.term || row.attrs.title || row.attrs.label || t('Term')
      const en = row.attrs.en
      return (
        `<div class="mc-terms-row">` +
        `<div class="mc-terms-name">${fmt(name, ctx)}` +
        (en ? `<span class="mc-terms-en">${fmt(en, ctx)}</span>` : '') +
        `</div>` +
        `<div class="mc-body">${fmt(row.content, ctx, 'term')}</div>` +
        `</div>`
      )
    })
    .join('')

  return (
    `<div class="mc mc-terms moji-component-terms">` +
    (title ? `<div class="mc-kicker">${fmt(title, ctx, 'title')}</div>` : '') +
    (rowsHtml ? `<div class="mc-terms-list">${rowsHtml}</div>` : '') +
    `</div>`
  )
}
