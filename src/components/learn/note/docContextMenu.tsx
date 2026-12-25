/**
 * What this file owns: the **appearance** of the document-area context menu — three
 * items (copy / paste / locate source), shortcut hints, the preview line of the
 * selected text, and how it positions against the pointer within the viewport.
 *
 * The actions themselves are not here: the menu only reports 'which item was clicked';
 * wiring and landing live in note/useDocContextMenu (it must read selection, read
 * clipboard, and let the upper layer switch views — scattering it here would hurt
 * readability and split 'render' and 'act' into two separate paths).
 */
import { ClipboardPaste, Code2, Copy, StickyNote } from 'lucide-react'
import type { RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useClampToViewport, useDismissOn } from '../../../lib/useDismiss'
import { t } from '../../../i18n'
import type { DocMenuState } from './useDocContextMenu'

/** Unified item style (same as the explorer context menu, see explorer/RowMenu) */
const MENU_ITEM =
  'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] transition'

interface Props {
  /** Selection for this right-click; not rendered when null (it still exists in the exit-animation frame, so it renders as usual) */
  menu: DocMenuState | null
  menuRef: RefObject<HTMLDivElement | null>
  /** Whether the exit animation is playing */
  closing: boolean
  /** Whether this body can be edited in place (paste): read-only bodies such as exam copies have none */
  canPaste: boolean
  /** Whether this body has a source-code view to go to (locate source) */
  canReveal: boolean
  onCopy: () => void
  onPaste: () => void
  onReveal: () => void
  onClose: () => void
  onInsertNotepad?: (blockIndex: number) => void
}

export function DocContextMenu({
  menu,
  menuRef,
  closing,
  canPaste,
  canReveal,
  onCopy,
  onPaste,
  onReveal,
  onClose,
  onInsertNotepad,
}: Props) {
  // Clicking elsewhere / scrolling / zooming / Esc all close it, and the menu is clamped into the viewport (rules collected in one place, lib/useDismiss)
  useDismissOn({ onClose })
  useClampToViewport(menuRef, menu)

  if (!menu) return null

  if (menu.mode === 'blank') {
    return createPortal(
      <div
        ref={menuRef}
        role="menu"
        data-floating-overlay="1"
        onMouseDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
        }}
        className={`fixed z-[9999] min-w-[140px] max-w-[200px] rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)] ${
          closing ? 'moji-out' : 'moji-in-soft'
        }`}
      >
        <button
          type="button"
          role="menuitem"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onInsertNotepad?.(menu.blockIndex ?? -1)
            onClose()
          }}
          className={MENU_ITEM + ' text-ink hover:bg-line/60 cursor-pointer'}
        >
          <StickyNote size={13} className="shrink-0 text-amber-500" />
          {t('Insert note')}
        </button>
      </div>,
      document.body
    )
  }

  /** When the selection cannot be mapped back to the source, paste and locate have no landing: leaving a clickable item that does nothing is more confusing */
  const located = !!menu.loc

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      data-floating-overlay="1"
      // The menu eats mousedown itself: otherwise the document's 'click elsewhere closes' would close it first,
      // and the button would never get the click (same rule as explorer/RowMenu)
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      /*
       * Position not written in style: placing against the pointer and clamping into the
       * viewport are both settled by useClampToViewport before drawing (same as
       * explorer/RowMenu; as inline style, every React re-render would overwrite the
       * clamped position back to the unclamped coordinate).
       */
      className={`fixed z-[9999] min-w-[176px] max-w-[260px] rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)] ${
        closing ? 'moji-out' : 'moji-in-soft'
      }`}
    >
      {/* The selected snippet: after right-click, first state clearly 'which sentence we are on' */}
      <div className="truncate px-2.5 py-1 text-[10.5px] text-ink-faint" title={menu.text}>
        {menu.text}
      </div>

      <button
        type="button"
        role="menuitem"
        // Keep the selection: otherwise it disappears the moment the mouse is pressed,
        // Watching the text lose selection makes the user think what got copied is something else
        onMouseDown={(e) => e.preventDefault()}
        onClick={onCopy}
        className={MENU_ITEM + ' text-ink hover:bg-line/60'}
      >
        <Copy size={13} className="shrink-0 text-ink-soft" />
        {t('Copy')}
        <span className="ml-auto pl-3 text-[10.5px] tabular-nums text-ink-faint">Ctrl+C</span>
      </button>

      <button
        type="button"
        role="menuitem"
        disabled={!canPaste || !located}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onPaste}
        title={located ? t('Replace the selected passage with the clipboard contents') : t('This passage could not be mapped back to the source, so there is nothing to paste over')}
        className={MENU_ITEM + ' text-ink hover:bg-line/60 disabled:pointer-events-none disabled:opacity-40'}
      >
        <ClipboardPaste size={13} className="shrink-0 text-ink-soft" />
        {t('Paste')}
      </button>

      <span aria-hidden="true" className="my-1 block h-px bg-line" />

      <button
        type="button"
        role="menuitem"
        disabled={!canReveal || !located}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onReveal}
        title={t('Switch to the source view and select this passage there')}
        className={MENU_ITEM + ' text-ink hover:bg-line/60 disabled:pointer-events-none disabled:opacity-40'}
      >
        <Code2 size={13} className="shrink-0 text-ink-soft" />
        {t('Reveal source')}
      </button>
    </div>,
    document.body
  )
}
