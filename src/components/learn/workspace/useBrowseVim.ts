import { useEffect, useRef } from 'react'
import { t } from '../../../i18n'
import { isVimEnabled } from '../../../lib/vimSettings'
import { getCalculatorState } from '../../../lib/calculatorState'
import { openGlobalCommandBar } from '../../../lib/commandBarFocus'
import { docScrollElement, scrollToDoc, visibleDocBody } from '../../../lib/docDom'
import { focusedGroup } from '../../../learn/groups'
import { canTabSwitchToEdit, viewOf } from '../../../learn/tabs'
import type { LearnStore } from '../../../learn/types'
import { BrowseSmoothCursor } from './browseSmoothCursor'
import { captureOrGetDocSelection } from './docSelectionSnapshot'
import { showAnnotationPopup, hideAnnotationPopup } from '../../../lib/annotation'
import {
  browseVimSearch,
  setBrowseSearchHandler,
  type SearchResult,
} from '../../../lib/browseVimSearch'

export interface UseBrowseVimParams {
  getLatest: () => LearnStore
  onToast?: (msg: string) => void
  nextTab?: () => void
  prevTab?: () => void
}

/** Whether the event target is an editable input element or a popup dialog */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (target.closest('.cm-editor, .cm-content, [role="textbox"]')) return true
  if (target.closest('.modal-scrim, [role="dialog"], [role="menu"]')) return true
  if (target.closest('[data-command-bar], [data-calculator-window]')) return true
  return false
}

/** Find the first visible valid text node under the body root */
function findVisibleTextNode(root: HTMLElement, scrollBox?: HTMLElement | null): Text | null {
  const topThreshold = scrollBox ? scrollBox.getBoundingClientRect().top : 0
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement
      if (!parent) return NodeFilter.FILTER_REJECT
      if (parent.closest('button, input, textarea, select, [data-ignore-caret]')) {
        return NodeFilter.FILTER_REJECT
      }
      const s = window.getComputedStyle(parent)
      if (s.display === 'none' || s.visibility === 'hidden') {
        return NodeFilter.FILTER_REJECT
      }
      if (!node.textContent || node.textContent.trim().length === 0) {
        return NodeFilter.FILTER_SKIP
      }
      const rect = parent.getBoundingClientRect()
      if (scrollBox && rect.bottom < topThreshold) {
        return NodeFilter.FILTER_SKIP
      }
      return NodeFilter.FILTER_ACCEPT
    },
  })
  const first = walker.nextNode() as Text | null
  if (first) return first

  // Fallback: ignoring the viewport threshold, take the first text node in the document
  const fallbackWalker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.textContent || node.textContent.trim().length === 0) return NodeFilter.FILTER_SKIP
      return NodeFilter.FILTER_ACCEPT
    },
  })
  return fallbackWalker.nextNode() as Text | null
}

/** Ensure the current Selection sits inside the active body node */
function ensureSelectionInDoc(
  body: HTMLElement,
  scrollBox?: HTMLElement | null,
  savedRange?: Range | null,
): Selection | null {
  const sel = window.getSelection()
  if (!sel) return null
  if (sel.rangeCount > 0 && sel.anchorNode && body.contains(sel.anchorNode)) {
    return sel
  }
  // Prefer restoring the saved cursor/selection from the body (avoids the cursor resetting to the top after typing a command or losing focus)
  if (savedRange && body.contains(savedRange.startContainer)) {
    try {
      sel.removeAllRanges()
      sel.addRange(savedRange)
      return sel
    } catch {
      // The node may have been re-rendered; fall back to looking up by viewport
    }
  }
  const textNode = findVisibleTextNode(body, scrollBox)
  if (textNode) {
    const range = document.createRange()
    range.setStart(textNode, 0)
    range.collapse(true)
    sel.removeAllRanges()
    sel.addRange(range)
  }
  return sel
}

/** Scroll the element holding the selection into the visible area */
function scrollSelectionIntoView(sel: Selection): void {
  const target = sel.focusNode instanceof HTMLElement ? sel.focusNode : sel.focusNode?.parentElement
  if (target && typeof target.scrollIntoView === 'function') {
    target.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }
}

