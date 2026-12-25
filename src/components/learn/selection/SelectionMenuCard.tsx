/**
 * Highlight-selection menu card: the one shared by document pages and PDF pages (browser pages
 * live in the guest page, see shared/webSelectionMenu).
 *
 * It only owns 'what it looks like': selected-text preview on top + close, horizontal actions, the
 * inline annotation input, and the understanding result. 'What happens on click' is passed in by
 * the caller via items / editor / result — the two pages have different state machines and are not
 * merged here.
 */
import { useEffect, useRef, useState, type ReactNode, type RefObject, type TextareaHTMLAttributes } from 'react'
import { t } from '../../../i18n'
import { SELECTION_METRICS, type SelectionArrow } from '../../../../shared/selectionMenuDefs'

/** Shared rule for action-row buttons: same size / font as the buttons in the injected script. */
export const SELECTION_ITEM_CLASS =
  'flex h-8 items-center gap-1.5 px-2 text-[11.5px] text-ink-soft transition hover:bg-seal/[0.07] hover:text-ink disabled:opacity-40'

/** Menu icons: shape comes from the shared definition; size and stroke are unified here. */
export function SelectionIcon({ paths, size = 13 }: { paths: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: paths }}
    />
  )
}

export interface SelectionMenuItem {
  key: string
  label: string
  title?: string
  icon: ReactNode
  disabled?: boolean
  /** Number key; if omitted, one is filled in by screen position (the nth item gets n). */
  hotkey?: number
  /** Second key borrowed by 'mark' when 'understand' is off-screen (existing behavior on the doc page). */
  hotkeyAlt?: number
  /** Already marked: highlight 'unmark' in the accent color. */
  accent?: boolean
  /** Secondary menu shown while hovering this item (e.g. highlight colors on "mark"). */
  submenu?: ReactNode
  onClick: () => void
}

/** One action button plus its hover-opened secondary menu. */
function SelectionMenuAction({ item, hk }: { item: SelectionMenuItem; hk?: number }) {
  const [open, setOpen] = useState(false)
  const [place, setPlace] = useState<{ side: 'left' | 'right'; align: 'top' | 'bottom' }>({
    side: 'right',
    align: 'top',
  })
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const subRef = useRef<HTMLDivElement | null>(null)
  const closeTimerRef = useRef<number | null>(null)

  const clearClose = () => {
    if (closeTimerRef.current != null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }
  useEffect(() => clearClose, [])
  useEffect(() => {
    if (!open) return
    const sub = subRef.current
    const wrap = wrapRef.current
    if (!sub || !wrap) return
    const r = wrap.getBoundingClientRect()
    const s = sub.getBoundingClientRect()
    const side: 'left' | 'right' =
      r.right + s.width + 8 > window.innerWidth && r.left - s.width - 8 >= 0 ? 'left' : 'right'
    const align: 'top' | 'bottom' =
      r.bottom + s.height > window.innerHeight - 8 && r.top - s.height >= 0 ? 'bottom' : 'top'
    setPlace((prev) => (prev.side === side && prev.align === align ? prev : { side, align }))
  }, [open])

  const openSub = () => {
    clearClose()
    if (item.submenu && !item.disabled) setOpen(true)
  }
  const scheduleClose = () => {
    clearClose()
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null
      setOpen(false)
    }, 180)
  }

  return (
    <div
      ref={wrapRef}
      className="relative flex"
      onMouseEnter={item.submenu ? openSub : undefined}
      onMouseLeave={item.submenu ? scheduleClose : undefined}
    >
      <button
        type="button"
        role="menuitem"
        data-hotkey={hk}
        {...(hk && item.hotkeyAlt ? { 'data-hotkey-alt': item.hotkeyAlt } : {})}
        {...(item.submenu ? { 'aria-haspopup': 'menu', 'aria-expanded': open } : {})}
        title={item.title ? (hk ? t('{0} (press {1})', item.title, hk) : item.title) : undefined}
        onMouseDown={(e) => e.preventDefault()}
        onClick={item.onClick}
        disabled={item.disabled}
        className={`${SELECTION_ITEM_CLASS} ${item.accent ? 'text-seal-deep' : ''}`}
      >
        {item.icon}
        <span>{item.label}</span>
      </button>
      {open && item.submenu ? (
        <div
          ref={subRef}
          role="menu"
          aria-label={t('Highlight color')}
          data-selection-submenu
          className="moji-sel-submenu absolute z-20"
          onMouseDown={(e) => e.preventDefault()}
          style={{
            ...(place.side === 'left' ? { right: 'calc(100% + 5px)' } : { left: 'calc(100% + 5px)' }),
            ...(place.align === 'bottom' ? { bottom: 0 } : { top: 0 }),
          }}
        >
          {item.submenu}
        </div>
      ) : null}
    </div>
  )
}

