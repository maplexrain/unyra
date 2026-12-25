import { t } from '../../i18n'
import type { FenceRenderContext } from '../fenceContext'
import { parseAiqaBlock } from './parse'

export const AIQA_LANG = 'aiqa'

export function aiqaBlock(source: string, ctx: FenceRenderContext): string {
  const raw = source.trim()
  if (!raw) {
    return (
      `<div class="moji-aiqa moji-aiqa-error my-3 border border-warn/40 bg-warn/10 p-3 rounded-none text-xs text-ink font-sans">` +
      `<div class="font-medium text-warn mb-1">${ctx.escape(t('AIQA syntax error: empty content'))}</div>` +
      `</div>`
    )
  }

  const parsed = parseAiqaBlock(raw)
  if (!parsed.question && !parsed.system) {
    return (
      `<div class="moji-aiqa moji-aiqa-error my-3 border border-warn/40 bg-warn/10 p-3 rounded-none text-xs text-ink font-sans">` +
      `<div class="font-medium text-warn mb-1">${ctx.escape(t('AIQA syntax error: system or question not specified'))}</div>` +
      `<pre class="text-[11px] text-ink-soft"><code>${ctx.escape(raw)}</code></pre>` +
      `</div>`
    )
  }

  const safeQuestion = parsed.question || t('Please answer the following question:')
  const safeSystem = parsed.system || t('You are a rigorous and patient teacher; give feedback and guidance based on the student\'s answer.')

  // Placeholder container: the outer element is only the mount root; a single-layer square card is rendered inside (avoiding double borders and inner nesting)
  return (
    `<div class="moji-aiqa my-4 font-sans select-text" ` +
    `data-aiqa-id="${ctx.attr(parsed.id)}" ` +
    `data-aiqa-question="${ctx.attr(safeQuestion)}" ` +
    `data-aiqa-system="${ctx.attr(safeSystem)}">` +
    `<div class="moji-aiqa-card rounded-none border border-line bg-surface/90 shadow-2xs p-3.5">` +
    `<div class="flex items-center gap-1.5 text-xs font-semibold text-seal mb-2 select-none">` +
    `<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>` +
    `<span>${ctx.escape(t('Q&A check'))}</span>` +
    `</div>` +
    `<div class="text-xs text-ink font-medium leading-relaxed mb-3 whitespace-pre-wrap select-text">${ctx.escape(safeQuestion)}</div>` +
    `<div class="rounded-none border border-line bg-paper/60 dark:bg-card/60 p-2 text-xs select-none">` +
    `<div class="h-9 text-xs text-ink-faint">${ctx.escape(t('Type your answer...'))}</div>` +
    `<div class="flex items-center justify-end pt-1">` +
    `<div class="rounded-none bg-seal px-3 py-1 text-xs font-medium text-white opacity-60">${ctx.escape(t('Send'))}</div>` +
    `</div>` +
    `</div>` +
    `</div>` +
    `</div>`
  )
}
