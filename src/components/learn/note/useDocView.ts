/**
 * What this file owns: the document area's 'view state' — body outline and current section
 * being read, Ctrl + wheel body font-size zoom, and scroll-position restore and reporting
 * (the useDocScroll call site).
 *
 * Three hooks are split by responsibility; body rendering lives in DocBody and is unrelated
 * to them: useDocOutline (outline + jump), useDocZoom (font size), useDocScrollMemory
 * (reading position). The activeHeadingAt criterion is kept alone at the top of the file —
 * scroll highlight and zoom anchor share it, so the two do not drift apart (it originally
 * lived in NodeNote).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  SCALE_HUD_MS,
  SCALE_ZOOM_STEP,
  clampDocScale,
  getAppearance,
  setAppearance,
  subscribeAppearance,
} from '../../../lib/appearance'
import { useDocScroll } from '../../../lib/docScroll'
import { flashHeading } from '../../../lib/headingFlash'
import {
  collectOutline,
  headingAt,
  headingJumpTarget,
  headingsOf,
  sameOutline,
  type OutlineNode,
} from '../../../lib/outline'
import { smoothScrollTo } from '../../../lib/smoothScroll'
import { DOC_CONTENT_MOUNTED } from '../../../lib/docRenderEvents'
import type { DocKind } from '../../../learn/types'

/** When jumping from the outline, the heading lands this many px below the container top: not flush to the top edge, nor too far */
const JUMP_GAP = 16
/** When judging 'scrolled to this section', how many px the heading may pass the container top */
const ACTIVE_SLACK = 84
/* Font-size zoom feel (step size, how long the hint shows) is shared with the chat area, see lib/appearance */

/**
 * Which heading in the body is currently being read: the last one to pass the container top.
 * Scroll highlight and zoom anchor share this single criterion, so the two do not drift
 * apart.
 */
function activeHeadingAt(
  root: HTMLElement | null,
  box: HTMLElement,
): { index: number; el: HTMLElement } | null {
  const heads = headingsOf(root)
  const top = box.getBoundingClientRect().top
  let found: { index: number; el: HTMLElement } | null = null
  for (let i = 0; i < heads.length; i++) {
    // It must pass the top a ways to count as 'reached this section': right on the line the eye is still reading the previous section
    if (heads[i].getBoundingClientRect().top - top > ACTIVE_SLACK) break
    found = { index: i, el: heads[i] }
  }
  return found
}

/** The document area's three anchor elements: the body measures size, scrolls, and positions relative to them; passed in as-is from above */
interface DocRefs {
  rootRef: RefObject<HTMLDivElement | null>
  scrollRef: RefObject<HTMLDivElement | null>
  bodyRef: RefObject<HTMLDivElement | null>
}

/** What outline extraction and jumping read from: the body HTML */
interface OutlineOpts extends DocRefs {
  html: string
}

/**
 * Body outline + current section being read.
 *
 * The returned outline / activeIndex / jumpTo are packed into an OutlineHandle by the
 * rendering component and handed upward (the floating outline entry is in DocFloat, see
 * the note in components/learn/DocOutline).
 */