/** Check whether the caret sits on annotated text: show the tip popup if so, hide it otherwise */
function checkAnnotationAtCursor(sel: Selection | null): void {
  // Focus moving into the shared marker tip (manual gloss textarea, buttons, follow-up dialog)
  // changes document selection; that is not "the caret left the mark" and must not close the tip.
  if (isEditableTarget(document.activeElement)) return
  if (!sel || sel.rangeCount === 0) {
    hideAnnotationPopup()
    return
  }
  const node = sel.focusNode || sel.anchorNode
  if (!node) {
    hideAnnotationPopup()
    return
  }
  const el = node instanceof Element ? node : node.parentElement
  const anno = el?.closest?.('.moji-anno')
  if (anno instanceof HTMLElement && anno.dataset.anno) {
    showAnnotationPopup(anno)
  } else {
    hideAnnotationPopup()
  }
}

/** Move the caret (move in normal mode, extend in visual mode) and drive the smooth cursor and trail */
function moveCaret(
  sel: Selection,
  direction: 'forward' | 'backward',
  granularity: 'character' | 'word' | 'line' | 'lineboundary' | 'documentboundary',
  isVisual: boolean,
  smoothCursor: BrowseSmoothCursor,
  lastValidRangeRef?: { current: Range | null },
): void {
  const alter = isVisual ? 'extend' : 'move'
  try {
    if (typeof (sel as any).modify === 'function') {
      (sel as any).modify(alter, direction, granularity)
    }
  } catch {
    // Ignore exceptions for unsupported or unmovable caret movement
  }
  if (sel.rangeCount > 0 && lastValidRangeRef) {
    lastValidRangeRef.current = sel.getRangeAt(0).cloneRange()
  }
  scrollSelectionIntoView(sel)
  smoothCursor.update(sel, isVisual)
  checkAnnotationAtCursor(sel)
}

/** Apply a Vim search jump result in browse mode */
function applySearchResult(
  res: SearchResult,
  smoothCursor: BrowseSmoothCursor,
  lastValidRangeRef: { current: Range | null },
  onToast?: (msg: string) => void,
  silent = false,
): void {
  if (res.total > 0 && res.range) {
    // Update the global window selection and smooth cursor only in non-silent state (Enter to
    // confirm search or n/N navigation); during incremental typing (silent=true) never move window.getSelection(), to avoid stealing input focus
    if (!silent) {
      const sel = window.getSelection()
      if (sel) {
        sel.removeAllRanges()
        sel.addRange(res.range)
        lastValidRangeRef.current = res.range.cloneRange()
        smoothCursor.update(sel, true)
      }
    }
    const el =
      res.range.startContainer instanceof HTMLElement
        ? res.range.startContainer
        : res.range.startContainer.parentElement
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    if (!silent) {
      const wrapNote = res.wrapped ? (res.index === 0 ? t(' [Wrapped to first item]') : t(' [Wrapped to last item]')) : ''
      onToast?.(t('[Match {0}/{1}{2}]', res.index + 1, res.total, wrapNote))
    }
  } else if (res.pattern && !silent) {
    onToast?.(t('[No match found: {0}]', res.pattern))
  }
}

/**
 * Allow Vim read-only operations in browse mode (read-only reading state): caret roaming, selection
 * extension, copying, etc.
 */
