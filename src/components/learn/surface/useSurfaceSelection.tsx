/**
 * **Selection-menu controller for the content render layer**: any file browser page that wires it
 * up gets the full interaction: 'select text → popup menu → mark' and 'hover a mark → read / write
 * gloss / follow up'.
 *
 * This layer knows only two things, neither bound to a concrete file kind:
 * - `SurfaceSelection` (selection data, see lib/contentSurface): produced by a per-page `read`
 *   adapter (docs use `docSelection`; PDF / web pages can supply their own readers later);
 * - Annotation store adapter (`SurfaceAnnotationStore`): doc pages write a node, external files write
 *   a node or local storage, PDF writes an in-page rect — storage is the adapter's business, the menu
 *   actions have this single implementation.
 *
 * Since 2026-12 the selection menu shares '了解 / 注解 / 标记' across surfaces; glosses hang on marks
 * and are rendered by the one shared GlossPanel tip (hover / click / menu open) with per-surface
 * state so concurrently mounted tabs never clobber each other.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import type { Annotation, AnnotationAnchor, AnnotationStyle, Gloss } from '../../../learn/types'
import type { SurfaceSelection } from '../../../lib/contentSurface'
import { docSelection } from '../../../lib/contentSurface'
import { canAnnotate } from '../../../lib/annotation'
import {
  MARKER_TIP_CLOSE_EVENT,
  MARKER_TIP_OPEN_EVENT,
  type GlossOpenMode,
  type MarkerTipOpenDetail,
} from '../../../lib/annotation/mount'
import {
  annotationAnchorKey,
  annotationAnchorOf,
  annotationDomKey,
  firstGlossOf,
  findAnnotationById,
  glossesOf,
  primaryGlossOf,
  withGlobalMark,
  withGloss,
  withPrimaryGloss,
  withFirstGloss,
  withoutGlobalMark,
  withoutGloss,
} from '../../../learn/annotationModel'
import type { UnderstandTabContext } from '../../../learn/ai/understand'
import { usePresence } from '../../../lib/presence'
import { t } from '../../../i18n'
import { SelectionMenuPopup, type MenuAction } from '../note/selectionMenu'
import { GlossPanel, type GlossMarkerRect } from '../note/GlossPanel'
import UnderstandChatPanel from '../understand/UnderstandChatPanel'
import { setGlossOpener } from '../note/glossOpener'
import { planSelectionAction } from '../selection/selectionActions'
import { useSelectionMenuHotkeys } from '../selection/useSelectionMenuHotkeys'
import type { HighlightColorKey } from '../../../../shared/annotationHighlights'
import {
  annotationHighlightOf,
  styleForHighlight,
  withAnnotationHighlight,
} from '../../../learn/annotationHighlight'
import {
  SELECTION_METRICS,
  selectionArrowFor,
  type SelectionArrow,
} from '../../../../shared/selectionMenuDefs'

/** How annotations are persisted: decided by the page-supplied adapter (node store / local storage / PDF rect) */
export interface SurfaceAnnotationSave {
  term: string
  body: string
  style?: AnnotationStyle
  occurrence?: number
  anchor: AnnotationAnchor
  existingId?: string
  /** Optional caller-picked id for newly created annotations (guest surfaces open their panel before the prop round-trip) */
  id?: string
}

export interface SurfaceAnnotationStore {
  /** Current annotations for this content (shared by render and hit detection) */
  annotations: Annotation[]
  save: (input: SurfaceAnnotationSave) => void
  remove: (id: string) => void
  /** Whole-record replacement: gloss add/remove/edit, set primary gloss, toggle global mark all go through here (id unchanged) */
  update: (annotation: Annotation) => void
  /**
   * Read-only entries: global marks opened from another document laid onto this body; they belong to
   * the source node. They can only be viewed here — edits would not land on the source, so the panel
   * hides the edit entry.
   */
  readonlyIds?: ReadonlySet<string>
}

/** Selection reader adapter: docs / PDF / web pages each implement it; the controller does not guess the DOM structure */
export type SurfaceSelectionReader = (
  root: HTMLElement,
  range: Range,
  geometry: { caretX: number; caretY: number },
) => SurfaceSelection | null

interface Opts {
  /** Body root: the selection must sit inside it to count */
  rootRef: RefObject<HTMLElement | null>
  /** Source text of this content (the default reader uses it to map the range) */
  content: string
  /** Render result: when it changes the body DOM changes, and the mouseup listener is reattached */
  html?: string
  store: SurfaceAnnotationStore
  /** Selection reader; defaults to the doc reader (docSelection) */
  read?: SurfaceSelectionReader
  /** Tab context needed for AI gloss; absent leaves the gloss panel manual-only */
  aiContext?: (term: string, occurrence?: number) => UnderstandTabContext
  onToast?: (msg: string) => void
  /** Whether the term can still be annotated; defaults to canAnnotate(root, term) */
  validateTerm?: (term: string) => boolean
  /** Force reattachment of document listeners when the root element changes (e.g. an iframe document became ready) */
  rebindKey?: unknown
}

