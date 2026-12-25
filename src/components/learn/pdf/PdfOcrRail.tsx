/**
 * 40px left toolbar for PDFs (2026-12-07): same scheme as the web tab's AnnotRail, taking no
 * body column.
 *
 * The first button is annotation stats, in the same entry order as document / web tabs; the
 * second is OCR progress: a ring on the button shows the processed ratio, and hovering
 * expands per-page status, counts, and jump-to-page entries in the right-side tip — the old
 * 228px sidebar collapsed into here, so the reading area no longer gives up width for
 * progress. The third button is 'view recognition details for this page', the same diagnostic
 * entry as the context menu.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AlertTriangle, Check, FileText, Loader2, ScanSearch } from 'lucide-react'
import { t } from '../../../i18n'
import type { Annotation } from '../../../learn/types'
import { AnnotStatsButton } from '../AnnotStatsTip'
import { SideRail } from '../surface/SideRail'
import {
  getOcrProgress,
  getOcrProgressVersion,
  subscribeOcrProgress,
  summarizeOcrProgress,
  type OcrPagePhase,
  type OcrPageState,
} from '../../../lib/ocr/ocrProgress'

export const PDF_RAIL_W = 40
const LEAVE_GRACE_MS = 180
const RING_R = 12.5
const RING_C = 2 * Math.PI * RING_R

const PHASE_LABEL: Record<OcrPagePhase, string> = {
  idle: 'Not processed',
  vector: 'Native text',
  queued: 'Queued',
  running: 'Recognizing',
  done: 'Attached',
  textOnly: 'Text only',
  empty: 'No text',
  error: 'Failed',
  off: 'Not connected',
}

const DOT_CLASS: Record<OcrPagePhase, string> = {
  idle: 'bg-line-strong/50',
  vector: 'bg-emerald-500',
  queued: 'bg-amber-500',
  running: 'bg-seal animate-pulse',
  done: 'bg-emerald-500',
  textOnly: 'bg-amber-500',
  empty: 'bg-ink-faint/40',
  error: 'bg-rose-500',
  off: 'bg-ink-faint/40',
}

function formatMs(ms: number | undefined): string {
  if (!ms || ms < 0) return ''
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`
  return `${Math.floor(ms / 60_000)}m${Math.round((ms % 60_000) / 1000)}s`
}

function phaseDetail(state: OcrPageState, now: number): string {
  if (state.phase === 'queued' && state.queuedAt) return formatMs(now - state.queuedAt)
  if (state.phase === 'running' && state.startedAt) return formatMs(now - state.startedAt)
  if (state.phase === 'done' || state.phase === 'vector') return formatMs(state.ms)
  if (state.phase === 'textOnly') return t('No coordinates')
  if (state.phase === 'error') return t('Failed')
  return ''
}

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="flex items-center justify-between border border-line/60 bg-card/60 px-2 py-1">
      <span className="text-[10.5px] text-ink-faint">{label}</span>
      <span className={`text-[11px] font-mono tabular-nums ${tone}`}>{value}</span>
    </div>
  )
}

interface Props {
  docPath: string
  numPages: number
  currentPage: number
  onSelectPage: (pageNum: number) => void
  onInspectOcr: (pageNum: number) => void
  /** Highlight annotations for this PDF: the same set as the left-rail annotation stats button and web tabs (located by page number) */
  annotations: Annotation[]
  onLocateAnnotation: (a: Annotation) => void
  onEditAnnotation?: (a: Annotation) => void
  onDeleteAnnotation?: (a: Annotation) => void
}

