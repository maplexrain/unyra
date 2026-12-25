/**
 * Token tally at the end of a reply: ↑ input, ↓ output · cache hit rate.
 *
 * Input uses the **last hop** of this turn — it equals how much context is held right now,
 * i.e. the size the next message will send; output is the sum of every hop this turn.
 * Older sessions have no usage field, so nothing is rendered here at all and no space is taken.
 */
import type { MessageUsage } from '../../agent/types'
import { formatPercent, formatTokens, hitRateOf } from '../../lib/usage'
import { t } from '../../i18n'

export default function UsageLine({ usage }: { usage?: MessageUsage }) {
  if (!usage || !usage.totalTokens) return null
  const hit = hitRateOf(usage)
  return (
    <span className="select-none text-[10.5px] text-ink-faint" title={usage.estimated ? t('The server returned no usage; estimated from character counts') : undefined}>
      {`↑${formatTokens(usage.contextTokens)} ↓${formatTokens(usage.outputTokens)}`}
      {hit !== null && t(' · cache {0}', formatPercent(hit))}
      {usage.estimated && t(' · estimated')}
    </span>
  )
}