/** Cumulative offset of a nested frame document viewport relative to the top host viewport */
function hostOffsetOfDocument(doc: Document): { x: number; y: number } {
  let x = 0
  let y = 0
  let cur: Document | null = doc
  let guard = 0
  while (cur && cur !== document && guard++ < 8) {
    const frame = cur.defaultView?.frameElement as HTMLElement | null
    if (!frame) break
    const r = frame.getBoundingClientRect()
    x += r.left + (frame.clientLeft || 0)
    y += r.top + (frame.clientTop || 0)
    cur = frame.ownerDocument
  }
  return { x, y }
}

function toHostSurface(surface: SurfaceSelection, doc: Document): SurfaceSelection {
  if (doc === document) return surface
  const off = hostOffsetOfDocument(doc)
  if (!off.x && !off.y) return surface
  return {
    ...surface,
    anchorTop: surface.anchorTop + off.y,
    anchorBottom: surface.anchorBottom + off.y,
    anchorLeft: surface.anchorLeft + off.x,
    caretX: surface.caretX + off.x,
    caretY: surface.caretY + off.y,
  }
}

interface TipState {
  id: string
  term: string
  mode: GlossOpenMode
  initialLevel?: 1 | 2 | 3
  anchor?: { x: number; y: number }
  markerRect?: GlossMarkerRect
  /** This span is a global-mark fallback laid over a term occurrence, not its own marked spot */
  fallback: boolean
  /** Opened by hovering a marker (auto-closes after the pointer leaves marker + card) */
  hover: boolean
  /** Interacted with (clicked / focused): stays until outside click / Esc / explicit close */
  pinned: boolean
  /** Changes per explicit open so GlossPanel re-initializes its level/editor state */
  token: number
}

function hostMarkerRect(el: HTMLElement): GlossMarkerRect {
  const r = el.getBoundingClientRect()
  const doc = el.ownerDocument
  if (doc === document) return { left: r.left, top: r.top, width: r.width, height: r.height }
  const off = hostOffsetOfDocument(doc)
  return { left: r.left + off.x, top: r.top + off.y, width: r.width, height: r.height }
}

function markSpansOf(root: HTMLElement, id: string): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('.moji-anno')).filter(
    (el) => el.dataset.annoId === id,
  )
}