export function useDocOutline({ bodyRef, scrollRef, html }: Omit<OutlineOpts, 'rootRef'>) {
  /** 'Stop now' for the running jump animation; a new jump and unmount must stop the old one first */
  const cancelScroll = useRef<(() => void) | null>(null)
  /** Body outline; empty when the body has no headings */
  const [outline, setOutline] = useState<OutlineNode[]>([])
  /** Which heading is currently read (-1 = not yet at the first) */
  const [activeIndex, setActiveIndex] = useState(-1)

  /**
   * Extract the outline after the body lands. It lives in a layout effect because child
   * layout effects run before the parent's — MarkdownView writes the html into the
   * container right then, so by here the DOM is final content; if extraction waited one
   * frame later, the outline would flash empty before appearing.
   */
  useLayoutEffect(() => {
    const next = collectOutline(bodyRef.current)
    // On AI word-by-word writing this runs every time the body changes; if the headings are unchanged, do not swap the array reference,
    // so the scroll listener below does not keep reattaching
    setOutline((prev) => (sameOutline(prev, next) ? prev : next))
  }, [html, bodyRef])

  /**
   * Body incremental mount: first chunk / completion do not change the html, so the layout
   * effect does not catch it. Listen for the local event MarkdownView fires once the DOM
   * settles, and re-extract the outline.
   */
  useLayoutEffect(() => {
    const root = bodyRef.current
    if (!root) return
    const sync = () => {
      const next = collectOutline(root)
      setOutline((prev) => (sameOutline(prev, next) ? prev : next))
    }
    root.addEventListener(DOC_CONTENT_MOUNTED, sync)
    return () => root.removeEventListener(DOC_CONTENT_MOUNTED, sync)
  }, [bodyRef])

  /** On body scroll, mark the current section: take the last heading to pass the container top */
  useEffect(() => {
    const box = scrollRef.current
    if (!box || !outline.length) return
    let raf = 0
    const measure = () => {
      raf = 0
      setActiveIndex(activeHeadingAt(bodyRef.current, box)?.index ?? -1)
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure)
    }
    box.addEventListener('scroll', onScroll, { passive: true })
    raf = requestAnimationFrame(measure)
    return () => {
      box.removeEventListener('scroll', onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [outline, bodyRef, scrollRef])

  // On unmount (switching node remounts this component), stop any still-running scroll animation
  useEffect(
    () => () => {
      cancelScroll.current?.()
    },
    [],
  )

  /** Click a heading in the outline: ease-scroll to that section and highlight the heading on arrival */
  const jumpTo = (index: number) => {
    const box = scrollRef.current
    if (!box) return
    cancelScroll.current?.()
    cancelScroll.current = smoothScrollTo(
      box,
      () => {
        const head = headingAt(bodyRef.current, index)
        // If the heading cannot be fetched yet (body is being rewritten wholesale), stay put; do not throw the reader elsewhere
        if (!head) return box.scrollTop
        return headingJumpTarget(box, head, JUMP_GAP)
      },
      // Do not flash when stopped midway (the user takes over scrolling); flashing would look like pushing them onward
      () => flashHeading(headingAt(bodyRef.current, index)),
    )
  }

  return { outline, activeIndex, jumpTo }
}

/** Font-size zoom: dragging the wheel changes the whole document's layout, so this section spells out the listener scope and anchors */
interface DocZoomOpts extends DocRefs {
  /** Externally controlled font-size factor (local file tabs use it to hook appearance settings); if omitted, keeps its own copy */
  scale?: number
  /**
   * Whether the preview container has mounted: local files load before rendering, so during
   * loading the ref is still null. Wait for it to become true before attaching the wheel
   * listener; otherwise the effect runs once early and never reattaches.
   */
  ready?: boolean
  /** Pass false for previews that do not support wheel zoom (e.g. the html iframe) */
  enabled?: boolean
}

/** Body font-size zoom: returns the current factor and the status of the bottom-right ratio hint (see the effect below) */
export function useDocZoom({
  rootRef,
  bodyRef,
  scrollRef,
  scale: controlledScale,
  ready = true,
  enabled = true,
}: DocZoomOpts) {
  /** Body text-size factor: adjusted with Ctrl + wheel, stored in appearance settings, persists across node switches and reopen */
  const [localScale, setLocalScale] = useState(() => controlledScale ?? getAppearance().docScale)
  const docScale = controlledScale ?? localScale
  /**
   * Tabs are persistent: other teaching-doc tabs stay mounted in the DOM even when hidden.
   * When Ctrl+wheel changes the global docScale in one document, other tabs must follow
   * immediately; otherwise switching there still shows the old size, looking like 'this
   * tab has no live zoom'.
   */
  useEffect(() => {
    if (controlledScale !== undefined) return
    return subscribeAppearance(() => {
      const next = getAppearance().docScale
      setLocalScale((prev) => (prev === next ? prev : next))
    })
  }, [controlledScale])
  /** Bottom-right ratio hint: shows for a while then fades out */
  const [zoomPct, setZoomPct] = useState(100)
  const [zoomHud, setZoomHud] = useState(false)
  const zoomTimer = useRef<number | null>(null)
  /** Before zoom, record this section's distance from the container top; after zoom, restore it to that position */
  const zoomAnchor = useRef<{ index: number; offset: number } | null>(null)
  /** Whether this zoom batch has already measured the anchor: repeated wheel turns in the same frame do not re-measure, avoiding forced relayout from the intermediate state */
  const anchorPinned = useRef(false)

  /**
   * Write the factor to the body root node. **Not through React style**: write in the wheel
   * first, state catches up right after, both holding the same value; this way re-renders
   * of DocBody / the preview column never push the visual size back to the old value.
   * Changing the factor in the settings panel and mounting on document switch also go
   * through here, no relying on the caller to write it again on the JSX.
   */
  useLayoutEffect(() => {
    bodyRef.current?.style.setProperty('--doc-scale', String(docScale))
  }, [docScale, ready, bodyRef])

  /**
   * Ctrl + wheel adjusts the body font size.
   *
   * Only Ctrl / Cmd are recognized (trackpad two-finger pinch also goes through a ctrlKey
   * wheel event); without a modifier, let the event through to scroll as-is, do not steal
   * it. preventDefault also blocks the browser's own zoom.
   *
   * The size is inherited document-wide (`--doc-scale`); one step recomputes styles and
   * re-breaks lines for every body node, 400–550ms per pass on large docs (perf record: 10k
   * nodes UpdateLayoutTree ≈120ms, Layout ≈256ms). This is the layout cost itself; you
   * cannot lay out only a part, nor delay applying until release — otherwise the body does
   * not follow the wheel and the feel is broken (lesson from 2026-12-10). The approach here:
   * **write the visual size into the DOM on the spot in the wheel event** (the browser
   * merges same-frame writes into one style/layout pass), React state merges per frame; a
   * mouse step is visible in frame, and the trackpad's small dense deltas do not queue a
   * long string of state updates.
   */
  useEffect(() => {
    if (!enabled || !ready) return
    // The listener attaches to the whole document display area (including the left outline bar), not just the body container:
    // Ctrl + wheel must behave the same across the same region; it cannot zoom on the left and do something else on the right
    const area = rootRef.current
    const box = scrollRef.current
    if (!area || !box) return

    /** Wheel steps accumulated this frame: React state lands once per frame; the visual size was already written with each event */
    let pendingNotches = 0
    let frame = 0

    /**
     * Write the target factor **directly to the body root node**, changing the type first;
     * React state merges per frame after.
     *
     * Why not rely on setState alone in `commit`: large-document layout takes 400–500ms
     * per pass; React 19 puts default-priority rAF updates into concurrent rendering, and
     * they may be interrupted repeatedly while the wheel continues — visually like 'it
     * zooms only on release'. Write the CSS variable first; the browser lays out by it
     * next frame. State only persists the factor and drives the HUD / anchor. The two end up
     * with the same value.
     */
    const paintScale = (value: number) => {
      bodyRef.current?.style.setProperty('--doc-scale', String(value))
    }

    /**
     * Record the anchor once before a zoom batch starts. Later wheel turns in the same frame
     * do not re-measure geometry — otherwise every measurement forces a relayout under the
     * intermediate state 'size changed but layout not finished yet'. Reset after the layout
     * effect consumes the anchor.
     */
    const pinAnchor = () => {
      if (anchorPinned.current) return
      anchorPinned.current = true
      const at = activeHeadingAt(bodyRef.current, box)
      zoomAnchor.current = at
        ? { index: at.index, offset: at.el.getBoundingClientRect().top - box.getBoundingClientRect().top }
        : null
    }

    /** Land this frame's accumulated steps into React state (the visual size was already written in the wheel) */
    const commit = () => {
      frame = 0
      const notches = pendingNotches
      pendingNotches = 0
      if (!notches) return
      const prev = getAppearance().docScale
      const next = clampDocScale(prev * SCALE_ZOOM_STEP ** notches)
      if (next === prev) {
        // At top/bottom: keep the original value visually; the anchor is no longer needed
        paintScale(prev)
        zoomAnchor.current = null
        anchorPinned.current = false
        return
      }
      paintScale(next)
      setAppearance({ ...getAppearance(), docScale: next })
      setLocalScale(next)
    }

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(commit)
    }

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      // Convert deltas from various sources into 'steps': pixel mode ≈100 per step, line mode ≈3 lines per step;
      // Trackpad pinch deltas are small and dense; proportional conversion keeps the feel consistent with the wheel
      const unit = e.deltaMode === 1 ? 3 : 100
      const notches = Math.max(-3, Math.min(3, -e.deltaY / unit))
      if (!notches) return

      pendingNotches += notches
      // At top/bottom the value stops changing, but the ratio hint still shows — otherwise it looks like the wheel did nothing
      const target = clampDocScale(getAppearance().docScale * SCALE_ZOOM_STEP ** pendingNotches)
      // Record the anchor before changing the size: this step is visible on the spot, no waiting for React's next frame
      pinAnchor()
      paintScale(target)
      schedule()
      setZoomPct(Math.round(target * 100))
      setZoomHud(true)
      if (zoomTimer.current !== null) window.clearTimeout(zoomTimer.current)
      zoomTimer.current = window.setTimeout(() => {
        zoomTimer.current = null
        setZoomHud(false)
      }, SCALE_HUD_MS)
    }

    area.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      area.removeEventListener('wheel', onWheel)
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      // On unmount / view switch, write the not-yet-landed frame back to settings (no setState; the component may already be gone)
      if (pendingNotches) {
        const prev = getAppearance().docScale
        const next = clampDocScale(prev * SCALE_ZOOM_STEP ** pendingNotches)
        pendingNotches = 0
        if (next !== prev) setAppearance({ ...getAppearance(), docScale: next })
      }
      anchorPinned.current = false
      if (zoomTimer.current !== null) {
        window.clearTimeout(zoomTimer.current)
        zoomTimer.current = null
      }
    }
  }, [rootRef, bodyRef, scrollRef, ready, enabled])

  /**
   * Size changed: restore the recorded section to its original position. It lives in a
   * layout effect (DOM relaid out at the new size but not yet on screen), so no jump is
   * visible.
   */
  useLayoutEffect(() => {
    const anchor = zoomAnchor.current
    zoomAnchor.current = null
    // Anchor consumed; the next wheel batch may re-measure the current layout
    anchorPinned.current = false
    const box = scrollRef.current
    if (!anchor || !box) return
    const head = headingAt(bodyRef.current, anchor.index)
    if (!head) return
    box.scrollTop += head.getBoundingClientRect().top - box.getBoundingClientRect().top - anchor.offset
  }, [docScale, bodyRef, scrollRef])

  return { docScale, zoomPct, zoomHud }
}

