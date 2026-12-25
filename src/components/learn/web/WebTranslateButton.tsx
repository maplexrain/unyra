/**
 * The 'translate whole page' entry on the 40px left toolbar.
 *
 * The button draws its own progress ring: while extracting / translating the ring follows
 * done/total and the icon spins; the hover tip explains in text whether translation is
 * running and which segment it is on. Before it starts, no ring appears; the tip offers two
 * launch entries, AI / instant (same actions as the address-bar menu), plus a global
 * 'auto-translate when opening web pages' toggle at the bottom.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Bot, CheckCircle2, Eye, Languages, Loader2, Trash2, TriangleAlert, Wand2, Zap } from 'lucide-react'
import { t } from '../../../i18n'
import type { TranslationEngine } from '../../../learn/web/translator'
import type { PageTranslateProgress, WebTranslateRail } from './webTranslateProgress'

/** Same leave-mouse grace period as the annotation stats tip: moving from the button to the card should not flicker away */
const LEAVE_GRACE_MS = 180

const RING_R = 12.5
const RING_C = 2 * Math.PI * RING_R

function StatusIcon({ progress }: { progress: PageTranslateProgress | null }): ReactNode {
  const cls = 'h-3.5 w-3.5 shrink-0'
  if (!progress) return <Languages className={cls} />
  if (progress.phase === 'extracting' || progress.phase === 'translating') {
    return <Loader2 className={`${cls} animate-spin`} />
  }
  if (progress.phase === 'done') return <CheckCircle2 className={cls} />
  return <TriangleAlert className={cls} />
}

function statusText(progress: PageTranslateProgress | null): string {
  if (!progress) return t('Full-page translation has not started')
  if (progress.phase === 'extracting') return t('Extracting page content…')
  if (progress.phase === 'translating') return t('Translating paragraph {0} / {1}', progress.done, progress.total)
  if (progress.phase === 'error') return t('Translation failed')
  if (progress.total === 0) return t('No foreign-language content on this page')
  return t('{0} paragraphs translated', progress.total)
}

function statusLabel(progress: PageTranslateProgress | null): string {
  if (!progress) return t('Not started')
  if (progress.phase === 'extracting' || progress.phase === 'translating') return t('Translating')
  if (progress.phase === 'error') return t('Failed')
  return t('Translation completed')
}

