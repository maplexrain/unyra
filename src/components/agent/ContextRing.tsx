/**
 * Context usage ring: hangs in the status row under the composer (right of cumulative tokens),
 * so how full this conversation is shows at a glance.
 *
 * The numerator is the latest reply's input amount (= the size the next message will send); the
 * denominator is the model's context window. When the window is not filled in, no percentage is
 * computed — only a gray ring: better to show nothing than a number that looks certain but is
 * wrong.
 *
 * The hover-expanded popover gives three things: context progress bar, this conversation's
 * cumulative tokens, average cache hit rate. The average is **weighted by input amount**, not the
 * arithmetic mean of per-message hit rates: a message that sends one line and one that reads a
 * whole document clearly should not carry the same weight.
 */
import type { MessageUsage } from '../../agent/types'
import { averageHitRate, contextRatio, formatPercent, formatTokens, totalUsage } from '../../lib/usage'
import { usePresence } from '../../lib/presence'
import { t } from '../../i18n'

/**
 * Ring size: outer diameter 12, stroke width 1.5.
 *
 * It now lives in the bottom status row (the turns / speed / cumulative-tokens row, see
 * PaceStrip); the icons on that row are all lucide 12px — the ring is measured by the same
 * definition so the row lines up (it is the only shape in this row that cannot shrink by size:
 * stroke width scales with the outer diameter, 16/2 down to 12/1.5).
 */
const SIZE = 12
const STROKE = 1.5
const RADIUS = (SIZE - STROKE) / 2
const CIRC = 2 * Math.PI * RADIUS

/** The higher the usage, the louder the warning: past half turns yellow, past ninety percent red */
function ratioColor(ratio: number): string {
  if (ratio >= 0.9) return 'var(--color-seal)'
  if (ratio >= 0.5) return 'var(--color-warn)'
  return 'var(--color-ok)'
}

export default function ContextRing({ usages }: { usages: MessageUsage[] }) {
  // The expanded state is handed entirely to usePresence: it owns both 'render or not' and the enter/exit animation
  const { open, setOpen, mounted, closing } = usePresence(false, 150)
  const totals = totalUsage(usages)
  const ratio = totals ? contextRatio(totals) : null
  const percent = ratio === null ? 0 : Math.round(ratio * 100)

  const avg = totals ? averageHitRate(totals) : null

  return (
    <div className="relative flex items-center" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      {/* The visible box is the ring's own 12px (same height as the row's icons, so the row is not stretched); the clickable area is extended to 24px by a transparent pseudo-element (before:-inset-1.5) — it takes no layout space and does not make the status row grow. */}
      <button
        type="button"
        aria-label={ratio === null ? t('Context usage unknown') : t('Context {0}% used', percent)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="relative flex h-3 w-3 items-center justify-center text-ink-faint before:absolute before:-inset-1.5 before:content-['']"
      >
        <svg width={SIZE} height={SIZE} viewBox={'0 0 ' + SIZE + ' ' + SIZE} className="-rotate-90">
          <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" strokeWidth={STROKE} className="stroke-line" />
          {ratio !== null && ratio > 0 && (
            <circle
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={RADIUS}
              fill="none"
              strokeWidth={STROKE}
              strokeLinecap="round"
              stroke={ratioColor(ratio)}
              strokeDasharray={CIRC * ratio + ' ' + CIRC}
            />
          )}
        </svg>
      </button>

      {/* Both open and mounted are needed: the former decides 'should it show', the latter lets the exit animation finish */}
      {open && mounted && totals && (
        <div
          className={
            'absolute right-0 bottom-full z-30 mb-2 w-60 rounded-xl border border-line bg-card p-3 shadow-lg ' +
            (closing ? 'moji-bloom-up-out' : 'moji-bloom-up')
          }
        >
          <div className="flex items-baseline justify-between">
            <span className="text-[11.5px] font-medium text-ink-strong">{t('Context usage')}</span>
            <span className="text-[11.5px] text-ink-soft">
              {ratio === null ? t('window unknown') : formatPercent(ratio)}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-line">
            <div
              className="h-full rounded-full transition-[width]"
              style={{ width: percent + '%', background: ratioColor(ratio ?? 0) }}
            />
          </div>
          <div className="mt-1 text-[10.5px] text-ink-faint">
            {formatTokens(totals.contextTokens)} / {totals.contextWindow ? formatTokens(totals.contextWindow) : t('not set')} token
          </div>

          <div className="my-2 border-t border-line" />

          <Line label={t('Input in this conversation')} value={formatTokens(totals.input) + ' token'} />
          <Line label={t('Output in this conversation')} value={formatTokens(totals.output) + ' token'} />
          <Line label={t('Avg. cache hit')} value={avg === null ? '—' : formatPercent(avg)} />
          <p className="mt-1 text-[10px] leading-relaxed text-ink-faint">
            {t('Weighted by the input size of each request: every hop in an orchestration round counts (total hits ÷ total input), instead of averaging only the last reply of each round.')}
          </p>
          {totals.estimated && (
            <p className="mt-1.5 text-[10px] leading-relaxed text-ink-faint">
              {t('Some figures are estimates from requests where the server returned no usage')}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between py-0.5">
      <span className="text-[10.5px] text-ink-faint">{label}</span>
      <span className="text-[11px] text-ink-soft">{value}</span>
    </div>
  )
}
