/**
 * Floating menu after selecting text in a PDF: only "mark".
 *
 * Interaction follows the selection menu of document / web tabs: it floats under the
 * selection once selected, and closes on outside click / scroll / Esc. Glosses are not
 * written here — after marking, hover the mark to read the gloss, or open the gloss panel to
 * add one (see GlossPanel in pdf/PdfDocView). Clicking "mark" again on an already marked
 * selection opens its existing gloss panel; it does not silently unmark (a gloss may be
 * attached).
 *
 * The card itself is the React renderer for the shared pieces in shared/selectionMenuDefs
 * (selection/SelectionMenuCard), the same card used by document pages; this file only keeps
 * the PDF state machine and positioning.
 */
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useDismissOn } from '../../../lib/useDismiss'
import { t } from '../../../i18n'
import {
  builtinSelectionItems,
  SELECTION_METRICS,
  selectionArrowFor,
  type SelectionArrow,
} from '../../../../shared/selectionMenuDefs'
import { SelectionIcon, SelectionMenuCard } from '../selection/SelectionMenuCard'
import { HighlightColorMenu } from '../selection/HighlightColorPicker'
import type { HighlightColorKey } from '../../../../shared/annotationHighlights'
import { useSelectionMenuHotkeys } from '../selection/useSelectionMenuHotkeys'
import type { BrowseSelection } from '../../../lib/browse/types'
import type { PdfMarkRect } from './pdfAnnotations'

export interface PdfSelection {
  text: string
  pageNum: number
  /** Percentage rects of the selection within this page (may span multiple lines) */
  rects: PdfMarkRect[]
  /** Viewport anchor of the floating layer (bottom-left corner of the selection's first line) */
  x: number
  y: number
  /** Viewport top of the first selected line; flips the menu above when there is no room below */
  anchorTop?: number
  /** Viewport center x of the first selected line; the menu arrow points here */
  anchorX?: number
  /**
   * Character span of the selection within this page's text flow (see lib/contentSurface/pdf).
   * Persistence still uses directory percentage rects — unaffected by zoom or re-render; this
   * one only records "which characters were selected".
   */
  loc?: { start: number; end: number } | null
  /** Canonical browse-layer selection over the page's text elements */
  browse?: BrowseSelection
}

interface Props {
  open: boolean
  selection: PdfSelection | null
  /** True when the selected text already has a mark; the menu shows "unmark" */
  marked: boolean
  onClose: () => void
  /** Understand / note / mark: the host decides how to place the mark and open the gloss panel */
  onAction?: (
    selection: PdfSelection,
    marked: boolean,
    key: 'understand' | 'note' | 'mark',
    opts?: { highlight?: HighlightColorKey },
  ) => void
  /** Legacy callers: when the action is not distinguished, treat it as "mark" */
  onToggleMark?: (selection: PdfSelection, marked: boolean) => void
}

export function PdfSelectionMenu({ open, selection, marked, onClose, onAction, onToggleMark }: Props) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [arrow, setArrow] = useState<SelectionArrow | null>(null)
  useSelectionMenuHotkeys(ref, open && Boolean(selection))

  useDismissOn({ onClose, scroll: true, resize: true, escape: true })

  // Card width follows the action row, never the selected text; clamp it into the viewport and attach the arrow to the selection
  useLayoutEffect(() => {
    if (!open || !selection) return
    const el = ref.current
    if (!el) return
    const menuW = el.offsetWidth
    const menuH = el.offsetHeight
    const vw = window.innerWidth
    const vh = window.innerHeight
    const gap = SELECTION_METRICS.gapToSelection
    const margin = SELECTION_METRICS.viewportMargin
    const left = Math.max(margin, Math.min(selection.x, vw - menuW - margin))
    const belowTop = selection.y
    const anchorTop = selection.anchorTop ?? selection.y - 24
    const aboveTop = anchorTop - menuH - gap
    const placeBelow = belowTop + menuH <= vh - margin
    let top = placeBelow ? belowTop : aboveTop
    top = Math.max(margin, Math.min(top, vh - menuH - margin))
    el.style.left = left + 'px'
    el.style.top = top + 'px'
    setArrow(selectionArrowFor(placeBelow ? 'top' : 'bottom', selection.anchorX ?? selection.x + 12, left, menuW))
  }, [open, selection, marked])

  if (!open || !selection) return null

  const items = builtinSelectionItems().map((def) => ({
    key: def.key,
    label: marked && def.key === 'mark' ? t(def.labelMarked ?? def.label)
    : t(def.label),
    icon: <SelectionIcon paths={def.paths} />,
    accent: marked && def.key === 'mark',
    ...(def.key === 'mark'
      ? {
          submenu: (
            <HighlightColorMenu
              onPick={(color) => {
                if (onAction) onAction(selection, marked, 'mark', { highlight: color })
                onClose()
              }}
            />
          ),
        }
      : {}),
    onClick: () => {
      if (onAction) onAction(selection, marked, def.key)
      else onToggleMark?.(selection, marked)
      onClose()
    },
  }))

  return createPortal(
    <div
      ref={ref}
      data-pdf-selection-menu=""
      onMouseDown={(e) => e.stopPropagation()}
      style={{ left: selection.x, top: selection.y }}
      className="moji-in-soft fixed z-[10000] max-w-[calc(100vw-16px)]"
    >
      <SelectionMenuCard
        text={selection.text}
        onClose={onClose}
        arrow={arrow}
        className="max-w-[calc(100vw-16px)]"
        items={items}
      />
    </div>,
    document.body,
  )
}