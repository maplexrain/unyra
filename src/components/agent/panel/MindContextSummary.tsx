/**
 * The context tally at the top of the thinking layer.
 *
 * Users look at mind to judge 'how much it still remembers and how much this execution has
 * burned':
 * - **Current usage** = latest hop's input amount ÷ context window (the size the next message
 *   will send);
 * - **Cumulative cost** sums every hop's input and output separately (each hop in orchestration
 *   is billed on its own).
 *
 * Display only; data is derived live by AgentPanel from the current session / current work
 * usage. The role mind and the work secondary page share this block, with the exact same
 * definition.
 */
import { useMemo } from 'react'
import { Database, Sigma } from 'lucide-react'
import type { MessageUsage } from '../../../agent/types'
import { averageHitRate, contextRatio, formatPercent, formatTokens, totalUsage } from '../../../lib/usage'
import { t, useLocale } from '../../../i18n'

/** Higher usage, louder warning: same threshold set as ContextRing */
function ratioColor(ratio: number): string {
  if (ratio >= 0.9) return 'var(--color-seal)'
  if (ratio >= 0.5) return 'var(--color-warn)'
  return 'var(--color-ok)'
}

export function MindContextSummary({
  usages,
  subject,
  embedded = false,
}: {
  usages: MessageUsage[]
  /** Who this tally belongs to: role name / work name; title only, does not change the computation */
  subject?: string
  /** Embedded in the right status panel: not sticky, no border / radius / shadow, content only */
  embedded?: boolean
}) {
  useLocale()
  const totals = useMemo(() => totalUsage(usages), [usages])
  if (!totals) return null
  const ratio = contextRatio(totals)
  const percent = ratio === null ? null : Math.round(ratio * 100)
  const avg = averageHitRate(totals)
  return (
    <div
      data-mind-context-summary
      className={
        embedded
          ? 'bg-transparent px-0 py-0'
          : 'sticky top-0 z-20 mb-3 rounded-xl border border-line/80 bg-card/95 px-3 py-2 shadow-[0_1px_0_rgba(31,27,23,0.04)] backdrop-blur-sm'
      }
      title={
        subject
          ? t('Context ledger for {0}: current usage from the latest hop, cumulative spend summed over every request', subject)
          : t('Current usage comes from the latest hop; cumulative spend sums the input of every request')
      }
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <Database size={12} className="shrink-0 text-seal/75" />
        <span className="text-[11.5px] font-medium text-ink-strong">{t('Context usage')}</span>
        {percent === null ? (
          <span className="text-[11px] text-ink-faint">{t('window unknown')}</span>
        ) : (
          <span className="text-[13px] font-semibold tabular-nums" style={{ color: ratioColor(ratio ?? 0) }}>
            {percent}%
          </span>
        )}
        <span className="text-[10.5px] tabular-nums text-ink-faint">
          {formatTokens(totals.contextTokens)} / {totals.contextWindow ? formatTokens(totals.contextWindow) : t('not set')} token
        </span>
        <span className="ml-auto text-[10.5px] tabular-nums text-ink-faint">
          {t('{0} requests', totals.messages)}
        </span>
      </div>
      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-line/70">
        <div
          className="h-full rounded-full transition-[width]"
          style={{ width: (percent ?? 0) + '%', background: ratioColor(ratio ?? 0) }}
        />
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10.5px] tabular-nums text-ink-faint">
        <span className="flex items-center gap-1">
          <Sigma size={10} className="shrink-0" />
          {t('Total input {0}', formatTokens(totals.input))}
        </span>
        <span>{t('Output {0}', formatTokens(totals.output))}</span>
        {avg !== null && <span>{t('Cache hit {0}', formatPercent(avg))}</span>}
        {totals.estimated && <span>{t('includes estimates')}</span>}
      </div>
    </div>
  )
}
