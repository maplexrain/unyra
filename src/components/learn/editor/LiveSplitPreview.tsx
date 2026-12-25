import {
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
  createContext,
  type ReactNode,
} from 'react'
import MarkdownView from '../../MarkdownView'
import type { LocalImageResolver } from '../../../lib/docImages'
import { renderNoteGfm } from '../../../lib/markdown'
import { renderTypst } from '../../../lib/typst/render'
import { renderLatex } from '../../../lib/latex/render'
import { t } from '../../../i18n'
import { subscribeEditorPreview, subscribeEditorPreviewSwap } from './previewBus'
import { useAppearance } from '../../../lib/appearance'
import { useDocZoom } from '../note/useDocView'
import { bindTextRanges, selectionSpan } from '../../../lib/contentSurface'
import { createPreviewSelectionLink, PreviewSelectionLinkContext, type PreviewSelectionLink } from './selectionLink'

import { highlightPreviewElement, type SourceLineInfo } from './previewHighlight'
import { useDebouncedValue } from '../../../lib/useDebouncedValue'
import { sanitizeSandboxHtml } from '../../../lib/sanitizeSandboxHtml'

/**
 * Edit-pane cursor sync context: as the edit-pane cursor moves, drive the preview to follow
 * precisely and highlight the current element.
 */
export type CursorBindingCallback = (ratio: number, lineInfo?: SourceLineInfo) => void
export const EditorCursorBindingContext = createContext<CursorBindingCallback | null>(null)

interface PreviewState {
  isOpen: boolean
  splitRatio: number
  isSwapped: boolean
}

const memoryState = new Map<string, PreviewState>()

function loadPreviewState(key?: string): PreviewState {
  if (key && memoryState.has(key)) {
    return memoryState.get(key)!
  }
  // localStorage: persisted across restarts (user convention: split open/close, ratio, and swap survive app close and reopen)
  if (typeof localStorage !== 'undefined' && key) {
    try {
      const raw = localStorage.getItem(`moji:split-preview:${key}`)
      if (raw) {
        const parsed = JSON.parse(raw) as PreviewState & { v?: number }
        /*
         * Since v2, 'swap' is based on **edit left, preview right** (default position
         * changed 2026-11-14: preview was left before). Old records carry no version
         * marker — the swap flag resets to default once: files never swapped under the old
         * default take the new default directly; files manually swapped to 'edit left' were
         * already edit left, so the visuals are unchanged. Open/close and ratio are preserved
         * as-is.
         */
        const state: PreviewState = {
          isOpen: parsed.isOpen !== false,
          splitRatio:
            typeof parsed.splitRatio === 'number' && Number.isFinite(parsed.splitRatio)
              ? parsed.splitRatio
              : 50,
          isSwapped: parsed.v === 2 ? parsed.isSwapped === true : false,
        }
        memoryState.set(key, state)
        return state
      }
    } catch {
      // Ignore / fault tolerance
    }
  }
  // Split-pane live preview on by default (note / markdown / html default to edit + expanded split, see viewOf in tabs)
  return { isOpen: true, splitRatio: 50, isSwapped: false }
}

function savePreviewState(key: string | undefined, state: PreviewState): void {
  if (!key) return
  memoryState.set(key, state)
  if (typeof localStorage !== 'undefined') {
    try {
      // v2: the 'swap' basis changed from preview-left to edit-left (see the migration note in loadPreviewState)
      localStorage.setItem(`moji:split-preview:${key}`, JSON.stringify({ ...state, v: 2 }))
    } catch {
      // Ignore
    }
  }
}

/**
 * Persistent iframe for HTML preview. The first mount loads once via srcDoc; later changes do
 * **not** go through srcDoc (any move is a navigation reload, flashing the whole preview
 * white while typing) — instead, 400ms after the user stops, the latest document is
 * doc.write into the existing iframe document: a synchronous whole-DOM replacement, no
 * navigation, no white-screen wait, so the flash disappears.
 */
