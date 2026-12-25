/**
 * The status row under the composer (AgentPanel): turns / output speed / cumulative tokens /
 * context usage.
 *
 * Data is derived by AgentPanel (only it knows messages and the live tally); this component
 * only owns layout. The context ring used to hang next to the 'provider · model' chip at the
 * composer's bottom-right; in 2026-11 it moved here: it is the same kind of thing as the numbers
 * on the left (all 'this conversation's tally'), while that bottom-right button row must be
 * kept for actions.
 */

import { MessagesSquare, Sigma, Zap } from 'lucide-react'
import type { MessageUsage } from '../../../agent/types'
import { formatTokens } from '../../../lib/usage'
import ContextRing from '../ContextRing'
import { t } from '../../../i18n'

/**
 * The three numbers on the right of the status row: turns / output speed / cumulative tokens.
 *
 * One row of 12px gray text; each item takes its natural width, laid left to right (speed and
 * total take no space when there is no data); the whole block is hidden until the first reply
 * exists. Each item has a title: hover shows its definition.
 * It lives in AgentPanel's status row (same row as 'tutoring now'); row spacing is managed by
 * that row uniformly.
 */
export function PaceStrip({
  turns,
  tps,
  tokens,
  usages,
}: {
  turns: number
  tps: number | null
  tokens: number
  /** Per-turn usage: the ring computes context usage from it (see ContextRing) */
  usages: MessageUsage[]
}) {
  if (turns <= 0) return null
  return (
    <div className="flex shrink-0 items-center gap-3.5 text-[12px] leading-none text-ink-faint tabular-nums">
      <span title={t('Tutor replies in this conversation')} className="flex items-center gap-1.5">
        <MessagesSquare size={12} className="shrink-0" />
        {t('{0} turns', turns)}
      </span>
      {tps !== null && (
        <span title={t('Current output speed: live throughput of the last few seconds (replaced by the exact average of that hop once the request ends)')} className="flex items-center gap-1.5">
          <Zap size={12} className="shrink-0 text-seal/70" />
          {tps} tok/s
        </span>
      )}
      {tokens > 0 && (
        <span title={t('Tokens spent in this conversation so far (input + output)')} className="flex items-center gap-1.5">
          <Sigma size={12} className="shrink-0" />
          {formatTokens(tokens)}
        </span>
      )}
      {/* Context usage: right after the cumulative token — 'how much spent' and 'how much room left' are two sides of the same thing */}
      <ContextRing usages={usages} />
    </div>
  )
}
