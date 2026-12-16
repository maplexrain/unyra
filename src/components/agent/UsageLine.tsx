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
    <span className="select-none text-[10.5px] text-ink-faint" title={usage.estimated ? t('服务端未返回用量，这里是按字数估算的') : undefined}>
      {`↑${formatTokens(usage.contextTokens)} ↓${formatTokens(usage.outputTokens)}`}
      {hit !== null && t(' · 缓存 {0}', formatPercent(hit))}
      {usage.estimated && t(' · 估算')}
    </span>
  )
}