function HtmlPreviewFrame({ html }: { html: string }) {
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  /** The content loaded on first mount (srcDoc applies only once at mount) */
  const [bootHtml, setBootHtml] = useState(html)
  const latestRef = useRef(html)
  const firstRunRef = useRef(true)
  useEffect(() => {
    latestRef.current = html
  })
  useEffect(() => {
    // Skip the mount itself (bootHtml is already the same); watch only later changes
    if (firstRunRef.current) {
      firstRunRef.current = false
      return
    }
    const t = window.setTimeout(() => {
      const doc = frameRef.current?.contentDocument
      if (!doc) return
      try {
        doc.open()
        doc.write(latestRef.current)
        doc.close()
      } catch {
        // Document not obtainable same-origin (fallback): reload via srcDoc
        setBootHtml(latestRef.current)
      }
    }, 400)
    return () => window.clearTimeout(t)
  }, [html])
  return (
    <iframe
      ref={frameRef}
      srcDoc={bootHtml}
      title={t('HTML live preview')}
      sandbox="allow-same-origin"
      className="h-full w-full border-none bg-white dark:bg-card"
    />
  )
}

interface Props {
  /** Current code text of the source editor */
  value: string
  /** File extension (e.g. .md, .html, .ts, etc.) */
  ext?: string
  /** Source editor component instance */
  children: ReactNode
  /** Dedicated key for persistence and keepalive (e.g. tabId or file path) */
  storageKey?: string
  /**
   * In-place image resolver (see lib/docImages): relative-path images in the document read
   * bytes from this document's own directory. Edit pane and reading pane must share the
   * same one, otherwise images that show in read state appear blank in the split preview.
   */
  resolveLocalImage?: LocalImageResolver
  /** Whether externally forced-controlled (optional) */
  open?: boolean
  /** State change callback */
  onOpenChange?: (open: boolean) => void
}

/**
 * Built-in two-pane live preview component for the edit page:
 *
 * Core features:
 * 1. Split-pane live preview on by default, **edit left, preview right** (swap exchanges
 *    them; persisted record, see the v2 migration in loadPreviewState); toggle via the
 *    floating button or the Vim :preview command;
 * 2. State retention and keepalive: each file's expansion state, split ratio, and swap
 *    state survive tab switching intact;
 * 3. Full layout stretch: eliminates the bottom black gap, seamless full-height adaptation;
 * 4. Full body rendering: carries note-preview and moji-node-note standard styles, Markdown
 *    hierarchical layout complete;
 * 5. Responsive layout: below 800px container width, switches from side-by-side to
 *    top-bottom split automatically.
 */