/**
 * Reading position: back to top on document switch; report to the parent on scroll (throttle
 * lives in the parent-level hook).
 *
 * A persistent body cannot set scrollTop under display:none, so restore happens on 'first
 * shown' (the mechanism inside useDocScroll, see lib/docScroll).
 */
export function useDocScrollMemory({
  scrollRef,
  scrollTop,
  onScrollTop,
  active,
  nodeId,
  docKind,
  docNote,
}: {
  scrollRef: RefObject<HTMLDivElement | null>
  /** Last reading position (px) and scroll-position reporting: see lib/docScroll */
  scrollTop?: number
  onScrollTop?: (top: number) => void
  active: boolean
  /** Document identity triple (node.id / doc.kind / doc.note): any change goes back to top */
  nodeId: string
  docKind: DocKind
  docNote?: string
}) {
  // Back to top on fresh mount. Switching node or document changes this component's key (see LearnWorkspace),
  // so this actually runs once at mount; it is kept so reading still starts from the top without relying on that parent key.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
    // Switching note also goes back to top: two notes of the same node are two different contents
  }, [nodeId, docKind, docNote, scrollRef])

  /*
   * Reading position: report once per scroll (throttle in the parent-level hook); next open
   * returns to this section. A persistent body cannot set scrollTop under display:none, so
   * restore happens on 'first shown'.
   */
  /**
   * The callback that returns the scroll container must be **stable**: useDocScroll takes it
   * as an effect dependency; an arrow written fresh each render would make the scroll
   * listener repeatedly detach and reattach (and on detach a position report is also sent,
   * equal to writing the scroll position to the store on every re-render). The container
   * itself is persistent (see scrollRef above), so the same one can be returned throughout.
   */
  const scrollBox = useCallback(() => scrollRef.current, [scrollRef])
  useDocScroll(scrollBox, scrollTop, onScrollTop, active)
}
