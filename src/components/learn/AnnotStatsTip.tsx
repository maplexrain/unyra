/**
 * Floating tip for 'annotation stats': pops up on hovering the toolbar button, closes
 * on leaving (or clicking elsewhere).
 *
 * It is **not** a full-column panel: just a card next to the button, listing all marks
 * on this document / this page (color bar, term, two-line summary); click an entry to
 * locate, pen to edit, trash to delete. The list splits into tabs by type, showing one
 * kind at a time, no repeated type badge at row end. Shared by document page and web tab
 * (the difference is only which toolbar the button follows, see variant).
 *
 * All styling lives in styles/annotation.css's .annot-*: each of the three marks has a
 * `--k`, background and text color are color-mixed from it, following the theme; here we
 * only attach class names.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Annotation } from '../../learn/types'
import { annotationDomKey } from '../../learn/annotationModel'
import { t } from '../../i18n'
import { renderInline } from '../../lib/markdown'

/** Wait this long after the mouse leaves button and card before counting it as truly gone (the gap between the two must not make the tip flicker away) */
const LEAVE_GRACE_MS = 480

export function AnnotStatsIcon({ size = 16 }: { size?: number }): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 4.2h12M3 9h12M3 13.8h7" />
      <circle cx="14" cy="13.8" r="1.6" />
    </svg>
  )
}

function IconPencil(): ReactNode {
  return (
    <svg width="13" height="13" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="m4 13.9.7-3.3 7.1-7.1 2.6 2.6-7.1 7.1-3.3.7Z" />
      <path d="m10.8 4.5 2.7 2.7" />
    </svg>
  )
}

function IconTrash(): ReactNode {
  return (
    <svg width="13" height="13" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 5.2h11M7 5.2V3.6h4v1.6M5 5.2l.7 9.2h6.6l.7-9.2" />
      <path d="M7.6 8v4M10.4 8v4" />
    </svg>
  )
}

type AnnotKind = 'mark' | 'note' | 'understand'

/** One color for all three annotation kinds (same palette as web DOM marks and doc-page highlights) */
function kindOf(a: Annotation): AnnotKind {
  if (a.kind === 'understand') return 'understand'
  return (a.body ?? '').trim() ? 'note' : 'mark'
}

const KINDS: AnnotKind[] = ['mark', 'note', 'understand']
const KIND_LABEL: Record<AnnotKind, string> = { mark: 'Highlight', note: 'Annotate', understand: 'Explain' }

/** Anchor for the topology-card button's popup (units: plane-local pixels, already divided by the camera zoom) */
interface CardAnchor {
  side: 'right' | 'left'
  /** Distance from the button edge to the card edge plus a gap: clears the protruding wire handle */
  offset: number
  /** Offset of the card top relative to the button top: aligns the panel top with the card top */
  top: number
}

/** Gap between panel and card: space kept from the card right edge so the panel does not cover the wire handle */
const CARD_GAP = 16

/**
 * The stats panel on the topology card anchors at the **card's top-right corner**, not the
 * button's right edge: the button sits against the card right edge, so popping from that edge
 * would land on the card border and wire handle, and the top edge would not line up either.
 * Real geometry is measured here (getBoundingClientRect returns screen pixels; divide by the
 * camera zoom to get back plane-local coordinates).
 */
function measureCardAnchor(button: HTMLButtonElement): CardAnchor | null {
  const wrap = button.parentElement
  const card = button.closest<HTMLElement>('[data-node-id]')
  if (!wrap || !card) return null
  const b = button.getBoundingClientRect()
  const c = card.getBoundingClientRect()
  const zoom = wrap.offsetWidth > 0 ? b.width / wrap.offsetWidth : 1
  const side = b.right + 308 > window.innerWidth ? 'left' : 'right'
  return {
    side,
    offset: (side === 'right' ? c.right - b.right : b.left - c.left) / zoom + CARD_GAP,
    top: (c.top - b.top) / zoom,
  }
}

export interface AnnotStatsTipProps {
  annotations: Annotation[]
  onLocate: (a: Annotation) => void
  /** Edit this entry: in document / web tabs the editor box opens directly; topology cards open the tab first and the page consumes it */
  onEdit?: (a: Annotation) => void
  /** Omit for read-only: the stats list on a topology card does not edit source data directly */
  onDelete?: (a: Annotation) => void
  /** Card pops left when on the right side of the canvas, so the list is not clipped by the viewport */
  side?: 'right' | 'left'
  /** Which toolbar it hangs on: the document page one has square corners, and the card follows with slightly rounded corners */
  variant?: 'doc' | 'rail' | 'card'
  /** Caller with fixed positioning can override the whole card's positioning class name */
  className?: string
  /** Override positioning (the topology card button uses measured coordinates to pin it to the card's top-right, see AnnotStatsButton) */
  style?: CSSProperties
  /** Mouse enter / leave tip: the button wrapper uses it to bridge the path 'from button to card' */
  onHoverStart?: () => void
  onHoverEnd?: () => void
}