export interface SelectionMenuEditor {
  value: string
  placeholder: string
  onChange: (value: string) => void
  /** Enter (not in an IME composition state) */
  onEnter: () => void
  /** Esc */
  onEscape: () => void
  onSubmit: () => void
  onCancel: () => void
  submitLabel: string
  submitDisabled: boolean
  textareaRef?: RefObject<HTMLTextAreaElement | null>
  /** Focus on open (when false, the caller handles focus and preventScroll) */
  autoFocus?: boolean
  /** Extra props for the textarea (the doc page disables autocomplete) */
  textareaProps?: TextareaHTMLAttributes<HTMLTextAreaElement>
}

export interface SelectionMenuResult {
  body: ReactNode
  onBack: () => void
  onDone: () => void
}

interface Props {
  /** Selected text (top preview, truncated to two lines) */
  text: string
  onClose: () => void
  /** The card's own enter/exit animation and viewport max-width cap (positioning is the caller's layer) */
  className?: string
  /** Triangle nub pointing at the selected text; side flips with placement */
  arrow?: SelectionArrow | null
  /** Action row; mutually exclusive with editor / result */
  items?: SelectionMenuItem[]
  /** Whether to show number-key hints (only the doc page actually attaches a keyboard listener; the PDF page has none, so don't write a key that does nothing) */
  showHotkeys?: boolean
  editor?: SelectionMenuEditor
  result?: SelectionMenuResult
  error?: string
}

/** The close ×: not from the icon library; both sides are the same shape. */
function CloseIcon() {
  return (
    <svg width={12} height={12} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={1.4} aria-hidden="true">
      <path d="M2.4 2.4l7.2 7.2M9.6 2.4l-7.2 7.2" strokeLinecap="round" />
    </svg>
  )
}