export default function LiveSplitPreview({
  value,
  ext = '',
  children,
  storageKey,
  resolveLocalImage,
  open: controlledOpen,
  onOpenChange,
}: Props) {
  const initial = useMemo(() => loadPreviewState(storageKey), [storageKey])
  const [internalOpen, setInternalOpen] = useState(initial.isOpen)
  const [splitRatio, setSplitRatio] = useState(initial.splitRatio) // Source share (%)
  const [isSwapped, setIsSwapped] = useState(initial.isSwapped) // Whether the two columns are swapped (basis = edit left, see the v2 migration note in loadPreviewState)

  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen

  const setIsOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const target = typeof next === 'function' ? next(isOpen) : next
      setInternalOpen(target)
      onOpenChange?.(target)
      savePreviewState(storageKey, { isOpen: target, splitRatio, isSwapped })
    },
    [isOpen, onOpenChange, storageKey, splitRatio, isSwapped],
  )

  // State changes sync to persistent memory immediately
  useEffect(() => {
    savePreviewState(storageKey, { isOpen, splitRatio, isSwapped })
  }, [storageKey, isOpen, splitRatio, isSwapped])

  // Subscribe to the Vim :preview command and global toggle broadcast; the mention broadcast (key) matches only this instance whose storageKey aligns
  useEffect(() => {
    return subscribeEditorPreview((force, key) => {
      if (key !== undefined && key !== storageKey) return
      setIsOpen((prev) => (force !== undefined ? force : !prev))
    })
  }, [setIsOpen, storageKey])

  // Subscribe to the :preview switch swap broadcast: flip the two columns; persistence is done along the way by the sync effect below
  useEffect(() => {
    return subscribeEditorPreviewSwap(() => {
      setIsSwapped((s) => !s)
    })
  }, [])

  const containerRef = useRef<HTMLDivElement | null>(null)
  const previewScrollRef = useRef<HTMLDivElement | null>(null)
  /**
   * Preview content root: selection mapping back to source (surface range) and .txt range
   * binding both look here. For Markdown / TeX the root is the .note-preview layer wrapping
   * MarkdownView; for plain text it is the body box itself.
   */
  const previewContentRef = useRef<HTMLDivElement | null>(null)
  /** Body box for the font-size hook (see useDocZoom) */
  const previewBodyRef = useRef<HTMLDivElement | null>(null)
  /** This split pane pair's own selection channel (see editor/selectionLink) */
  const linkRef = useRef<PreviewSelectionLink | null>(null)
  if (!linkRef.current) linkRef.current = createPreviewSelectionLink()
  /** The preview body layer: shared by the font-size hook and selection mapping; use a stable callback so the ref identity does not change every render */
  const setPreviewContent = useCallback((el: HTMLDivElement | null) => {
    previewBodyRef.current = el
    previewContentRef.current = el
  }, [])
  const [isVertical, setIsVertical] = useState(false)
  const isDraggingRef = useRef(false)

  // Cursor sync: receive the edit-pane cursor row percentage and row info, highlight the corresponding preview DOM element and follow smoothly
  const onCursorRatio = useCallback((ratio: number, lineInfo?: SourceLineInfo) => {
    const el = previewScrollRef.current
    if (!el) return
    const highlighted = highlightPreviewElement(el, ratio, lineInfo)
    if (!highlighted) {
      const maxScroll = el.scrollHeight - el.clientHeight
      if (maxScroll <= 0) return
      const targetTop = Math.max(0, Math.min(maxScroll, ratio * maxScroll))
      el.scrollTo({ top: targetTop, behavior: 'auto' })
    }
  }, [])

  // Responsive listener: below 800px container width, switch to top-bottom split automatically
  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const checkDimension = (width: number) => {
      setIsVertical(width > 0 && width < 800)
    }

    checkDimension(el.clientWidth)

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver((entries) => {
        for (const entry of entries) {
          checkDimension(entry.contentRect.width)
        }
      })
      ro.observe(el)
      return () => ro.disconnect()
    }
  }, [])

  // Divider drag handling
  const handlePointerDown = (e: React.PointerEvent) => {
    e.preventDefault()
    isDraggingRef.current = true
    const el = containerRef.current
    if (!el) return

    const startX = e.clientX
    const startY = e.clientY
    const rect = el.getBoundingClientRect()
    const initialRatio = splitRatio

    const onPointerMove = (ev: PointerEvent) => {
      if (!isDraggingRef.current) return
      let newRatio: number
      if (isVertical) {
        const delta = ev.clientY - startY
        const total = rect.height || 1
        newRatio = initialRatio + (delta / total) * 100
      } else {
        const delta = ev.clientX - startX
        const total = rect.width || 1
        newRatio = initialRatio + (delta / total) * 100
      }
      // Clamp the split ratio between 20% and 80%
      newRatio = Math.max(20, Math.min(80, newRatio))
      setSplitRatio(newRatio)
    }

    const onPointerUp = () => {
      isDraggingRef.current = false
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
  }

  // Double-click the divider to swap the two columns
  const handleDoubleClick = () => {
    setIsSwapped((s) => !s)
  }

  /*
   * Preview-column font-size zoom: **shares the same docScale and hook as the reading
   * page**. Adjusted with Ctrl + wheel; step and clamp match lib/appearance — the two
   * places always show the same zoom; same-frame multi-pane merge and per-pane live
   * persistence also follow the reading page automatically. The HTML branch is an iframe
   * with no scalable body layout, so it does not hook in.
   */
  const appearance = useAppearance()
  const isMdPreview = ext !== '.html' && ext !== '.htm'
  const {
    zoomPct,
    zoomHud,
  } = useDocZoom({
    rootRef: previewScrollRef,
    bodyRef: previewBodyRef,
    scrollRef: previewScrollRef,
    scale: appearance.docScale,
    ready: isOpen && isMdPreview,
    enabled: isOpen && isMdPreview,
  })

  // Compile Markdown / HTML / Typst / LaTeX preview content live
  /*
   * Typesetting a whole Typst / LaTeX document is heavy (hundreds of ms): re-laying out on
   * every keystroke makes typing noticeably sluggish. Lay out 220ms after the user stops —
   * the preview lags one beat, but keyboard feel is preserved first. Markdown is cheap and
   * still updates on every keystroke.
   */
  const isHeavyPreview = ext === '.tex' || ext === '.typ' || ext === '.typst'
  const heavyText = useDebouncedValue(value, 220, isHeavyPreview)

  const previewContent = useMemo(() => {
    if (!isOpen) return null

    const isHtml = ext === '.html' || ext === '.htm'
    if (isHtml) {
      // Strip executable surfaces before the sandboxed preview iframe (see sanitizeSandboxHtml)
      return (
        <div data-openbook-scan="" className="h-full w-full min-h-0">
          <HtmlPreviewFrame html={sanitizeSandboxHtml(value)} />
        </div>
      )
    }

    const isTypst = ext === '.typ' || ext === '.typst'
    const isLatex = ext === '.tex'
    if (isTypst || isLatex) {
      const html = isTypst ? renderTypst(heavyText) : renderLatex(heavyText)
      return (
        <div ref={previewScrollRef} className="h-full w-full min-h-0 overflow-y-auto overflow-x-hidden">
          <div
            ref={setPreviewContent}
            data-openbook-scan=""
            className="note-preview moji-node-note doc-measure split-preview-measure relative px-7 pt-4 pb-10"
          >
            <MarkdownView html={html} resolveLocalImage={resolveLocalImage} annotationSource={heavyText} />
          </div>
        </div>
      )
    }

    if (ext === '.txt') {
      return (
        <div
          ref={setPreviewContent}
          data-openbook-scan=""
          className="h-full w-full min-h-0 overflow-y-auto overflow-x-hidden p-6 font-mono text-sm leading-relaxed text-ink select-text whitespace-pre-wrap"
        >
          {value}
        </div>
      )
    }

    // Live Markdown rendering: wraps the full note-preview / moji-node-note / doc-measure style system
    const html = renderNoteGfm(value)
    return (
      <div ref={previewScrollRef} className="h-full w-full min-h-0 overflow-y-auto overflow-x-hidden">
        <div
          ref={setPreviewContent}
          data-openbook-scan=""
          className="note-preview moji-node-note doc-measure split-preview-measure relative px-7 pt-4 pb-10"
        >
          <MarkdownView html={html} resolveLocalImage={resolveLocalImage} annotationSource={heavyText} />
        </div>
      </div>
    )
  }, [isOpen, value, ext, heavyText, resolveLocalImage])

  /*
   * Content render layer: the plain-text preview has no renderer to hook into, so ranges are bound
   * once directly after the body changes; Markdown / TeX are bound by MarkdownView itself after
   * rendering (see finishBuild in components/MarkdownView).
   */
  useEffect(() => {
    if (!isOpen || ext !== '.txt') return
    const body = previewContentRef.current
    if (!body) return
    bindTextRanges(body, value, 'plain')
  }, [isOpen, ext, value])

  /*
   * Split-pane linkage: once the selection is settled in the preview (fixed on mouseup), send the
   * surface range to the editor pane. Only selections inside the preview body count; text selected
   * in the editor itself does not pass through here, so the two sides do not track themselves.
   */
  useEffect(() => {
    if (!isOpen) return
    const onUp = (e: MouseEvent) => {
      if (e.button !== 0) return
      const body = previewContentRef.current
      if (!body) return
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return
      const range = sel.getRangeAt(0)
      if (!body.contains(range.commonAncestorContainer)) return
      const span = selectionSpan(body, range)
      if (span) linkRef.current?.emit(span)
    }
    document.addEventListener('mouseup', onUp)
    return () => document.removeEventListener('mouseup', onUp)
  }, [isOpen])

  if (!isOpen) {
    return (
      <EditorCursorBindingContext.Provider value={onCursorRatio}>
        <PreviewSelectionLinkContext.Provider value={linkRef.current}>
          <div className="relative flex flex-col h-full w-full min-h-0 flex-1 overflow-hidden">{children}</div>
        </PreviewSelectionLinkContext.Provider>
      </EditorCursorBindingContext.Provider>
    )
  }

  // Size allocation: ratio follows the **pane** — the source pane always takes splitRatio%, the preview pane the rest (swap changes position only, not width,
  // so the 'source share' comment holds literally under any layout)
  const sourcePaneStyle = isVertical
    ? { height: `${splitRatio}%`, width: '100%' }
    : { width: `${splitRatio}%`, height: '100%' }

  const previewPaneStyle = isVertical
    ? { height: `${100 - splitRatio}%`, width: '100%' }
    : { width: `${100 - splitRatio}%`, height: '100%' }

  const sourcePane = (
    <div
      key="source-pane"
      style={sourcePaneStyle}
      className="relative shrink-0 overflow-hidden flex flex-col h-full min-h-0 min-w-0"
    >
      <div className="relative flex flex-col h-full w-full min-h-0 flex-1">
        <EditorCursorBindingContext.Provider value={onCursorRatio}>
          <PreviewSelectionLinkContext.Provider value={linkRef.current}>
            {children}
          </PreviewSelectionLinkContext.Provider>
        </EditorCursorBindingContext.Provider>
      </div>
    </div>
  )

  const previewPane = (
    <div
      key="preview-pane"
      style={previewPaneStyle}
      className="relative shrink-0 overflow-hidden flex flex-col h-full min-h-0 min-w-0 bg-paper"
    >
      {/* The 'live side-by-side preview' badge was removed per user convention (2026-11-14): what the two left/right columns are is obvious at a glance, no label needed */}
      {isMdPreview && zoomHud && (
        <div className="pointer-events-none absolute bottom-2.5 right-3 z-10 select-none rounded border border-line/60 bg-card/85 px-2 py-0.5 text-[11px] font-semibold text-seal shadow-2xs backdrop-blur-xs">
          {zoomPct}%
        </div>
      )}
      {previewContent}
    </div>
  )

  return (
    <div
      ref={containerRef}
      className={`relative flex h-full w-full min-h-0 flex-1 overflow-hidden select-none ${
        isVertical ? 'flex-col' : 'flex-row'
      }`}
    >
      {/* Default **edit left, preview right** (user convention, changed 2026-11-14: preview was left);           double-click divider / :preview switch swaps to preview left */}
      {isSwapped ? previewPane : sourcePane}

      {/* Split drag bar (double-click swap, mouse drag to resize, all square-corner design) */}
      <div
        role="separator"
        aria-orientation={isVertical ? 'horizontal' : 'vertical'}
        title={t('Drag to resize panes; double-click to swap columns')}
        onPointerDown={handlePointerDown}
        onDoubleClick={handleDoubleClick}
        className={`group relative z-30 shrink-0 touch-none transition-colors select-none ${
          isVertical
            ? 'h-1.5 w-full cursor-row-resize border-y border-line/50 bg-line/20 hover:bg-seal/40'
            : 'h-full w-1.5 cursor-col-resize border-x border-line/50 bg-line/20 hover:bg-seal/40'
        }`}
      >
        <div
          className={`absolute inset-0 m-auto bg-line/80 transition-colors group-hover:bg-seal ${
            isVertical ? 'h-0.5 w-10' : 'h-10 w-0.5'
          }`}
        />
      </div>

      {isSwapped ? sourcePane : previewPane}
    </div>
  )
}