/** Card body (document / web 300, topology card 288; scrolls itself once height caps) */
export function AnnotStatsTip({
  annotations,
  onLocate,
  onEdit,
  onDelete,
  side = 'right',
  variant = 'rail',
  className,
  style,
  onHoverStart,
  onHoverEnd,
}: AnnotStatsTipProps) {
  const total = annotations.length
  const counts = KINDS.map((kind) => ({
    kind,
    n: annotations.filter((a) => kindOf(a) === kind).length,
  }))
  const firstKind = counts.find((row) => row.n > 0)?.kind ?? 'mark'
  const [activeKind, setActiveKind] = useState<AnnotKind>(firstKind)

  const shownKind = counts.some((row) => row.kind === activeKind && row.n > 0) ? activeKind : firstKind
  const visible = annotations.filter((a) => kindOf(a) === shownKind)

  const renderRow = (a: Annotation, i: number): ReactNode => {
    const kind = kindOf(a)
    // Only true 'annotations' have editable body; marks and 'understood' are a different semantics, no rewrite entry
    const canEdit = !!onEdit && kind === 'note'
    const rowHasActions = canEdit || !!onDelete
    return (
      <li key={`${annotationDomKey(a)}#${i}`} className="group relative">
        <button
          type="button"
          onClick={() => onLocate(a)}
          title={a.body ? `${a.term}\n${a.body}` : t('Jump to this spot')}
          aria-label={a.body ? t('Jump to "{0}": {1}', a.term, a.body) : t('Jump to this spot')}
          className={`annot-row annot-k-${kind} ${rowHasActions ? 'has-actions' : ''}`}
        >
          <span aria-hidden className="annot-row-bar" />
          <span className="annot-row-main">
            <span className="annot-row-head">
              <span className="annot-row-term">{a.term}</span>
              {a.pageNum ? (
                <span className="annot-page-chip shrink-0" title={t('Page {0}', a.pageNum)}>
                  P{a.pageNum}
                </span>
              ) : null}
            </span>
            {a.body && (
              <span
                className="annot-row-body"
                dangerouslySetInnerHTML={{ __html: renderInline(a.body) }}
              />
            )}
          </span>
        </button>
        {rowHasActions && (
          <span className="annot-row-actions">
            {canEdit && (
              <button
                type="button"
                title={t('Edit annotation')}
                aria-label={t('Edit note: {0}', a.term)}
                onClick={(e) => {
                  e.stopPropagation()
                  onEdit(a)
                }}
                className="annot-row-action annot-row-edit"
              >
                <IconPencil />
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                title={t('Delete this one')}
                aria-label={t('Delete this entry: {0}', a.term)}
                onClick={(e) => {
                  e.stopPropagation()
                  onDelete(a)
                }}
                className="annot-row-action annot-row-del"
              >
                <IconTrash />
              </button>
            )}
          </span>
        )}
      </li>
    )
  }

  return (
    <div
      role="tooltip"
      data-annot-tip=""
      onMouseEnter={onHoverStart}
      onMouseLeave={onHoverEnd}
      className={
        className ??
        `annot-tip ${variant === 'doc' ? 'is-doc' : ''} absolute top-0 z-30 flex w-[300px] flex-col select-none ${
          side === 'left' ? 'right-full mr-2' : 'left-full ml-2'
        }`
      }
      style={style}
    >
      <div className="annot-tip-head">
        <span className="annot-tip-icon">
          <AnnotStatsIcon size={13} />
        </span>
        <span className="annot-tip-title">{t('Annotations')}</span>
        <span className="annot-tip-count">{t('{0} in total', total)}</span>
      </div>

      {total > 0 && (
        <div className="annot-tip-tabs" role="tablist" aria-label={t('Filter annotations by type')}>
          {counts.map((row) => (
            <button
              key={row.kind}
              type="button"
              role="tab"
              aria-selected={shownKind === row.kind}
              disabled={row.n === 0}
              onClick={() => setActiveKind(row.kind)}
              className={`annot-tab annot-k-${row.kind} ${shownKind === row.kind ? 'is-active' : ''}`}
            >
              <span>{t(KIND_LABEL[row.kind])}</span>
              <span className="annot-tab-n">{row.n}</span>
            </button>
          ))}
        </div>
      )}

      {total === 0 ? (
        <p className="annot-tip-empty">{t('No annotations here yet. Select some text and add one from the floating menu.')}</p>
      ) : (
        <ul className="annot-tip-list">{visible.map((a, i) => renderRow(a, i))}</ul>
      )}
    </div>
  )
}