export function SelectionMenuCard({
  text,
  onClose,
  className = '',
  arrow,
  items,
  showHotkeys = true,
  editor,
  result,
  error,
}: Props) {
  // Split out the fields that go into JSX first: when ref and props are mixed in one object,
  // The lint's react/refs misreads `editor.value` as a ref read during render.
  const editorAutoFocus = editor ? editor.autoFocus !== false : true
  const editorRef = editor?.textareaRef
  const editorValue = editor?.value ?? ''
  const editorPlaceholder = editor?.placeholder ?? ''
  const editorSubmitDisabled = editor?.submitDisabled ?? true
  const editorSubmitLabel = editor?.submitLabel ?? ''
  const editorTextareaProps = editor?.textareaProps
  return (
    <div
      role="menu"
      onMouseDown={(e) => e.stopPropagation()}
      style={{ minWidth: SELECTION_METRICS.minWidth, padding: SELECTION_METRICS.pad }}
      className={`relative w-max rounded-lg border border-line-strong bg-card shadow-[0_12px_36px_rgba(31,27,23,0.24)] ${className}`}
    >
      {arrow ? <SelectionArrowShape arrow={arrow} /> : null}
      {/* Top: selected-text preview + close. Same header row as the injected menu on browser pages. */}
      <div className="flex items-start gap-1 px-1.5 pb-1 pt-1">
        <p
          className="min-w-0 flex-1 basis-0 whitespace-pre-wrap break-words leading-relaxed text-ink-faint [overflow-wrap:anywhere]"
          style={{ fontSize: SELECTION_METRICS.previewFont, width: 0, contain: 'inline-size' }}
        >
          {text}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="-mr-0.5 -mt-0.5 shrink-0 p-0.5 text-ink-faint transition hover:text-ink"
          title={t('Close')}
        >
          <CloseIcon />
        </button>
      </div>

      {items && (
        <div className="flex flex-wrap items-center border-t border-line/60 pt-1">
          {items.map((item, i) => {
            // The nth item on screen maps to the nth number key; an explicit hotkey (mark 4) wins when given.
            const hk = showHotkeys ? (item.hotkey ?? i + 1) : undefined
            return <SelectionMenuAction key={item.key} item={item} hk={hk} />
          })}
        </div>
      )}

      {editor && (
        <div
          className="border-t border-line/60"
          style={{ padding: SELECTION_METRICS.editorPaddingY }}
        >
          <textarea
            ref={editorRef}
            autoFocus={editorAutoFocus}
            value={editorValue}
            rows={3}
            placeholder={editorPlaceholder}
            onChange={(e) => editor.onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                editor.onEnter()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                editor.onEscape()
              }
            }}
            style={{
              fontSize: SELECTION_METRICS.bodyFont,
              padding: `${SELECTION_METRICS.editorPaddingY}px ${SELECTION_METRICS.editorPaddingX}px`,
            }}
            className="w-full resize-none border border-line bg-paper/60 leading-relaxed text-ink outline-none focus:border-seal"
            {...editorTextareaProps}
          />
          <div className="mt-1.5 flex items-center justify-end gap-1">
            <button
              type="button"
              onClick={editor.onCancel}
              style={{
                height: SELECTION_METRICS.editorActionHeight,
                padding: `0 ${SELECTION_METRICS.editorPaddingX}px`,
                fontSize: SELECTION_METRICS.itemFont,
              }}
              className="text-ink-faint transition hover:text-ink"
            >
              {t('Back')}
            </button>
            <button
              type="button"
              onClick={editor.onSubmit}
              disabled={editorSubmitDisabled}
              style={{
                height: SELECTION_METRICS.editorActionHeight,
                padding: `0 ${SELECTION_METRICS.editorPaddingX + 2}px`,
                fontSize: SELECTION_METRICS.itemFont,
              }}
              className="bg-seal font-medium text-white transition hover:bg-seal-deep disabled:opacity-40"
            >
              {editorSubmitLabel}
            </button>
          </div>
        </div>
      )}

      {result && (
        <div className="border-t border-line/60 px-2 py-2">
          <div
            className="max-h-[260px] overflow-y-auto whitespace-pre-wrap break-words leading-relaxed text-ink [overflow-wrap:anywhere]"
            style={{ fontSize: SELECTION_METRICS.bodyFont, contain: 'inline-size' }}
          >
            {result.body}
          </div>
          <div className="mt-2 flex items-center justify-between">
            <button
              type="button"
              onClick={result.onBack}
              className="h-7 px-1.5 text-[11px] text-ink-faint transition hover:text-ink"
            >
              {t('Back')}
            </button>
            <button
              type="button"
              onClick={result.onDone}
              className="h-7 px-2 text-[11px] text-ink-soft transition hover:text-ink"
            >
              {t('Got it')}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p
          className="border-t border-warn-deep/30 px-2 py-1.5 break-words text-[11px] leading-relaxed text-warn-deep [overflow-wrap:anywhere]"
          style={{ contain: 'inline-size' }}
        >
          {error}
        </p>
      )}
    </div>
  )
}

/**
 * The little triangle on the card edge: filled with the card color and outlined on the two
 * slanted edges only (its base merges into the card border), so it reads as part of the card.
 */
function SelectionArrowShape({ arrow }: { arrow: SelectionArrow }) {
  const w = SELECTION_METRICS.arrowWidth
  const h = SELECTION_METRICS.arrowHeight
  const up = arrow.side === 'top'
  return (
    <svg
      aria-hidden="true"
      data-selection-arrow={arrow.side}
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      className="pointer-events-none absolute overflow-visible"
      style={{
        left: arrow.x - w / 2 - 1,
        ...(up ? { top: 1 - h } : { bottom: 1 - h, transform: 'rotate(180deg)' }),
      }}
    >
      <path d={`M${w / 2} 0.5 L${w - 0.5} ${h} L0.5 ${h} Z`} fill="var(--color-card)" />
      <path
        d={`M0.5 ${h} L${w / 2} 0.5 L${w - 0.5} ${h}`}
        fill="none"
        stroke="var(--color-line-strong)"
        strokeWidth={1}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
