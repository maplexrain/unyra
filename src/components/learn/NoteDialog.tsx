import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { StickyNote, Trash2, X } from 'lucide-react'
import type { AnnotationStyle } from '../../learn/types'
import { NO_AUTOFILL } from '../../lib/autofill'
import { useLeaving } from '../../lib/presence'
import { useEscapeKey } from '../../lib/useEscape'
import { t } from '../../i18n'

interface Props {
  /** The annotated word, shown in the title. */
  term: string
  /** Existing content (passed on edit; empty string for new). */
  initial: string
  /** Old annotations may carry styling: keep it as-is, no styling entry in the input box. */
  initialStyle?: AnnotationStyle
  /** Whether in edit mode (decides title and button copy). */
  editing: boolean
  /** Return false means not saved (the parent intercepts, e.g. the term is no longer in the body): the input area stays put. */
  onSubmit: (body: string, style: AnnotationStyle | undefined) => boolean | void
  onCancel: () => void
  /** In edit mode, the annotation can be deleted directly. */
  onDelete?: () => void
  /** Caret point on selection release (viewport coords); the popup opens at its lower-right with edge avoidance. */
  anchor?: { x: number; y: number }
}

const EXIT_MS = 180

/**
 * Annotation input box: title, body and save only.
 * The text-effect menu is removed; styling already on old annotations comes back as-is and is not
 * edited in the window.
 */
export default function NoteDialog({
  term,
  initial,
  initialStyle,
  editing,
  onSubmit,
  onCancel,
  onDelete,
  anchor,
}: Props) {
  const { leaving, close, leaveThen } = useLeaving(onCancel, EXIT_MS)
  const [value, setValue] = useState(initial)
  /*
   * Styling is passed through as legacy data only: without a settings menu, saving must not wash
   * off the user's original style. There is no setStyle here; the annotation window itself no
   * longer produces new styling.
   */
  const style = initialStyle ?? {}
  const areaRef = useRef<HTMLTextAreaElement | null>(null)
  const popRef = useRef<HTMLDivElement | null>(null)

  /*
   * The popup appears at the lower-right of the point; if it does not fit on the right / bottom,
   * push the whole thing left / up so it is never clipped or squeezed out of shape by the viewport
   * edge. Without a point (e.g. editing a floating annotation, opened via Vim command) fall back
   * to the viewport lower-right — still 'opens from lower-right', not pushed up from the document
   * bottom.
   */
  useLayoutEffect(() => {
    const el = popRef.current
    if (!el) return
    const vw = window.innerWidth
    const vh = window.innerHeight
    const w = el.offsetWidth
    const h = el.offsetHeight
    const ax = anchor?.x ?? vw - 24
    const ay = anchor?.y ?? vh - 24
    let left = ax + 8
    let top = ay + 8
    if (left + w > vw - 12) left = vw - w - 12
    if (top + h > vh - 12) top = vh - h - 12
    left = Math.max(12, left)
    top = Math.max(12, top)
    el.style.left = `${left}px`
    el.style.top = `${top}px`
  }, [anchor?.x, anchor?.y])

  // Focus the input box and place the caret at the end.
  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])

  useEscapeKey(close)

  const canSubmit = value.trim().length > 0
  const submit = () => {
    if (!canSubmit || leaving) return
    leaveThen(() => onSubmit(value.trim(), Object.keys(style).length ? style : undefined))
  }

  return (
    <div
      ref={popRef}
      style={{ left: -9999, top: -9999 }}
      className={`no-print fixed z-40 w-[min(520px,calc(100vw-24px))] transition-all duration-200 ease-out ${
        leaving ? 'pointer-events-none translate-y-2 opacity-0' : 'translate-y-0 opacity-100'
      }`}
    >
      <div
        role="dialog"
        aria-label={t('Annotation: {0}', term)}
        className="relative flex max-h-[calc(100vh-24px)] w-full flex-col overflow-y-auto rounded-2xl border border-line-strong/60 bg-[color-mix(in_srgb,var(--color-card,#1a1b26)_95%,transparent)] shadow-[0_20px_50px_rgba(0,0,0,0.28),0_0_0_1px_rgba(255,255,255,0.06)] backdrop-blur-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-line/40 px-4 pb-2.5 pt-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-seal/12 text-seal ring-1 ring-seal/20">
              <StickyNote size={13} />
            </span>
            <h2 className="whitespace-nowrap text-[13px] font-semibold tracking-tight text-ink">
              {editing ? t('Edit annotation') : t('Add annotation')}
            </h2>
            <span
              className="max-w-[220px] truncate rounded-full border border-seal/20 bg-seal/10 px-2 py-0.5 text-[11px] font-medium text-seal"
              title={term}
            >
              {term}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {editing && onDelete && (
              <button
                type="button"
                onClick={() => leaveThen(onDelete)}
                className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] text-rose-500/90 transition hover:bg-rose-500/10 hover:text-rose-500"
              >
                <Trash2 size={12} />
                <span>{t('Delete')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={close}
              className="rounded-lg px-2.5 py-1 text-[12px] text-ink-soft transition hover:bg-line/50 hover:text-ink"
            >
              {t('Cancel')}
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={!canSubmit}
              className="rounded-lg bg-seal px-3.5 py-1 text-[12px] font-medium text-white shadow-sm transition hover:brightness-105 active:scale-95 disabled:pointer-events-none disabled:opacity-40"
            >
              {editing ? t('Save') : t('Add')}
            </button>
            <button
              type="button"
              title={t('Close (Esc)')}
              onClick={close}
              className="flex h-6 w-6 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/60 hover:text-ink"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="px-4 pb-3 pt-2.5">
          <textarea
            ref={areaRef}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                submit()
              }
            }}
            rows={5}
            placeholder={t('Write annotations and thoughts… Markdown and $LaTeX$ supported')}
            className="w-full resize-none rounded-xl border border-line/60 bg-paper/60 px-3 py-2.5 text-[13px] leading-relaxed text-ink outline-none transition placeholder:text-ink-faint focus:border-seal/60 focus:bg-paper/90 focus:ring-2 focus:ring-seal/15"
            {...NO_AUTOFILL}
          />
          <div className="mt-1.5 flex items-center justify-between text-[10px] text-ink-faint">
            <span>{t('Ctrl+Enter to save')}</span>
            <span>{t('Esc to close')}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