export interface AnnotStatsButtonProps {
  annotations: Annotation[]
  onLocate: (a: Annotation) => void
  /** Edit this one: doc / web tabs open the edit box directly; the topology card opens the page first and lets the page consume it */
  onEdit?: (a: Annotation) => void
  /** Omitted means read-only (topology card) */
  onDelete?: (a: Annotation) => void
  /** doc = the square vertical toolbar on the doc page; rail = the 40px rail on the web tab; card = the small rounded entry on the topology card title row */
  variant: 'doc' | 'rail' | 'card'
}

/**
 * The toolbar entry: a tip appears on hover. Doc / web toolbars hide the count; the topology-card
 * entry shows it, and flips the list to the left when near the right edge.
 */
export function AnnotStatsButton({ annotations, onLocate, onEdit, onDelete, variant }: AnnotStatsButtonProps) {
  const [open, setOpen] = useState(false)
  const [side, setSide] = useState<'right' | 'left'>('right')
  /** Topology-card anchor: hugs the **card's** top-right corner (not the button edge), see measureCardAnchor */
  const [cardAnchor, setCardAnchor] = useState<CardAnchor | null>(null)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const leaveTimer = useRef<number | undefined>(undefined)

  useEffect(
    () => () => {
      if (leaveTimer.current !== undefined) window.clearTimeout(leaveTimer.current)
    },
    [],
  )

  const cancelClose = () => {
    if (leaveTimer.current !== undefined) {
      window.clearTimeout(leaveTimer.current)
      leaveTimer.current = undefined
    }
  }

  const openNow = () => {
    cancelClose()
    if (variant === 'card' && buttonRef.current) {
      const anchor = measureCardAnchor(buttonRef.current)
      setSide(anchor?.side ?? (buttonRef.current.getBoundingClientRect().right + 308 > window.innerWidth ? 'left' : 'right'))
      setCardAnchor(anchor)
    }
    setOpen(true)
  }

  /** Only close on a real leave: moving from the button onto the card must not dismiss it */
  const closeSoon = () => {
    if (leaveTimer.current !== undefined) return
    leaveTimer.current = window.setTimeout(() => {
      leaveTimer.current = undefined
      setOpen(false)
    }, LEAVE_GRACE_MS)
  }

  /** Close the tip after editing so the input box and stats card do not both cover the original text */
  const editAndClose = onEdit
    ? (a: Annotation) => {
        setOpen(false)
        onEdit(a)
      }
    : undefined

  return (
    <div className="relative" onMouseEnter={openNow} onMouseLeave={closeSoon}>
      <button
        ref={buttonRef}
        type="button"
        title={t('Annotations: hover to see every mark on this document')}
        aria-label={t('Annotation stats: {0} total', annotations.length)}
        aria-expanded={open}
        onClick={openNow}
        onMouseEnter={openNow}
        className={
          variant === 'doc'
            ? 'relative flex h-8 w-8 items-center justify-center rounded-none border border-transparent text-ink-soft transition hover:bg-line/50 hover:text-ink'
            : variant === 'card'
              ? 'relative flex h-6 w-max items-center justify-center gap-1 rounded-md px-1.5 text-ink-soft transition hover:bg-seal/10 hover:text-seal'
              : 'relative flex h-7 w-7 items-center justify-center rounded-md text-ink-soft transition hover:bg-line/60 hover:text-ink'
        }
      >
        <AnnotStatsIcon size={variant === 'doc' ? 15 : 12} />
        {variant === 'card' && annotations.length > 0 && (
          <span className="text-[10px] font-medium tabular-nums leading-none">{annotations.length}</span>
        )}
      </button>
      {open && (
        <AnnotStatsTip
          annotations={annotations}
          onLocate={onLocate}
          onEdit={editAndClose}
          onDelete={onDelete}
          onHoverStart={cancelClose}
          onHoverEnd={closeSoon}
          side={variant === 'card' ? side : 'right'}
          variant={variant}
          className={
            cardAnchor
              ? `annot-tip is-card ${cardAnchor.side === 'left' ? 'is-left' : ''} absolute z-30 flex w-[300px] flex-col select-none`
              : undefined
          }
          style={
            cardAnchor
              ? {
                  top: cardAnchor.top,
                  ...(cardAnchor.side === 'right'
                    ? { left: `calc(100% + ${cardAnchor.offset}px)` }
                    : { right: `calc(100% + ${cardAnchor.offset}px)` }),
                }
              : undefined
          }
        />
      )}
    </div>
  )
}