export function WebTranslateButton({
  progress,
  isObserving,
  autoEnabled = true,
  onToggleAuto,
  onTranslate,
  onClear,
}: WebTranslateRail) {
  const [open, setOpen] = useState(false)
  const leaveTimer = useRef<number | undefined>(undefined)
  const active = progress?.phase === 'extracting' || progress?.phase === 'translating'
  const total = progress?.total ?? 0
  const done = progress?.done ?? 0
  const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : 0

  useEffect(
    () => () => {
      if (leaveTimer.current !== undefined) window.clearTimeout(leaveTimer.current)
    },
    [],
  )

  const openNow = () => {
    if (leaveTimer.current !== undefined) {
      window.clearTimeout(leaveTimer.current)
      leaveTimer.current = undefined
    }
    setOpen(true)
  }

  const closeSoon = () => {
    if (leaveTimer.current !== undefined) return
    leaveTimer.current = window.setTimeout(() => {
      leaveTimer.current = undefined
      setOpen(false)
    }, LEAVE_GRACE_MS)
  }

  const title = progress
    ? t('Full-page translation: {0}', statusText(progress))
    : t('Full-page translation: not started')

  const start = (engine: TranslationEngine) => {
    onTranslate(engine)
  }

  return (
    <div className="relative" onMouseEnter={openNow} onMouseLeave={closeSoon}>
      <button
        type="button"
        title={title}
        aria-label={title}
        aria-expanded={open}
        data-web-translate-button=""
        data-translate-phase={progress?.phase ?? 'idle'}
        onClick={openNow}
        className="relative flex h-7 w-7 items-center justify-center rounded-md text-ink-soft transition hover:bg-line/60 hover:text-ink"
      >
        {progress && (
          <svg
            aria-hidden
            className="pointer-events-none absolute inset-0 h-7 w-7 -rotate-90"
            viewBox="0 0 28 28"
            fill="none"
          >
            <circle cx="14" cy="14" r={RING_R} stroke="currentColor" strokeWidth="1.4" className="text-line-strong/60" />
            <circle
              cx="14"
              cy="14"
              r={RING_R}
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeDasharray={RING_C}
              strokeDashoffset={RING_C * (1 - pct / 100)}
              className={progress.phase === 'error' ? 'text-seal-deep' : 'text-seal'}
              style={{ transition: 'stroke-dashoffset 300ms ease' }}
            />
          </svg>
        )}
        {active ? <Loader2 className="h-4 w-4 animate-spin" /> : <Languages className="h-4 w-4" />}
        {active && (
          <span
            aria-hidden
            className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 animate-ping rounded-full bg-seal"
          />
        )}
      </button>

      {open && (
        <div
          role="tooltip"
          data-web-translate-tip=""
          className="absolute left-full top-0 z-30 ml-2 flex w-[286px] flex-col rounded-none border border-line-strong/80 bg-card/95 shadow-xl backdrop-blur select-none animate-in fade-in zoom-in-95 duration-150"
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-line/60 px-3 py-2">
            <span className="text-[12px] font-semibold tracking-wide text-ink-strong">{t('Full-page translation')}</span>
            <span
              className={`ml-auto inline-flex items-center gap-1 text-[10.5px] ${
                active ? 'text-seal-deep' : progress?.phase === 'error' ? 'text-seal-deep' : 'text-ink-faint'
              }`}
            >
              <StatusIcon progress={progress} />
              {statusLabel(progress)}
            </span>
          </div>

          <div className="px-3 py-2.5">
            <div className="flex items-baseline gap-1.5">
              <span className="text-[11.5px] text-ink-soft">{statusText(progress)}</span>
              {progress && total > 0 && (
                <span className="ml-auto text-[10.5px] tabular-nums text-ink-faint">{pct}%</span>
              )}
            </div>
            {progress && (progress.phase === 'translating' || progress.phase === 'done') && total > 0 && (
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line/80">
                <div
                  className="h-full rounded-full bg-seal transition-[width] duration-300"
                  style={{ width: `${pct}%` }}
                />
              </div>
            )}
            {progress?.phase === 'error' && progress.error && (
              <p className="mt-1 line-clamp-3 text-[10.5px] leading-relaxed text-seal-deep">{progress.error}</p>
            )}
            {isObserving && (
              <p className="mt-2 flex items-center gap-1.5 text-[10.5px] text-emerald-600">
                <Eye className="h-3 w-3" />
                {t('Dynamic observer enabled; new content will be translated')}
              </p>
            )}
          </div>

          <div className="flex flex-col border-t border-line/60 p-1">
            <button
              type="button"
              disabled={active}
              onClick={() => start('ai')}
              className="flex h-7 items-center gap-2 px-2 text-left text-[11.5px] text-ink-soft transition hover:bg-seal/[0.06] hover:text-ink disabled:opacity-40"
            >
              <Bot className="h-3.5 w-3.5 shrink-0" />
              {t('AI deep bilingual translation')}
            </button>
            <button
              type="button"
              disabled={active}
              onClick={() => start('fast')}
              className="flex h-7 items-center gap-2 px-2 text-left text-[11.5px] text-ink-soft transition hover:bg-seal/[0.06] hover:text-ink disabled:opacity-40"
            >
              <Zap className="h-3.5 w-3.5 shrink-0" />
              {t('Fast bilingual translation (free shared)')}
            </button>
            {(progress || isObserving) && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  onClear()
                }}
                className="flex h-7 items-center gap-2 px-2 text-left text-[11.5px] text-ink-faint transition hover:bg-seal/[0.06] hover:text-seal-deep"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                {t('Clear page translation')}
              </button>
            )}
          </div>

          {onToggleAuto && (
            <div className="border-t border-line/60 p-1">
              <button
                type="button"
                onClick={onToggleAuto}
                className="flex h-7 w-full items-center gap-2 px-2 text-left text-[11.5px] text-ink-soft transition hover:bg-seal/[0.06] hover:text-ink"
              >
                <Wand2 className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{t('Auto-translate pages when opened')}</span>
                <span
                  className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${
                    autoEnabled ? 'bg-seal/10 text-seal-deep' : 'bg-line/60 text-ink-faint'
                  }`}
                >
                  {autoEnabled ? t('On') : t('Off')}
                </span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
