/**
 * PDF document find bar (floating panel at the top-right of the page).
 *
 * Three details:
 * - Show progress while scanning ('12 hits · scanning 340/800'): a 1000-page handout takes a
 *   few seconds; without a progress indicator users think the search is unresponsive and
 *   press Enter repeatedly.
 * - Enter goes to the next match, Shift+Enter to the previous; Esc only collapses the bar and
 *   does **not** clear the keyword — pressing Ctrl+F again resumes from the last term.
 * - The input holds focus, but clicking the canvas does not lose the term: the overlay does
 *   not intercept selection or scrolling on the page.
 */
import { memo, useEffect, useRef } from 'react'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { t } from '../../../i18n'

export const PdfFindBar = memo(function PdfFindBar({
  query,
  onQuery,
  onNext,
  onPrev,
  onClose,
  total,
  index,
  scanned,
  numPages,
  running,
}: {
  query: string
  onQuery: (next: string) => void
  onNext: () => void
  onPrev: () => void
  onClose: () => void
  total: number
  index: number
  scanned: number
  numPages: number
  running: boolean
}) {
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  return (
    <div
      data-pdf-find
      className="no-print absolute right-4 top-12 z-30 flex w-[290px] flex-col gap-1 rounded-xl border border-line-strong bg-card/95 px-2.5 py-2 shadow-lg backdrop-blur"
    >
      <div className="flex items-center gap-1.5">
        <Search size={13} className="shrink-0 text-ink-faint" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              if (e.shiftKey) onPrev()
              else onNext()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              onClose()
            }
          }}
          placeholder={t('Find in document')}
          className="h-6 min-w-0 flex-1 bg-transparent text-[12px] text-ink outline-none placeholder:text-ink-faint"
        />
        {query.trim() ? (
          <span className="shrink-0 tabular-nums text-[10.5px] text-ink-faint">
            {total > 0 ? t('{0} / {1}', index || 1, total) : running ? t('Searching') : t('No results')}
          </span>
        ) : null}
        <button
          type="button"
          onClick={onPrev}
          disabled={total <= 0}
          title={t('Previous (Shift+Enter)')}
          className="flex h-6 w-6 shrink-0 items-center justify-center text-ink-soft transition hover:text-ink disabled:opacity-35"
        >
          <ChevronUp size={13} />
        </button>
        <button
          type="button"
          onClick={onNext}
          disabled={total <= 0}
          title={t('Next (Enter)')}
          className="flex h-6 w-6 shrink-0 items-center justify-center text-ink-soft transition hover:text-ink disabled:opacity-35"
        >
          <ChevronDown size={13} />
        </button>
        <button
          type="button"
          onClick={onClose}
          title={t('Close find (Esc)')}
          className="flex h-6 w-6 shrink-0 items-center justify-center text-ink-faint transition hover:text-ink"
        >
          <X size={13} />
        </button>
      </div>
      {running && numPages > 0 ? (
        <span className="tabular-nums text-[10px] text-ink-faint">
          {t('Scanning page {0} / {1}', scanned, numPages)}
        </span>
      ) : null}
    </div>
  )
})
