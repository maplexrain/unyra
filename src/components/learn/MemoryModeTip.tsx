import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { rerollMemorySeed, setMemoryPercent, subscribeMemoryMode, type MemoryModeState } from '../../lib/memoryMode'
import { t } from '../../i18n'

/**
 * Hover tip for memory mode (the memory-mode button in DocFloat): one slider sets the coverage
 * range (far left = covers no element, far right = full coverage) plus a reshuffle button that
 * reseeds and re-randomizes the mask. Seed and range are stored per document (localStorage),
 * so reopening the app keeps the same mask.
 */
export default function MemoryModeTip({ docKey, state }: { docKey: string; state: MemoryModeState }) {
  // state only serves as the initial mount value; every later change (slider, reshuffle, toggle) flows back through the broadcast, and the subscription follows on its own
  const [view, setView] = useState<MemoryModeState>(state)
  useEffect(() => subscribeMemoryMode((key, s) => {
    if (key === docKey) setView(s)
  }), [docKey])

  return (
    <div
      role="tooltip"
      className="absolute left-full top-0 ml-2 z-30 w-64 rounded-none border border-line-strong/80 bg-card/95 p-3 shadow-xl backdrop-blur select-none animate-in fade-in zoom-in-95 duration-150"
    >
      <div className="flex items-center justify-between border-b border-line/60 pb-2">
        <span className="text-[12px] font-semibold tracking-wide text-ink-strong">{t('Memory mode')}</span>
        <span className="font-mono text-[10.5px] text-seal">{view.percent}%</span>
      </div>

      <div className="py-2 text-[11px] leading-relaxed text-ink-faint">
        {t('Splits text into chunks and masks some; hover a mask to reveal it. Left shows all, right masks all.')}
      </div>

      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={view.percent}
        onChange={(e) => setMemoryPercent(docKey, Number(e.target.value))}
        className="w-full cursor-pointer accent-seal"
        aria-label={t('Coverage')}
      />
      <div className="flex justify-between text-[10px] text-ink-faint">
        <span>{t('No masking')}</span>
        <span>{t('Full masking')}</span>
      </div>

      <button
        type="button"
        onClick={() => rerollMemorySeed(docKey)}
        className="mt-1 flex w-full items-center justify-between border border-line px-2.5 py-1.5 text-[11.5px] font-medium text-ink-soft transition hover:border-seal/60 hover:bg-seal/10 hover:text-ink-strong cursor-pointer"
        title={t('Reshuffle masks with a new random seed (same coverage)')}
      >
        <span className="flex items-center gap-1.5">
          <RefreshCw size={13} className="text-seal" />
          <span>{t('Reshuffle')}</span>
        </span>
        <span className="font-mono text-[10px] text-ink-faint">{view.seed.toString(16).padStart(8, '0').slice(0, 8)}</span>
      </button>
    </div>
  )
}
