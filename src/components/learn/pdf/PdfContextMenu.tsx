/**
 * Context menu for the PDF browsing view (fixed to the pointer; same skeleton as the
 * explorer RowMenu / document context menu: useDismissOn to close,
 * useClampToViewport to keep on screen).
 *
 * The first level only holds 'what to do to the document with this click': copy
 * selection / create node / OCR and text layer. The three formerly flat OCR debug
 * actions are collapsed into a second level, so reading is no longer filled with debug
 * entries.
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight, Copy, Eraser, FolderPlus, ScanSearch, Tags } from 'lucide-react'
import { useClampToViewport, useDismissOn } from '../../../lib/useDismiss'
import { t } from '../../../i18n'

const MENU_ITEM = 'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] transition'

export interface PdfMenuState {
  x: number
  y: number
  /** The page where the right-click landed (overlay diagnosis looks at that page) */
  pageNum: number
  /** Text selected in the page at right-click (empty string if none) */
  selectionText?: string
}

interface Props {
  menu: PdfMenuState | null
  onClose: () => void
  onClearOcrCache: () => void
  onInspectOcr: (pageNum: number) => void
  /** Overlay text show/hide (debug state), toggled on click */
  showOcrText: boolean
  onToggleOcrText: () => void
  /** Turn this page's PDF into a file node */
  onCreateNode: () => void
  /** Copy the text selected at right-click */
  onCopySelection: (text: string) => void
}

export function PdfContextMenu({
  menu,
  onClose,
  onClearOcrCache,
  onInspectOcr,
  showOcrText,
  onToggleOcrText,
  onCreateNode,
  onCopySelection,
}: Props) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [ocrOpen, setOcrOpen] = useState(false)
  const closeTimer = useRef<number | undefined>(undefined)

  useDismissOn({ onClose })
  useClampToViewport(ref, menu)

  // Close the second menu on every new right-click (the previous document's expanded state should not carry over)
  useEffect(() => {
    setOcrOpen(false)
    if (closeTimer.current !== undefined) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = undefined
    }
  }, [menu])

  useEffect(
    () => () => {
      if (closeTimer.current !== undefined) window.clearTimeout(closeTimer.current)
    },
    [],
  )

  if (!menu) return null

  const selectionText = (menu.selectionText ?? '').trim()
  // If the second menu expanding rightward would push it out of the viewport, expand leftward instead
  const submenuLeft = menu.x + 210 + 214 > window.innerWidth

  const openOcr = () => {
    if (closeTimer.current !== undefined) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = undefined
    }
    setOcrOpen(true)
  }
  const closeOcrSoon = () => {
    if (closeTimer.current !== undefined) return
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = undefined
      setOcrOpen(false)
    }, 160)
  }

  return createPortal(
    <div
      ref={ref}
      role="menu"
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      style={{ left: menu.x, top: menu.y }}
      className="moji-in-soft fixed z-[9999] min-w-[210px] max-w-[240px] rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)]"
    >
      {selectionText && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose()
            onCopySelection(selectionText)
          }}
          className={MENU_ITEM + ' text-ink hover:bg-line/60'}
        >
          <Copy size={13} className="shrink-0 text-ink-soft" />
          {t('Copy')}
        </button>
      )}

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose()
          onCreateNode()
        }}
        className={MENU_ITEM + ' text-ink hover:bg-line/60'}
      >
        <FolderPlus size={13} className="shrink-0 text-seal" />
        {t('Create node')}
      </button>

      <span aria-hidden="true" className="my-1 block h-px bg-line" />

      <div className="relative" onMouseEnter={openOcr} onMouseLeave={closeOcrSoon}>
        <button
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={ocrOpen}
          onClick={() => setOcrOpen((v) => !v)}
          className={MENU_ITEM + ` text-ink hover:bg-line/60 ${ocrOpen ? 'bg-line/50' : ''}`}
        >
          <ScanSearch size={13} className="shrink-0 text-ink-soft" />
          {t('OCR and text layer')}
          <ChevronRight size={13} className="ml-auto shrink-0 text-ink-faint" />
        </button>

        {ocrOpen && (
          <div
            role="menu"
            className="absolute top-0 z-10 min-w-[214px] rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)]"
            style={submenuLeft ? { right: '100%', marginRight: 2 } : { left: '100%', marginLeft: 2 }}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose()
                onInspectOcr(menu.pageNum)
              }}
              className={MENU_ITEM + ' text-ink hover:bg-line/60'}
            >
              <ScanSearch size={13} className="shrink-0 text-ink-soft" />
              {t('Inspect OCR result of this page')}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose()
                onToggleOcrText()
              }}
              className={MENU_ITEM + ' text-ink hover:bg-line/60'}
            >
              <Tags size={13} className="shrink-0 text-ink-soft" />
              {showOcrText ? t('Hide attached text') : t('Show attached text (alignment debug)')}
            </button>
            <span aria-hidden="true" className="my-1 block h-px bg-line" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose()
                onClearOcrCache()
              }}
              className={MENU_ITEM + ' text-ink hover:bg-line/60'}
            >
              <Eraser size={13} className="shrink-0 text-ink-soft" />
              {t('Clear the OCR cache of this document')}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