export function PdfOcrRail({
  docPath,
  numPages,
  currentPage,
  onSelectPage,
  onInspectOcr,
  annotations,
  onLocateAnnotation,
  onEditAnnotation,
  onDeleteAnnotation,
}: Props) {
  useSyncExternalStore(
    subscribeOcrProgress,
    () => getOcrProgressVersion(docPath),
    () => 0,
  )
  const doc = getOcrProgress(docPath)
  const summary = summarizeOcrProgress(doc)
  const hasLive = summary.active > 0
  const [now, setNow] = useState(() => Date.now())
  const [open, setOpen] = useState(false)
  const leaveTimer = useRef<number | undefined>(undefined)
  const listRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!hasLive) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [hasLive])

  useEffect(
    () => () => {
      if (leaveTimer.current !== undefined) window.clearTimeout(leaveTimer.current)
    },
    [],
  )

  useEffect(() => {
    if (!open) return
    const el = listRef.current?.querySelector(`[data-ocr-page="${currentPage}"]`) as HTMLElement | null
    el?.scrollIntoView({ block: 'nearest' })
  }, [currentPage, open])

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

  const pct = summary.total > 0 ? Math.round((summary.settled / summary.total) * 100) : 0
  const pages = Array.from({ length: numPages }, (_, i) => i + 1)
  const title = t('OCR progress: {0}/{1} pages processed', summary.settled, summary.total)

  return (
    <SideRail variant="overlay" width={PDF_RAIL_W} attrs={{ 'data-pdf-ocr-rail': '' }}>
      {/* Annotation stats: first toolbar button, same entry order as document / web tabs; clicking an entry jumps by pageNum */}
      <AnnotStatsButton
        variant="rail"
        annotations={annotations}
        onLocate={onLocateAnnotation}
        onEdit={onEditAnnotation}
        onDelete={onDeleteAnnotation}
      />

      <div className="relative" onMouseEnter={openNow} onMouseLeave={closeSoon}>
        <button
          type="button"
          title={title}
          aria-label={title}
          aria-expanded={open}
          onClick={openNow}
          className="relative flex h-7 w-7 items-center justify-center text-ink-soft transition hover:bg-line/60 hover:text-ink"
        >
          <svg aria-hidden className="pointer-events-none absolute inset-0 h-7 w-7 -rotate-90" viewBox="0 0 28 28" fill="none">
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
              className={summary.error > 0 ? 'text-seal-deep' : 'text-seal'}
              style={{ transition: 'stroke-dashoffset 300ms ease' }}
            />
          </svg>
          {hasLive ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
          {hasLive && <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 animate-ping rounded-full bg-seal" />}
        </button>

        {open && (
          <div
            role="tooltip"
            data-pdf-ocr-tip=""
            className="absolute left-full top-0 z-40 ml-2 flex max-h-[min(560px,calc(100vh-120px))] w-[286px] flex-col rounded-none border border-line-strong/80 bg-card/95 shadow-xl backdrop-blur animate-in fade-in zoom-in-95 duration-150"
          >
            <div className="flex shrink-0 items-center gap-2 border-b border-line/60 px-3 py-2">
              <span className="text-[12px] font-semibold tracking-wide text-ink-strong">{t('OCR progress')}</span>
              <span className="text-[10.5px] font-mono text-ink-faint">
                {summary.settled}/{summary.total}
              </span>
              <span className="ml-auto text-[10.5px] text-ink-faint">
                {summary.active > 0 ? t('{0} pages in progress', String(summary.active)) : t('Queue idle')}
              </span>
            </div>

            <div className="shrink-0 border-b border-line/70 px-3 py-2.5">
              <div className="mb-1 flex items-center justify-between text-[10.5px] text-ink-faint">
                <span>{t('{0}% processed', String(pct))}</span>
                <span>
                  {t('Page {0}', String(currentPage))}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden bg-line/60">
                <div className="h-full bg-seal transition-[width] duration-300" style={{ width: `${pct}%` }} />
              </div>
              <div className="mt-2 grid grid-cols-2 gap-1">
                <Stat label={t('Copyable')} value={summary.ready} tone="text-emerald-600" />
                <Stat label={t('Recognizing')} value={summary.active} tone="text-seal" />
                <Stat label={t('Text only')} value={summary.textOnly} tone="text-amber-600" />
                <Stat label={t('Failed')} value={summary.error} tone="text-rose-500" />
              </div>
            </div>

            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto">
              {pages.map((pageNum) => {
                const state = doc?.pages.get(pageNum) ?? { phase: 'idle' as const }
                const active = state.phase === 'queued' || state.phase === 'running'
                const detail = phaseDetail(state, now)
                return (
                  <button
                    key={pageNum}
                    type="button"
                    data-ocr-page={pageNum}
                    onClick={() => {
                      onSelectPage(pageNum)
                      setOpen(false)
                    }}
                    title={
                      state.note
                        ? `${t('Page {0}', String(pageNum))} · ${t(PHASE_LABEL[state.phase])} · ${state.note}`
                        : `${t('Page {0}', String(pageNum))} · ${t(PHASE_LABEL[state.phase])}`
                    }
                    className={`flex w-full items-center gap-2 border-l-2 px-3 py-1.5 text-left transition ${
                      pageNum === currentPage ? 'border-seal bg-seal/10' : 'border-transparent hover:bg-card/60'
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT_CLASS[state.phase]}`} />
                    <span className="w-9 shrink-0 font-mono text-[10.5px] tabular-nums text-ink-faint">P{pageNum}</span>
                    <span
                      className={`min-w-0 flex-1 truncate text-[11px] ${
                        active
                          ? 'font-medium text-ink-strong'
                          : state.phase === 'done' || state.phase === 'vector'
                            ? 'text-ink-soft'
                            : 'text-ink-faint'
                      }`}
                    >
                      {t(PHASE_LABEL[state.phase])}
                    </span>
                    {active ? (
                      <Loader2 size={11} className="shrink-0 animate-spin text-seal" />
                    ) : state.phase === 'done' || state.phase === 'vector' ? (
                      <Check size={11} className="shrink-0 text-emerald-600" />
                    ) : state.phase === 'textOnly' || state.phase === 'error' ? (
                      <AlertTriangle size={11} className="shrink-0 text-amber-500" />
                    ) : null}
                    <span className="w-10 shrink-0 text-right font-mono text-[9.5px] tabular-nums text-ink-faint">
                      {detail}
                    </span>
                  </button>
                )
              })}
            </div>

            <div className="shrink-0 border-t border-line/60 p-1">
              <button
                type="button"
                onClick={() => {
                  onInspectOcr(currentPage)
                  setOpen(false)
                }}
                className="flex h-7 w-full items-center gap-2 px-2 text-left text-[11.5px] text-ink-soft transition hover:bg-seal/[0.06] hover:text-ink"
              >
                <ScanSearch size={13} className="shrink-0" />
                {t('View page recognition details')}
              </button>
            </div>

            <div className="shrink-0 border-t border-line/70 px-3 py-2 text-[9.5px] leading-relaxed text-ink-faint">
              {t('Green=text layer available; yellow=queued/text-only; red=failed. Click a page number to jump.')}
            </div>
          </div>
        )}
      </div>

      <button
        type="button"
        title={t('Inspect OCR result of this page')}
        onClick={() => onInspectOcr(currentPage)}
        className="flex h-7 w-7 items-center justify-center text-ink-soft transition hover:bg-line/60 hover:text-ink"
      >
        <ScanSearch size={14} />
      </button>
    </SideRail>
  )
}
