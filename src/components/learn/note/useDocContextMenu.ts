/**
 * This file owns the wiring for the document-area **context menu**: when it pops (right-click on a
 * selected range in the body), when it closes, where it sits, and how the three actions land
 * (copy / paste / reveal source).
 *
 * It is separate from the selection menu (surface/useSurfaceSelection) — do not merge:
 * - the selection menu is 'do something to this text' (understand / annotate / mark), popping on
 *   mouse release;
 * - the context menu is 'do something to this text's position in the document' (copy as Markdown /
 *   paste in place / jump to the same spot in source), appearing only on an explicit right-click.
 * The two share one 'rendered selection → source range' mapping (lib/sourceMap), which is their
 * real intersection.
 *
 * The menu's look lives in note/docContextMenu; this file owns open/close, placement, and the
 * three actions' landing. 'Edit body' and 'switch source view' are handed back to the upper layer
 * (onInsert / onRevealSource) — this layer does not know the store.
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { usePresence } from '../../../lib/presence'
import { mapRangeToSource } from '../../../lib/sourceMap'
import { DOC_TW_CLASS } from '../../../lib/docTailwind'
import { t } from '../../../i18n'

/** A segment in the source (same shape as lib/sourceMap's return). */
export interface SourceSpan {
  start: number
  end: number
}

export interface DocMenuState {
  /** Pointer position (viewport coords): the menu appears at the right-click point; out-of-bounds is clamped back by useClampToViewport. */
  x: number
  y: number
  /** The selection mapped back to a source range; null when unmappable (copy falls back to rendered text, the other two are disabled). */
  loc: SourceSpan | null
  /** Selected rendered text (used for copy on map failure, and as the preview line in the menu title). */
  text: string
  /** Menu mode: selection menu for a range, blank menu for empty space (insert note). */
  mode?: 'selection' | 'blank'
  /** When mode is blank, the block index at the pointer position. */
  blockIndex?: number
}

interface Opts {
  /** Body root node: a right-click must land inside it to count. */
  bodyRef: RefObject<HTMLDivElement | null>
  /** Current body source (mapping needs it; paste also slices by it). */
  content: string
  /** Paste: insert the clipboard text at the source loc (the upper layer assembles the new body and puts it in the draft store). */
  onInsert?: (text: string, loc: SourceSpan) => void
  /** Reveal source: switch to source view and select this source segment (the upper layer handles the view switch, see lib/docReveal). */
  onRevealSource?: (loc: SourceSpan) => void
  /** Say a line when something fails (clipboard unreadable, locate failed). */
  onError?: (message: string) => void
  /** Say a line when copy succeeded. */
  onCopied?: () => void
  /** Callback for inserting a note on an empty spot in the body. */
  onInsertNotepad?: (blockIndex: number) => void
}

function findTargetBlockIndex(body: HTMLElement, clientY: number, targetNode?: Node | null): number {
  const container = (body.querySelector(`.${DOC_TW_CLASS}`) as HTMLElement) ||
                    (body.querySelector('.markdown-body') as HTMLElement) ||
                    body
  const children = Array.from(container.children).filter(
    (el) => !el.hasAttribute('data-doc-notepad-slot') && !el.classList.contains('block-notepad-slot'),
  ) as HTMLElement[]
  if (children.length === 0) return -1

  // 1. If targetNode sits inside a child block, hit that child block directly.
  if (targetNode && container.contains(targetNode)) {
    for (let i = 0; i < children.length; i++) {
      if (children[i].contains(targetNode) || children[i] === targetNode) {
        return i
      }
    }
  }

  // 2. Otherwise compare by vertical coordinate geometry.
  for (let i = 0; i < children.length; i++) {
    const rect = children[i].getBoundingClientRect()
    const midY = rect.top + rect.height / 2
    if (i === 0 && clientY < midY) {
      return -1
    }
    if (clientY <= rect.bottom) {
      return clientY < midY ? i - 1 : i
    }
  }
  return children.length - 1
}

