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
      <span title={t('这个对话里导师回复的轮数')} className="flex items-center gap-1.5">
        <MessagesSquare size={12} className="shrink-0" />
        {t('{0} 轮', turns)}
      </span>
      {tps !== null && (
        <span title={t('当前输出速度：最近几秒的实时吞吐（请求结束后换成该跳的精确平均）')} className="flex items-center gap-1.5">
          <Zap size={12} className="shrink-0 text-seal/70" />
          {tps} tok/s
        </span>
      )}
      {tokens > 0 && (
        <span title={t('这个对话累计消耗的 token（输入 + 输出）')} className="flex items-center gap-1.5">
          <Sigma size={12} className="shrink-0" />
          {formatTokens(tokens)}
        </span>
      )}
      {/* Context usage: right after the cumulative token — 'how much spent' and 'how much room left' are two sides of the same thing */}
      <ContextRing usages={usages} />
    </div>
  )
}