export function useSurfaceSelection({
  rootRef,
  content,
  html,
  store,
  read,
  aiContext,
  onToast,
  validateTerm,
  rebindKey,
}: Opts) {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [menu, setMenu] = useState<SurfaceSelection | null>(null)
  const [menuArrow, setMenuArrow] = useState<SelectionArrow | null>(null)
  const {
    setOpen: setMenuOpen,
    mounted: menuMounted,
    closing: menuClosing,
  } = usePresence()
  /** Follow-up panel: which gloss it is following up on */
  const [chat, setChat] = useState<{
    annoId: string
    glossId: string
    term: string
    tab: UnderstandTabContext
    anchor?: { x: number; y: number }
  } | null>(null)
  /**
   * The single marker tip (GlossPanel) state. Every surface renders its `tipPanel` in host React
   * instead of poking a module-level imperative popup, so concurrently mounted tabs never share
   * or clobber each other's actions.
   */
  const [tip, setTip] = useState<TipState | null>(null)
  /**
   * Track the actual root element identity in state: callers can mount the content root after
   * an async load / tab transition while this hook stayed mounted with a null ref, and effect
   * deps on `html/content` may not change at that moment. Without this, hover/click marker
   * listeners silently never attach.
   */
  const [rootEl, setRootEl] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const current = rootRef.current
    if (current !== rootEl) setRootEl(current)
    // Run after every render: refs attach after commit and do not trigger a render by themselves
  })
  const tipRef = useRef<TipState | null>(null)
  tipRef.current = tip
  const tipTokenRef = useRef(0)
  const tipHideTimerRef = useRef<number | null>(null)

  /** The adapter may be a new arrow function each round: keep it in a ref to avoid reattaching the mouseup listener repeatedly */
  const storeRef = useRef(store)
  storeRef.current = store
  const readRef = useRef<SurfaceSelectionReader | null>(read ?? null)
  readRef.current = read ?? null
  const validateRef = useRef(validateTerm ?? null)
  validateRef.current = validateTerm ?? null
  const toastRef = useRef(onToast)
  toastRef.current = onToast
  const aiRef = useRef<((term: string, occurrence?: number) => UnderstandTabContext) | undefined>(aiContext)
  aiRef.current = aiContext

  const toast = (msg: string) => toastRef.current?.(msg)

  const cannot = (term: string): boolean => {
    if (validateRef.current) {
      const ok = validateRef.current(term)
      if (!ok) toast(t('The selection contains no annotatable text'))
      return !ok
    }
    if (!term) {
      toast(t('The selection contains no annotatable text'))
      return true
    }
    const root = rootRef.current
    if (!root || !canAnnotate(root, term)) {
      toast(t('This term is no longer in the document, so it cannot be annotated'))
      return true
    }
    return false
  }

  const dismiss = () => {
    setMenuOpen(false)
    const root = rootRef.current
    const doc = root?.ownerDocument ?? document
    doc.defaultView?.getSelection()?.removeAllRanges()
  }

  const openMenu = (selection: SurfaceSelection) => {
    setMenu(selection)
    setMenuOpen(true)
  }

  // Select text → popup menu. Bound to the root's own document: host content uses the app
  // document; iframe surfaces (HTML preview / EPUB chapters) use their frame document. Dragging
  // from the body and releasing outside it are both caught.
  useEffect(() => {
    const initialDoc = rootRef.current?.ownerDocument ?? document
    const onUp = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return
      // Right-click has its own menu (copy / paste / locate source); the two would stack if both popped at once
      if (e.button !== 0) return
      const rootNow = rootRef.current
      if (!rootNow) return
      // Always schedule on the host window. A timer queued through a sandboxed iframe's
      // contentWindow.setTimeout runs inside that frame's policy and Chromium rejects it with
      // "Blocked script execution in 'about:srcdoc' because ... 'allow-scripts' is not set".
      window.setTimeout(() => {
        const root = rootRef.current
        if (!root) return
        const sel = (root.ownerDocument.defaultView ?? window).getSelection()
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
          setMenuOpen(false)
          return
        }
        const range = sel.getRangeAt(0)
        if (!root.contains(range.commonAncestorContainer)) {
          setMenuOpen(false)
          return
        }
        const reader = readRef.current
        let surface = reader
          ? reader(root, range, { caretX: e.clientX, caretY: e.clientY })
          : docSelection(root, range, content, { caretX: e.clientX, caretY: e.clientY })
        if (!surface) {
          setMenuOpen(false)
          return
        }
        surface = toHostSurface(surface, root.ownerDocument)
        openMenu(surface)
      }, 0)
    }
    initialDoc.addEventListener('mouseup', onUp)
    return () => initialDoc.removeEventListener('mouseup', onUp)
    // content and html share the same source (html is rendered from it)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, content, rebindKey])

  // Dismiss on outside click / scroll / Esc (the gloss panel and follow-up window manage their own closing).
  // Listen on both the app document and the root's own document so iframe surfaces close their menu too.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null
      if (menuRef.current?.contains(target as Node)) return
      setMenuOpen(false)
      // The unified marker tip renders as host React (`.moji-tip-panel`); clicks inside it are its
      // own business. Iframe clicks are not seen by GlossPanel's host listener, so close here.
      if (target?.closest?.('.moji-tip-panel') || target?.closest?.('.moji-anno')) return
      setTip(null)
    }
    const onScroll = (e: Event) => {
      // Scrolling inside the menu (tip scroll) does not count as 'the view moved'
      if (menuRef.current?.contains(e.target as Node)) return
      setMenuOpen(false)
    }
    const onTipClose = () => setTip(null)
    const docs = new Set<Document>([document])
    const rootDoc = rootRef.current?.ownerDocument
    if (rootDoc) docs.add(rootDoc)
    const wins = new Set<Window>([window])
    const docKeys: Array<{ doc: Document; fn: (e: KeyboardEvent) => void }> = []
    for (const d of docs) {
      const onKeyDoc = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return
        setMenuOpen(false)
        // Host window Escape is handled by GlossPanel itself (steps level 3 → 2 → 1 → close).
        // Inside an iframe the key event never reaches the host window, so close the tip here.
        if (d !== document) setTip(null)
      }
      d.addEventListener('mousedown', onDown)
      d.addEventListener('keydown', onKeyDoc)
      d.addEventListener(MARKER_TIP_CLOSE_EVENT, onTipClose)
      docKeys.push({ doc: d, fn: onKeyDoc })
      if (d.defaultView) wins.add(d.defaultView)
    }
    const onKeyWin = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    for (const w of wins) {
      w.addEventListener('scroll', onScroll, true)
      w.addEventListener('keydown', onKeyWin)
    }
    return () => {
      for (const { doc, fn } of docKeys) {
        doc.removeEventListener('mousedown', onDown)
        doc.removeEventListener('keydown', fn)
        doc.removeEventListener(MARKER_TIP_CLOSE_EVENT, onTipClose)
      }
      for (const w of wins) {
        w.removeEventListener('scroll', onScroll, true)
        w.removeEventListener('keydown', onKeyWin)
      }
    }
  }, [setMenuOpen, rebindKey])

  // Menu appears next to the selection: horizontally from its left edge, vertically 8px below the bottom edge first, flipping up and clamping to the viewport if it does not fit
  useLayoutEffect(() => {
    const el = menuRef.current
    if (!el || !menu) return
    const menuW = el.offsetWidth
    const menuH = el.offsetHeight
    const vw = window.innerWidth
    const vh = window.innerHeight
    const gap = SELECTION_METRICS.gapToSelection
    const margin = SELECTION_METRICS.viewportMargin
    const left = Math.min(Math.max(margin, menu.anchorLeft), Math.max(margin, vw - menuW - margin))
    const belowTop = menu.anchorBottom + gap
    const aboveTop = menu.anchorTop - menuH - gap
    const placeBelow = belowTop + menuH <= vh - margin
    let top = placeBelow ? belowTop : aboveTop
    top = Math.min(Math.max(margin, top), Math.max(margin, vh - menuH - margin))
    el.style.left = `${left}px`
    el.style.top = `${top}px`
    setMenuArrow(selectionArrowFor(placeBelow ? 'top' : 'bottom', menu.caretX, left, menuW))
  }, [menu, menuMounted])

  // Number keys trigger menu items: press the number matching the on-screen item
  useSelectionMenuHotkeys(menuRef, Boolean(menu), rootRef.current?.ownerDocument ?? null)

  const clearTipHide = () => {
    if (tipHideTimerRef.current != null) {
      window.clearTimeout(tipHideTimerRef.current)
      tipHideTimerRef.current = null
    }
  }

  const scheduleTipHide = () => {
    clearTipHide()
    // Host timer: iframe contentWindow timers are blocked by the sandbox (no allow-scripts)
    tipHideTimerRef.current = window.setTimeout(() => {
      tipHideTimerRef.current = null
      const cur = tipRef.current
      if (cur && cur.hover && !cur.pinned) setTip(null)
    }, 220)
  }

  /** Open the unified marker tip on a concrete rendered mark span (the span knows its fallback role + position) */
  const revealTipSpan = (
    span: HTMLElement,
    opts: {
      mode?: GlossOpenMode
      level?: 1 | 2
      initialLevel?: 1 | 2 | 3
      anchor?: { x: number; y: number }
      hover?: boolean
      pinned?: boolean
      fallback?: boolean
      preserve?: boolean
    } = {},
  ): void => {
    const id = span.dataset.annoId
    if (!id) return
    clearTipHide()
    const anno = findAnnotationById(storeRef.current.annotations, id)
    const fallback = opts.fallback ?? span.dataset.annoGlobal === '1'
    const primary = anno ? (fallback ? firstGlossOf(anno) : primaryGlossOf(anno)) : undefined
    const hasBody = Boolean((primary?.body ?? span.dataset.anno ?? '').trim())
    let initialLevel = opts.initialLevel
    if (!initialLevel && opts.mode !== 'ai' && opts.mode !== 'manual') {
      if (opts.level === 2 || !hasBody) initialLevel = 2
    }
    const markerRect = hostMarkerRect(span)
    setTip((prev) => {
      if (opts.preserve && prev && prev.id === id) {
        if (prev.pinned && opts.hover && opts.pinned === false) return prev
        return {
          ...prev,
          term: anno?.term ?? prev.term,
          fallback,
          markerRect,
          ...(opts.anchor ? { anchor: opts.anchor } : {}),
          ...(opts.mode ? { mode: opts.mode } : {}),
          hover: opts.hover ?? prev.hover,
          pinned: opts.pinned ?? prev.pinned,
        }
      }
      if ((opts.hover || opts.preserve) && prev && prev.pinned) return prev
      return {
        id,
        term: anno?.term ?? span.dataset.annoTerm ?? '',
        mode: opts.mode ?? 'browse',
        ...(initialLevel ? { initialLevel } : {}),
        ...(opts.anchor ? { anchor: opts.anchor } : {}),
        markerRect,
        fallback,
        hover: opts.hover === true,
        pinned: opts.pinned === true,
        token: ++tipTokenRef.current,
      }
    })
  }

  /** Open the unified marker tip by annotation id; prefers the mark's own spot over a global fallback span */
  const revealTipById = (
    id: string,
    opts: {
      mode?: GlossOpenMode
      level?: 1 | 2
      initialLevel?: 1 | 2 | 3
      anchor?: { x: number; y: number }
      fallback?: boolean
      preserve?: boolean
    } = {},
  ): boolean => {
    const root = rootRef.current
    const spans = root ? markSpansOf(root, id) : []
    const span =
      opts.fallback === true
        ? (spans.find((el) => el.dataset.annoGlobal === '1') ?? spans[0])
        : (spans.find((el) => el.dataset.annoGlobal !== '1') ?? spans[0])
    if (!span) {
      toast(t('This mark is not in the current view'))
      return false
    }
    revealTipSpan(span, {
      ...(opts.mode ? { mode: opts.mode } : {}),
      ...(opts.level ? { level: opts.level } : {}),
      ...(opts.initialLevel ? { initialLevel: opts.initialLevel } : {}),
      ...(opts.anchor ? { anchor: opts.anchor } : {}),
      ...(opts.fallback !== undefined ? { fallback: opts.fallback } : {}),
      ...(opts.preserve !== undefined ? { preserve: opts.preserve } : {}),
    })
    return true
  }

  // Hover / click / imperative-open on rendered markers. Listens on the surface root (host DOM
  // or iframe body), so the surface's own GlossPanel state is the only tip controller.
  useEffect(() => {
    const root = rootEl
    if (!root) return
    const clearHide = () => {
      if (tipHideTimerRef.current != null) {
        window.clearTimeout(tipHideTimerRef.current)
        tipHideTimerRef.current = null
      }
    }
    const scheduleHide = () => {
      clearHide()
      // Host timer; see scheduleTipHide
      tipHideTimerRef.current = window.setTimeout(() => {
        tipHideTimerRef.current = null
        const cur = tipRef.current
        if (cur && cur.hover && !cur.pinned) setTip(null)
      }, 220)
    }
    const onOver = (e: Event) => {
      const target = (e.target as Element | null)?.closest?.('.moji-anno') as HTMLElement | null
      if (!target || !root.contains(target) || !target.dataset.annoId) return
      revealTipSpan(target, { hover: true, pinned: false, preserve: true })
    }
    const onOut = (e: MouseEvent) => {
      const from = (e.target as Element | null)?.closest?.('.moji-anno')
      if (!from || !root.contains(from)) return
      const rt = e.relatedTarget as Element | null
      if (rt && (rt.closest?.('.moji-tip-panel') || (rt.closest?.('.moji-anno') && root.contains(rt)))) {
        return
      }
      scheduleHide()
    }
    const onClick = (e: MouseEvent) => {
      const target = (e.target as Element | null)?.closest?.('.moji-anno') as HTMLElement | null
      if (!target || !root.contains(target) || !target.dataset.annoId) return
      revealTipSpan(target, { hover: false, pinned: true, preserve: true })
    }
    const onTipOpen = (e: Event) => {
      const detail = (e as CustomEvent<MarkerTipOpenDetail>).detail
      const target = (e.target as Element | null)?.closest?.('.moji-anno') as HTMLElement | null
      if (!target || !root.contains(target) || !target.dataset.annoId) return
      revealTipSpan(target, { level: detail?.level ?? 1, hover: false, pinned: true, preserve: true })
    }
    root.addEventListener('mouseover', onOver)
    root.addEventListener('mouseout', onOut)
    root.addEventListener('click', onClick)
    root.addEventListener(MARKER_TIP_OPEN_EVENT, onTipOpen)
    return () => {
      clearHide()
      root.removeEventListener('mouseover', onOver)
      root.removeEventListener('mouseout', onOut)
      root.removeEventListener('click', onClick)
      root.removeEventListener(MARKER_TIP_OPEN_EVENT, onTipOpen)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, content, rebindKey, rootEl])

  const tipActive = tip !== null
  // Keep the hover tip hugging its mark while scrolling; hide it if the mark scrolls out of view.
  useEffect(() => {
    if (!tipActive) return
    const root = rootRef.current
    if (!root) return
    const doc = root.ownerDocument
    let raf = 0
    const follow = () => {
      if (raf) return
      // Host rAF; scheduling through a sandboxed iframe's window is blocked
      raf = window.requestAnimationFrame(() => {
        raf = 0
        const cur = tipRef.current
        const rootNow = rootRef.current
        if (!cur || !rootNow) return
        const spans = markSpansOf(rootNow, cur.id)
        const span =
          (cur.fallback
            ? spans.find((el) => el.dataset.annoGlobal === '1')
            : spans.find((el) => el.dataset.annoGlobal !== '1')) ?? spans[0]
        if (!span) {
          setTip(null)
          return
        }
        const rect = hostMarkerRect(span)
        if (cur.hover && (rect.top + rect.height < 0 || rect.top > window.innerHeight)) {
          setTip(null)
          return
        }
        setTip((prev) => (prev && prev.id === cur.id ? { ...prev, markerRect: rect } : prev))
      })
    }
    const onScroll = (e: Event) => {
      if ((e.target as Element | null)?.closest?.('.moji-tip-panel')) return
      follow()
    }
    const docs = new Set<Document>([document, doc])
    const wins = new Set<Window>([window])
    if (doc.defaultView) wins.add(doc.defaultView)
    for (const d of docs) d.addEventListener('scroll', onScroll, true)
    for (const w of wins) w.addEventListener('scroll', onScroll, true)
    return () => {
      if (raf) window.cancelAnimationFrame(raf)
      for (const d of docs) d.removeEventListener('scroll', onScroll, true)
      for (const w of wins) w.removeEventListener('scroll', onScroll, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tipActive, rebindKey])

  const saveAnnotation = (
    term: string,
    body: string,
    style?: AnnotationStyle,
    occurrence?: number,
    anchor?: AnnotationAnchor,
    existingId?: string,
  ): void => {
    storeRef.current.save({
      term,
      body,
      style,
      occurrence: occurrence ?? 0,
      anchor: anchor ?? { type: 'term', term, occurrence: occurrence ?? 0 },
      existingId,
    })
  }

  const annotationOf = (id: string): Annotation | undefined => findAnnotationById(storeRef.current.annotations, id)

  /**
   * Open the tip after a new mark: the store persists first, then the body re-renders the span; both
   * steps are async. Poll meanwhile, and once the span is present open the required level (understand
   * = generate AI gloss, note = level 2 manage page).
   */
  const openCreated = (anchor: AnnotationAnchor, level: 1 | 2, ai: boolean): void => {
    const wanted = annotationAnchorKey(anchor)
    let storeTries = 0
    const waitStore = () => {
      const anno = storeRef.current.annotations.find(
        (a) => annotationAnchorKey(annotationAnchorOf(a)) === wanted,
      )
      if (!anno) {
        if (storeTries++ < 40) window.setTimeout(waitStore, 16)
        return
      }
      const id = annotationDomKey(anno)
      let domTries = 0
      const waitDom = () => {
        const root = rootRef.current
        const spans = root ? markSpansOf(root, id) : []
        const span = spans.find((el) => el.dataset.annoGlobal !== '1') ?? spans[0]
        if (!span) {
          if (domTries++ < 30) window.requestAnimationFrame(waitDom)
          else toast(t('This mark is not in the current view'))
          return
        }
        let mode: GlossOpenMode = 'browse'
        if (ai) {
          if (aiRef.current?.(anno.term, anno.occurrence ?? 0)) mode = 'ai'
          else toast(t('AI explanation is unavailable here'))
        }
        revealTipSpan(span, { level, mode })
      }
      window.requestAnimationFrame(waitDom)
    }
    window.setTimeout(waitStore, 0)
  }

  /**
   * Legacy entry compat: vim / topology cards / stats bar all call it as 'open gloss'.
   * Glosses now live in the unified GlossPanel tip, so this just reveals that card.
   */
  const openGloss = (id: string, _term: string, mode: GlossOpenMode, anchor?: { x: number; y: number }) => {
    revealTipById(id, { mode, ...(anchor ? { anchor } : {}), preserve: true })
  }

  // vim / other commands open glosses here: look up by id, then by anchor back to the same mark
  useEffect(() => {
    setGlossOpener((target) => {
      const list = storeRef.current.annotations
      const anno =
        (target.id ? findAnnotationById(list, target.id) : undefined) ??
        (target.anchor
          ? list.find((a) => annotationAnchorKey(annotationAnchorOf(a)) === annotationAnchorKey(target.anchor!))
          : undefined)
      if (!anno) {
        toast(t('This mark no longer exists; select again'))
        return
      }
      revealTipById(annotationDomKey(anno), { preserve: true })
    })
    return () => setGlossOpener(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /**
   * What each action really does: this single action semantics is shared by all file browser pages.
   * - Understand: mark + AI gloss (if a mark exists, generate directly, no duplicate mark)
   * - Note: mark + open the secondary page to manage glosses
   * - Mark: if the selection already has a mark, open its hover card; otherwise create an empty mark
   */
  const runAction = (key: MenuAction['key'], opts?: { highlight?: HighlightColorKey }): void => {
    if (!menu) return
    const picked = menu
    const term = picked.term ?? ''
    const targets = picked.targets ?? []
    dismiss()
    if (!term) return
    const hitTarget = targets.find((target) => annotationOf(target.id))
    const hit = hitTarget ? annotationOf(hitTarget.id) : undefined
    // Shortcut color click: mark/recolor immediately without opening the tip. Read-only global
    // fallbacks belong to another document, so create a local colored mark instead of mutating it.
    if (key === 'mark' && opts?.highlight !== undefined) {
      const color = opts.highlight
      if (hit && !hitTarget?.globalFallback) {
        storeRef.current.update(withAnnotationHighlight(hit, color))
        toast(t('Highlight color updated'))
        return
      }
      if (cannot(term)) return
      saveAnnotation(term, '', styleForHighlight(color), picked.occurrence ?? 0, picked.anchor)
      toast(t('Highlighted'))
      return
    }
    const plan = planSelectionAction({
      key,
      term,
      ...(hit ? { existingId: annotationDomKey(hit) } : {}),
      ...(hitTarget?.globalFallback ? { onGlobalFallback: true } : {}),
    })
    if (!plan) return
    if (plan.type === 'open') {
      let mode: GlossOpenMode = 'browse'
      if (plan.ai) {
        if (aiRef.current?.(hit?.term ?? term, hit?.occurrence ?? picked.occurrence ?? 0)) mode = 'ai'
        else toast(t('AI explanation is unavailable here'))
      }
      revealTipById(plan.id, {
        level: plan.level,
        mode,
        ...(hitTarget?.globalFallback ? { fallback: true } : {}),
      })
      return
    }
    if (cannot(term)) return
    saveAnnotation(term, '', undefined, picked.occurrence ?? 0, picked.anchor)
    if (plan.toast) {
      toast(t(plan.toast))
      return
    }
    openCreated(picked.anchor, plan.level, plan.ai)
  }

  // Close the tip if its mark disappeared; refresh its anchor rect after DOM re-wrapping (global toggle etc.)
  useEffect(() => {
    if (!tip) return
    const anno = findAnnotationById(storeRef.current.annotations, tip.id)
    if (!anno) {
      setTip(null)
      return
    }
    const root = rootRef.current
    if (!root) return
    const spans = markSpansOf(root, tip.id)
    const span =
      (tip.fallback
        ? spans.find((el) => el.dataset.annoGlobal === '1')
        : spans.find((el) => el.dataset.annoGlobal !== '1')) ?? spans[0]
    if (span) {
      const rect = hostMarkerRect(span)
      setTip((prev) => (prev && prev.id === tip.id ? { ...prev, markerRect: rect } : prev))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.annotations, tip?.id])

  const tipAnno = tip ? annotationOf(tip.id) : undefined
  const tipTab = tipAnno ? aiRef.current?.(tipAnno.term, tipAnno.occurrence ?? 0) : undefined
  const tipPanel: ReactNode =
    tip && tipAnno ? (
      <GlossPanel
        key={`${tip.id}:${tip.token}`}
        term={tipAnno.term}
        glosses={glossesOf(tipAnno)}
        primaryGlossId={
          (tip.fallback && tipAnno.global === true ? firstGlossOf(tipAnno) : primaryGlossOf(tipAnno))?.id
        }
        global={tipAnno.global === true}
        readOnly={storeRef.current.readonlyIds?.has(tip.id) === true}
        highlight={annotationHighlightOf(tipAnno)}
        onSetHighlight={(color) => {
          const latest = annotationOf(tip.id)
          if (latest) storeRef.current.update(withAnnotationHighlight(latest, color))
        }}
        globalSupported
        mode={tip.mode}
        {...(tip.initialLevel ? { initialLevel: tip.initialLevel } : {})}
        {...(tipTab ? { tab: tipTab } : {})}
        {...(tip.anchor ? { anchor: tip.anchor } : {})}
        {...(tip.markerRect ? { markerRect: tip.markerRect } : {})}
        onMouseEnter={clearTipHide}
        onMouseLeave={scheduleTipHide}
        onInteract={() => setTip((prev) => (prev ? { ...prev, pinned: true, hover: false } : prev))}
        onSaveGloss={(gloss) => {
          const latest = annotationOf(tip.id)
          if (!latest) return
          const body = gloss.body.trim()
          if (!body) return
          const existing = glossesOf(latest).find((g) => g.id === gloss.id)
          if (existing) {
            storeRef.current.update(withGloss(latest, { ...existing, ...gloss, body }))
            return
          }
          const next = withGloss(latest, { ...gloss, body })
          storeRef.current.update(latest.global === true ? next : withPrimaryGloss(next, gloss.id))
        }}
        onDeleteGloss={(glossId) => {
          const latest = annotationOf(tip.id)
          if (latest) storeRef.current.update(withoutGloss(latest, glossId))
        }}
        onSetPrimary={(glossId) => {
          const latest = annotationOf(tip.id)
          if (!latest) return
          if (tip.fallback && latest.global === true) storeRef.current.update(withFirstGloss(latest, glossId))
          else storeRef.current.update(withPrimaryGloss(latest, glossId))
        }}
        onToggleGlobal={(next) => {
          const latest = annotationOf(tip.id)
          if (!latest) return
          storeRef.current.update(next ? withGlobalMark(latest) : withoutGlobalMark(latest))
          toast(
            next
              ? t('Global mark enabled: all occurrences without their own mark show the primary definition')
              : t('Global mark disabled; only this occurrence remains'),
          )
        }}
        onUnmark={() => {
          storeRef.current.remove(tip.id)
          setTip(null)
          toast(t('Removed highlight'))
        }}
        onFollowUp={(gloss, at) => {
          const latest = annotationOf(tip.id)
          if (!latest) return
          const tab = aiRef.current?.(latest.term, latest.occurrence ?? 0)
          if (!tab) {
            toast(t('Follow-up is unavailable here'))
            return
          }
          const anchor =
            at ??
            tip.anchor ??
            (tip.markerRect
              ? { x: tip.markerRect.left + tip.markerRect.width / 2, y: tip.markerRect.top }
              : undefined)
          setTip(null)
          setChat({
            annoId: tip.id,
            glossId: gloss.id,
            term: latest.term,
            tab,
            ...(anchor ? { anchor } : {}),
          })
        }}
        onClose={() => {
          clearTipHide()
          setTip(null)
        }}
      />
    ) : null

  const writeGloss = (anno: Annotation, glossId: string, patch: Partial<Gloss>): void => {
    const list = glossesOf(anno)
    const at = list.findIndex((g) => g.id === glossId)
    if (at < 0) return
    const updated = withGloss(anno, { ...list[at]!, ...patch })
    storeRef.current.update(updated)
  }

  const chatAnno = chat ? annotationOf(chat.annoId) : undefined
  const chatGloss = chatAnno ? glossesOf(chatAnno).find((g) => g.id === chat?.glossId) : undefined

  const chatPanel: ReactNode =
    chat && chatAnno && chatGloss ? (
      <UnderstandChatPanel
        term={chat.term}
        tabLabel={chat.tab.title}
        request={{ term: chat.term, tab: chat.tab }}
        explanation={chatGloss.body}
        {...(chatGloss.thread ? { initialThread: chatGloss.thread } : {})}
        {...(chat.anchor ? { anchor: chat.anchor } : {})}
        onPersist={(patch) => writeGloss(chatAnno, chatGloss.id, patch)}
        onClose={() => setChat(null)}
      />
    ) : null

  /**
 * A bubble preview lives inside the message card deck, whose animated cards establish a
 * containing block for `position: fixed` descendants. Without a portal the selection menu and
 * gloss panels are positioned against the card instead of the viewport (and get clipped by
 * the preview's overflow). Portal only in that context so ordinary document surfaces keep
 * their DOM layout and existing query behavior.
 */
  const rootHost =
    rootEl && rootEl.ownerDocument !== document
      ? (rootEl.ownerDocument.defaultView?.frameElement as HTMLElement | null)
      : rootEl
  const portalFloating = Boolean(
    rootEl?.closest('[data-delivery-preview]') || rootHost?.closest('[data-delivery-preview]'),
  )
  const placeFloating = (node: ReactNode): ReactNode =>
    node && portalFloating
      ? createPortal(
          <div data-floating-overlay="1" className="contents">
            {node}
          </div>,
          document.body,
        )
      : node
  const overlay: ReactNode = menuMounted ? (
    placeFloating(
      <SelectionMenuPopup
        menu={menu}
        menuRef={menuRef}
        menuClosing={menuClosing}
        arrow={menuArrow}
        runAction={runAction}
        onClose={dismiss}
      />,
    )
  ) : null

  return {
    menu,
    menuRef,
    menuMounted,
    menuClosing,
    overlay,
    tipPanel: placeFloating(tipPanel),
    chatPanel: placeFloating(chatPanel),
    openMenu,
    dismiss,
    openGloss,
  }
}