export function useBrowseVim({ getLatest: rawGetLatest, onToast: rawOnToast, nextTab: rawNextTab, prevTab: rawPrevTab }: UseBrowseVimParams): void {
  const paramsRef = useRef({ getLatest: rawGetLatest, onToast: rawOnToast, nextTab: rawNextTab, prevTab: rawPrevTab })
  paramsRef.current = { getLatest: rawGetLatest, onToast: rawOnToast, nextTab: rawNextTab, prevTab: rawPrevTab }
  const getLatest = () => paramsRef.current.getLatest()
  const onToast = (msg: string) => paramsRef.current.onToast?.(msg)
  const nextTab = () => paramsRef.current.nextTab?.()
  const prevTab = () => paramsRef.current.prevTab?.()
  const pendingPrefix = useRef<{ key: string; time: number } | null>(null)
  const isVisualModeRef = useRef<boolean>(false)
  const isComposingRef = useRef<boolean>(false)
  const lastToastTime = useRef<number>(0)
  const smoothCursorRef = useRef<BrowseSmoothCursor | null>(null)
  const lastValidRangeRef = useRef<Range | null>(null)

  useEffect(() => {
    if (!smoothCursorRef.current) {
      smoothCursorRef.current = new BrowseSmoothCursor()
    }
    const smoothCursor = smoothCursorRef.current

    // Track IME composition state: never intercept keys during composition
    const onCompStart = () => {
      isComposingRef.current = true
    }
    const onCompEnd = () => {
      isComposingRef.current = false
    }

    const onScroll = () => {
      // Body scroll does not dismiss the gloss tip: the surface controller repositions it with the marker on its own
      // On the terminal console or agent-team page, destroy the virtual cursor completely and exit
      if (
        document.activeElement?.closest?.('[data-terminal-pane]') ||
        document.querySelector('[data-agent-team-page]')
      ) {
        smoothCursor.destroy()
        return
      }
      const sel = window.getSelection()
      if (sel && sel.rangeCount > 0) {
        smoothCursor.update(sel, isVisualModeRef.current)
      }
    }

    setBrowseSearchHandler((pattern, backward, silent) => {
      const s = getLatest()
      const group = focusedGroup(s.docArea)
      const activeTab = group?.tabs.find((t) => t.id === group.active)
      if (!activeTab || !canTabSwitchToEdit(activeTab)) return
      const body = visibleDocBody()
      if (!body) return
      const res = browseVimSearch.search(body, pattern, backward)
      applySearchResult(res, smoothCursor, lastValidRangeRef, onToast, silent)
    })

    const onSelectionChange = () => {
      // On the terminal console or agent-team page, destroy the virtual cursor completely and exit
      if (
        document.activeElement?.closest?.('[data-terminal-pane]') ||
        document.querySelector('[data-agent-team-page]')
      ) {
        smoothCursor.destroy()
        return
      }
      const s = getLatest()
      const group = focusedGroup(s.docArea)
      const activeTab = group?.tabs.find((t) => t.id === group.active)
      if (activeTab?.ref?.kind === 'agentTeam' || (activeTab as any)?.kind === 'agentTeam') {
        smoothCursor.destroy()
        return
      }
      // Browse-mode Vim caret works only on tabs allowed to switch to edit mode; other tabs, or an edit-mode tab, destroy and ignore it
      if (!activeTab || !canTabSwitchToEdit(activeTab) || viewOf(activeTab, false) === 'source') {
        smoothCursor.destroy()
        return
      }
      const sel = window.getSelection()
      const body = visibleDocBody()
      if (sel && body && sel.anchorNode && body.contains(sel.anchorNode)) {
        if (sel.rangeCount > 0) {
          lastValidRangeRef.current = sel.getRangeAt(0).cloneRange()
          if (!sel.isCollapsed) {
            captureOrGetDocSelection(s)
          }
        }
        smoothCursor.update(sel, isVisualModeRef.current)
        checkAnnotationAtCursor(sel)
      } else {
        // If focus is in the command bar or a popup input, do not clear the smooth cursor or recorded selection, avoiding a reset to the document top
        if (document.querySelector('[data-command-bar]') || isEditableTarget(document.activeElement)) {
          return
        }
        hideAnnotationPopup()
        smoothCursor.update(null, false)
      }
    }

    window.addEventListener('compositionstart', onCompStart, true)
    window.addEventListener('compositionend', onCompEnd, true)
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    document.addEventListener('selectionchange', onSelectionChange)

    const onKeyDown = (e: KeyboardEvent) => {
      // Do not interfere with terminal key events on the terminal console
      if (document.activeElement?.closest?.('[data-terminal-pane]')) {
        smoothCursor.destroy()
        return
      }

      // Detect the agent-team page: Vim browse mode is disabled there, but the `:` shortcut to open the command input stays
      const s = getLatest()
      const group = focusedGroup(s.docArea)
      const activeTab = group?.tabs.find((t) => t.id === group.active)
      const isAgentTeamPage =
        activeTab?.ref?.kind === 'agentTeam' ||
        (activeTab as any)?.kind === 'agentTeam' ||
        Boolean(document.querySelector('[data-agent-team-page]'))

      if (isAgentTeamPage) {
        smoothCursor.destroy()
        const key = e.key
        const isCtrl = e.ctrlKey || e.metaKey
        const isAlt = e.altKey
        if (
          !isCtrl &&
          !isAlt &&
          (key === ':' || (e.shiftKey && key === ';')) &&
          !isEditableTarget(e.target)
        ) {
          e.preventDefault()
          e.stopPropagation()
          pendingPrefix.current = null
          openGlobalCommandBar({ mode: ':', prefill: '' })
        }
        return
      }

      // 1. System IME composition guard: never intercept keyboard input while the IME is composing or characters are unconfirmed
      if (
        isComposingRef.current ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.key === 'Process' ||
        e.key === 'Unidentified' ||
        e.key === 'Dead'
      ) {
        return
      }

      // Ignore when Vim is off, focus is in a text input, or the calculator is open
      if (!isVimEnabled() || isEditableTarget(e.target) || getCalculatorState().isOpen) return

      // Browse-mode Vim takes over only on tabs allowed to switch to edit mode; other tabs keep their keys; in edit mode CodeMirror Vim itself takes over
      if (!activeTab || !canTabSwitchToEdit(activeTab) || viewOf(activeTab, false) === 'source') {
        smoothCursor.destroy()
        return
      }

      const key = e.key
      const isCtrl = e.ctrlKey || e.metaKey
      const isAlt = e.altKey

      if (isAlt) return

      const now = Date.now()
      const prefix = pendingPrefix.current
      if (prefix && now - prefix.time > 800) {
        pendingPrefix.current = null
      }

      // 2. Exit visual mode or clear the prefix (Escape)
      if (key === 'Escape') {
        if (isVisualModeRef.current) {
          e.preventDefault()
          e.stopPropagation()
          isVisualModeRef.current = false
          window.getSelection()?.collapseToEnd()
          smoothCursor.update(window.getSelection(), false)
          onToast?.(t('-- Normal mode (NORMAL) --'))
          return
        }
        if (pendingPrefix.current) {
          e.preventDefault()
          e.stopPropagation()
          pendingPrefix.current = null
          return
        }
        if (browseVimSearch.hasActiveSearch()) {
          e.preventDefault()
          e.stopPropagation()
          browseVimSearch.clear()
          onToast?.(t('-- Search highlight cleared --'))
          return
        }
      }

      // 3. Colon opens the global command bar (supports :edit, :q, :tabo, :open, etc.)
      if (!isCtrl && (key === ':' || (e.shiftKey && key === ';'))) {
        e.preventDefault()
        e.stopPropagation()
        pendingPrefix.current = null
        openGlobalCommandBar({ mode: ':', prefill: '' })
        return
      }

      // 4. Multi-key sequence detection (e.g. gg, gt, gT, zz, zt, zb, yy)
      if (pendingPrefix.current) {
        const pKey = pendingPrefix.current.key
        pendingPrefix.current = null

        if (pKey === 'g') {
          if (key === 'g') {
            e.preventDefault()
            e.stopPropagation()
            const body = visibleDocBody()
            const box = docScrollElement()
            if (body) {
              const sel = ensureSelectionInDoc(body, box)
              if (sel) moveCaret(sel, 'backward', 'documentboundary', isVisualModeRef.current, smoothCursor)
            }
            scrollToDoc({ to: 'top' })
            return
          }
          if (key === 't') {
            e.preventDefault()
            e.stopPropagation()
            nextTab?.()
            return
          }
          if (key === 'T') {
            e.preventDefault()
            e.stopPropagation()
            prevTab?.()
            return
          }
        }

        if (pKey === 'z') {
          if (key === 't') {
            e.preventDefault()
            e.stopPropagation()
            scrollToDoc({ to: 'top' })
            return
          }
          if (key === 'b') {
            e.preventDefault()
            e.stopPropagation()
            scrollToDoc({ to: 'bottom' })
            return
          }
          if (key === 'z') {
            e.preventDefault()
            e.stopPropagation()
            const box = docScrollElement()
            if (box) {
              box.scrollBy({ top: box.clientHeight / 4, behavior: 'smooth' })
            }
            return
          }
        }

        if (pKey === 'y' && key === 'y') {
          // yy copies the current line to the system clipboard
          e.preventDefault()
          e.stopPropagation()
          const body = visibleDocBody()
          const box = docScrollElement()
          if (!body) return
          const sel = ensureSelectionInDoc(body, box)
          if (!sel) return
          const origRange = sel.rangeCount > 0 ? sel.getRangeAt(0).cloneRange() : null
          let lineText = ''
          try {
            if (typeof (sel as any).modify === 'function') {
              (sel as any).modify('move', 'backward', 'lineboundary');
              (sel as any).modify('extend', 'forward', 'lineboundary');
              lineText = sel.toString()
            }
          } catch {
            // Ignore exceptions
          }
          if (!lineText) {
            const parentBlock = sel.focusNode?.parentElement?.closest('p, h1, h2, h3, h4, h5, h6, li, tr, div, pre')
            lineText = parentBlock?.textContent?.trim() || ''
          }
          if (lineText) {
            void navigator.clipboard.writeText(lineText + '\n').then(() => {
              onToast?.(t('[Current line copied to system clipboard]'))
            }).catch(() => {
              onToast?.(t('[Current line copied]'))
            })
          }
          if (origRange) {
            sel.removeAllRanges()
            sel.addRange(origRange)
          }
          smoothCursor.update(sel, false)
          return
        }
      }

      // 5. Single-key sequence prefix trigger (g, z, y)
      if (!isCtrl && (key === 'g' || key === 'z' || (key === 'y' && window.getSelection()?.isCollapsed))) {
        pendingPrefix.current = { key, time: now }
        return
      }

      // 6. Mode toggle: v character visual mode, V line visual mode
      if (!isCtrl && key === 'v') {
        e.preventDefault()
        e.stopPropagation()
        const body = visibleDocBody()
        const box = docScrollElement()
        if (body) {
          const sel = ensureSelectionInDoc(body, box)
          isVisualModeRef.current = !isVisualModeRef.current
          if (isVisualModeRef.current) {
            onToast?.(t('-- Visual mode (VISUAL) --'))
          } else {
            sel?.collapseToEnd()
            onToast?.(t('-- Normal mode (NORMAL) --'))
          }
          smoothCursor.update(sel, isVisualModeRef.current)
        }
        return
      }

      if (!isCtrl && key === 'V') {
        e.preventDefault()
        e.stopPropagation()
        const body = visibleDocBody()
        const box = docScrollElement()
        if (body) {
          const sel = ensureSelectionInDoc(body, box)
          if (sel) {
            isVisualModeRef.current = true
            try {
              if (typeof (sel as any).modify === 'function') {
                (sel as any).modify('move', 'backward', 'lineboundary');
                (sel as any).modify('extend', 'forward', 'lineboundary');
              }
            } catch {
              // Ignore
            }
            onToast?.(t('-- Visual line mode (VISUAL LINE) --'))
            smoothCursor.update(sel, true)
          }
        }
        return
      }

      // 7. Copy text (y): write to the system clipboard directly in visual mode or when text is selected
      if (!isCtrl && key === 'y') {
        const sel = window.getSelection()
        const selText = sel?.toString()
        if (selText) {
          e.preventDefault()
          e.stopPropagation()
          void navigator.clipboard.writeText(selText).then(() => {
            onToast?.(t('[Copied to system clipboard]'))
          }).catch(() => {
            onToast?.(t('[Copied]'))
          })
          sel?.collapseToEnd()
          isVisualModeRef.current = false
          smoothCursor.update(sel, false)
          return
        }
      }

      // 8. Caret movement (h/j/k/l, w/b/e, 0/$, arrow keys)
      const body = visibleDocBody()
      const box = docScrollElement()
      const isVisual = isVisualModeRef.current

      if (!isCtrl && (key === 'h' || key === 'ArrowLeft')) {
        e.preventDefault()
        e.stopPropagation()
        if (body) {
          const sel = ensureSelectionInDoc(body, box, lastValidRangeRef.current)
          if (sel) moveCaret(sel, 'backward', 'character', isVisual, smoothCursor, lastValidRangeRef)
        }
        return
      }

      if (!isCtrl && (key === 'l' || key === 'ArrowRight')) {
        e.preventDefault()
        e.stopPropagation()
        if (body) {
          const sel = ensureSelectionInDoc(body, box, lastValidRangeRef.current)
          if (sel) moveCaret(sel, 'forward', 'character', isVisual, smoothCursor, lastValidRangeRef)
        }
        return
      }

      if (!isCtrl && (key === 'j' || key === 'ArrowDown')) {
        e.preventDefault()
        e.stopPropagation()
        if (body) {
          const sel = ensureSelectionInDoc(body, box, lastValidRangeRef.current)
          if (sel) moveCaret(sel, 'forward', 'line', isVisual, smoothCursor, lastValidRangeRef)
        } else {
          scrollToDoc({ by: 80 })
        }
        return
      }

      if (!isCtrl && (key === 'k' || key === 'ArrowUp')) {
        e.preventDefault()
        e.stopPropagation()
        if (body) {
          const sel = ensureSelectionInDoc(body, box, lastValidRangeRef.current)
          if (sel) moveCaret(sel, 'backward', 'line', isVisual, smoothCursor, lastValidRangeRef)
        } else {
          scrollToDoc({ by: -80 })
        }
        return
      }

      if (!isCtrl && key === 'w') {
        e.preventDefault()
        e.stopPropagation()
        if (body) {
          const sel = ensureSelectionInDoc(body, box, lastValidRangeRef.current)
          if (sel) moveCaret(sel, 'forward', 'word', isVisual, smoothCursor, lastValidRangeRef)
        }
        return
      }

      if (!isCtrl && (key === 'e' || key === 'E')) {
        e.preventDefault()
        e.stopPropagation()
        if (body) {
          const sel = ensureSelectionInDoc(body, box, lastValidRangeRef.current)
          if (sel) moveCaret(sel, 'forward', 'word', isVisual, smoothCursor, lastValidRangeRef)
        }
        return
      }

      if (!isCtrl && key === 'b') {
        e.preventDefault()
        e.stopPropagation()
        if (body) {
          const sel = ensureSelectionInDoc(body, box, lastValidRangeRef.current)
          if (sel) moveCaret(sel, 'backward', 'word', isVisual, smoothCursor, lastValidRangeRef)
        }
        return
      }

      if (!isCtrl && key === '0') {
        e.preventDefault()
        e.stopPropagation()
        if (body) {
          const sel = ensureSelectionInDoc(body, box, lastValidRangeRef.current)
          if (sel) moveCaret(sel, 'backward', 'lineboundary', isVisual, smoothCursor, lastValidRangeRef)
        }
        return
      }

      if (!isCtrl && key === '$') {
        e.preventDefault()
        e.stopPropagation()
        if (body) {
          const sel = ensureSelectionInDoc(body, box, lastValidRangeRef.current)
          if (sel) moveCaret(sel, 'forward', 'lineboundary', isVisual, smoothCursor, lastValidRangeRef)
        }
        return
      }

      if (!isCtrl && key === 'G') {
        e.preventDefault()
        e.stopPropagation()
        if (body) {
          const sel = ensureSelectionInDoc(body, box, lastValidRangeRef.current)
          if (sel) moveCaret(sel, 'forward', 'documentboundary', isVisual, smoothCursor, lastValidRangeRef)
        }
        scrollToDoc({ to: 'bottom' })
        return
      }

      // 9. Page and large jumps (Ctrl+d, Ctrl+u, d, u, Ctrl+f, Ctrl+b) — caret follows the paging movement
      if ((isCtrl && key === 'd') || (!isCtrl && key === 'd')) {
        e.preventDefault()
        e.stopPropagation()
        const lines = Math.max(8, Math.round((box?.clientHeight || 600) / 48))
        if (body) {
          const sel = ensureSelectionInDoc(body, box, lastValidRangeRef.current)
          if (sel) {
            for (let i = 0; i < lines; i++) {
              try {
                (sel as any).modify(isVisual ? 'extend' : 'move', 'forward', 'line')
              } catch {}
            }
            if (sel.rangeCount > 0) {
              lastValidRangeRef.current = sel.getRangeAt(0).cloneRange()
            }
            scrollSelectionIntoView(sel)
            smoothCursor.update(sel, isVisual)
          }
        }
        if (box) box.scrollBy({ top: box.clientHeight * 0.5, behavior: 'smooth' })
        else scrollToDoc({ by: 300 })
        return
      }

      if ((isCtrl && key === 'u') || (!isCtrl && key === 'u')) {
        e.preventDefault()
        e.stopPropagation()
        const lines = Math.max(8, Math.round((box?.clientHeight || 600) / 48))
        if (body) {
          const sel = ensureSelectionInDoc(body, box, lastValidRangeRef.current)
          if (sel) {
            for (let i = 0; i < lines; i++) {
              try {
                (sel as any).modify(isVisual ? 'extend' : 'move', 'backward', 'line')
              } catch {}
            }
            if (sel.rangeCount > 0) {
              lastValidRangeRef.current = sel.getRangeAt(0).cloneRange()
            }
            scrollSelectionIntoView(sel)
            smoothCursor.update(sel, isVisual)
          }
        }
        if (box) box.scrollBy({ top: -box.clientHeight * 0.5, behavior: 'smooth' })
        else scrollToDoc({ by: -300 })
        return
      }

      if (isCtrl && key === 'f') {
        e.preventDefault()
        e.stopPropagation()
        const lines = Math.max(16, Math.round((box?.clientHeight || 600) / 26))
        if (body) {
          const sel = ensureSelectionInDoc(body, box, lastValidRangeRef.current)
          if (sel) {
            for (let i = 0; i < lines; i++) {
              try {
                (sel as any).modify(isVisual ? 'extend' : 'move', 'forward', 'line')
              } catch {}
            }
            if (sel.rangeCount > 0) {
              lastValidRangeRef.current = sel.getRangeAt(0).cloneRange()
            }
            scrollSelectionIntoView(sel)
            smoothCursor.update(sel, isVisual)
          }
        }
        if (box) box.scrollBy({ top: box.clientHeight * 0.85, behavior: 'smooth' })
        else scrollToDoc({ by: 500 })
        return
      }

      if (isCtrl && key === 'b') {
        e.preventDefault()
        e.stopPropagation()
        const lines = Math.max(16, Math.round((box?.clientHeight || 600) / 26))
        if (body) {
          const sel = ensureSelectionInDoc(body, box, lastValidRangeRef.current)
          if (sel) {
            for (let i = 0; i < lines; i++) {
              try {
                (sel as any).modify(isVisual ? 'extend' : 'move', 'backward', 'line')
              } catch {}
            }
            if (sel.rangeCount > 0) {
              lastValidRangeRef.current = sel.getRangeAt(0).cloneRange()
            }
            scrollSelectionIntoView(sel)
            smoothCursor.update(sel, isVisual)
          }
        }
        if (box) box.scrollBy({ top: -box.clientHeight * 0.85, behavior: 'smooth' })
        else scrollToDoc({ by: -500 })
        return
      }

      if (isCtrl && key === 'e') {
        e.preventDefault()
        e.stopPropagation()
        scrollToDoc({ by: 40 })
        return
      }

      if (isCtrl && key === 'y') {
        e.preventDefault()
        e.stopPropagation()
        scrollToDoc({ by: -40 })
        return
      }

      // 10. Search (/ and ?)
      if (!isCtrl && (key === '/' || key === '?')) {
        e.preventDefault()
        e.stopPropagation()
        pendingPrefix.current = null
        openGlobalCommandBar({ mode: key as '/' | '?', prefill: '' })
        return
      }

      // 10.5 Next match (n) and previous match (N)
      if (!isCtrl && key === 'n') {
        if (browseVimSearch.hasActiveSearch()) {
          e.preventDefault()
          e.stopPropagation()
          const res = browseVimSearch.next(visibleDocBody() || undefined)
          applySearchResult(res, smoothCursor, lastValidRangeRef, onToast)
          return
        }
      }

      if (!isCtrl && key === 'N') {
        if (browseVimSearch.hasActiveSearch()) {
          e.preventDefault()
          e.stopPropagation()
          const res = browseVimSearch.prev(visibleDocBody() || undefined)
          applySearchResult(res, smoothCursor, lastValidRangeRef, onToast)
          return
        }
      }

      // 11. Read-only guard and edit prompt (i, a, o, c, s, r, x, p)
      const editKeys = ['i', 'a', 'o', 'c', 's', 'r', 'x', 'p']
      if (!isCtrl && editKeys.includes(key)) {
        e.preventDefault()
        e.stopPropagation()
        if (now - lastToastTime.current > 1500) {
          lastToastTime.current = now
          onToast?.(t('Browsing mode (read-only): enter :edit to switch to edit mode'))
        }
      }
    }

    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true })
      window.removeEventListener('compositionstart', onCompStart, true)
      window.removeEventListener('compositionend', onCompEnd, true)
      window.removeEventListener('scroll', onScroll, { capture: true })
      document.removeEventListener('selectionchange', onSelectionChange)
      setBrowseSearchHandler(null)
      hideAnnotationPopup()
      smoothCursor.destroy()
    }
  }, [])
}