export function useDocContextMenu({ bodyRef, content, onInsert, onRevealSource, onError, onCopied, onInsertNotepad }: Opts) {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [menu, setMenu] = useState<DocMenuState | null>(null)
  /**
   * Open/close is handled by usePresence: data is kept on collapse, and the exit-animation frame
   * still renders from menu (setMenu(null) directly would make the component read null and crash).
   */
  const { setOpen, mounted, closing } = usePresence()
  const close = useCallback(() => setOpen(false), [setOpen])

  /*
   * Right-click: take over only when 'there is a selected range in the body'.
   *
   * With no selection, do **not** preventDefault: links, images, code blocks in the body each have
   * their native behavior; stuffing a three-item menu onto an empty right-click crowds out what the
   * browser/Electron should do.
   *
   * The listener hangs on document and recognizes the body via bodyRef, not directly on the body
   * node: the body node rebuilds on view switch (switching a local file to source and back is a
   * new DOM); a node-level listener would be gone after rebuild, while the effect's deps (body)
   * changed none, so nothing re-attaches it.
   */
  useEffect(() => {
    const onCtx = (e: MouseEvent) => {
      const body = bodyRef.current
      if (!body || !(e.target instanceof Node) || !body.contains(e.target)) return
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0)
        if (body.contains(range.commonAncestorContainer)) {
          const text = sel.toString().replace(/\s+/g, ' ').trim()
          if (text) {
            e.preventDefault()
            // Map back to the source on the rendered DOM immediately: once the menu opens, the selection can be lost to a click elsewhere at any time.
            setMenu({
              x: e.clientX,
              y: e.clientY,
              loc: mapRangeToSource(body, range, content),
              text,
              mode: 'selection',
            })
            setOpen(true)
            return
          }
        }
      }

      // With no selection, if note insertion is supported, pop the 'insert note' menu on empty space.
      if (onInsertNotepad) {
        e.preventDefault()
        const blockIndex = findTargetBlockIndex(body, e.clientY, e.target as Node)
        setMenu({
          x: e.clientX,
          y: e.clientY,
          loc: null,
          text: '',
          mode: 'blank',
          blockIndex,
        })
        setOpen(true)
      }
    }
    document.addEventListener('contextmenu', onCtx)
    return () => document.removeEventListener('contextmenu', onCtx)
  }, [bodyRef, content, onInsertNotepad, setOpen])

  /**
   * Copy: what goes to the clipboard is the **source** segment, not the rendered result — formulas
   * are duplicated in the DOM, and annotations carry marks; copying rendered text directly yields a
   * string that does not match (same rule as Ctrl+C, see lib/copySource). On map failure fall back
   * to the selection text: rendered text beats giving nothing at all.
   */
  const runCopy = useCallback(() => {
    const m = menu
    if (!m) return
    close()
    const md = m.loc ? content.slice(m.loc.start, m.loc.end).trim() : m.text
    if (!md) return
    void navigator.clipboard
      .writeText(md)
      .then(() => onCopied?.())
      .catch(() => onError?.(t('Copy failed: the clipboard is unavailable')))
  }, [menu, content, close, onCopied, onError])

  /**
   * Paste: read the clipboard and hand it to the upper layer to replace the selected source segment.
   *
   * Why the landing spot is the **source range**, not a caret: there is no caret in preview; the
   * selection is exactly what the user wants to replace. Appending a whole segment would make them
   * clean up in source after every paste.
   */
  const runPaste = useCallback(() => {
    const m = menu
    if (!m) return
    close()
    if (!m.loc) {
      onError?.(t('Could not locate this passage in the source — select some text first'))
      return
    }
    const loc = m.loc
    void navigator.clipboard
      .readText()
      .catch(() => '')
      .then((text) => {
        if (!text) {
          onError?.(t('Could not read text from the clipboard'))
          return
        }
        onInsert?.(text, loc)
      })
  }, [menu, close, onInsert, onError])

  /** Reveal source: switch to source view and select this text's position in the source (see lib/docReveal). */
  const runReveal = useCallback(() => {
    const m = menu
    if (!m) return
    close()
    if (!m.loc) {
      onError?.(t('Could not locate this passage in the source'))
      return
    }
    onRevealSource?.(m.loc)
  }, [menu, close, onRevealSource, onError])

  return { menu, menuRef, mounted, closing, close, runCopy, runPaste, runReveal }
}
