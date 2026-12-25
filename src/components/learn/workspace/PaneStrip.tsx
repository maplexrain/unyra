/**
 * Top of the **side pane** in the agents page: **the landing point where the same
 * tab bar moves down** + the drag-width bar between the two columns.
 *
 * Convention (final after the user's four rounds of correction on 2026-12-02,
 * tweaked again 2026-12-04):
 * - There is **only one tab bar app-wide**: while the side pane is open it moves
 *   wholesale to the side pane top, leaving only the two app entries in the top bar
 *   middle (settings / agents; they are pinned to the top bar and do not follow the
 *   strip); close the side pane and it moves back. So this file does not draw its own
 *   <TabBar>; it only connects it in `children` — the strip holds **document tabs**,
 *   no 'one copy in top bar, one in side pane';
 * - The strip sits **horizontally at the side pane top**, not as a vertical left
 *   column (the previous version's left vertical list was explicitly rejected);
 * - The lit entry in the strip is the **side pane's own activation**
 *   (agentPane.tabId), separate from global activation;
 * - The 'collapse side pane' button is **no longer top-right** (user 2026-12-04):
 *   it moved to the bar head, right after the mode-switch button (see PaneToggle's
 *   renderPaneClose and TabBar's afterLeading). This button and the mode switch have
 *   **different duties**: the mode switch jumps to the open tab after collapsing the
 *   bar, while this one leaves the user on the agents page after collapse. So there
 *   is no top-right button here; the strip runs all the way to the right edge;
 * - Height must **fill** these 40px (`items-stretch`, not `items-center`): tabs in
 *   the bar are `h-full`; once the container aligns by content height, tabs drop to
 *   ~20px and the bottom border floats in mid-air too (user 2026-12-02 'tabs not
 *   full-height in sidebar').
 */
import type { ReactNode } from 'react'
import { useRef } from 'react'
import { t } from '../../../i18n'
import { holdLayout, releaseLayout } from '../../../lib/layoutHold'
import { clampAgentPanePct, effectiveAgentPanePct, setAgentPaneLivePct, setAgentPanePct } from './agentPane'
import {
  collectPaneGeometry,
  flushPendingPaneGeometry,
  handBackPaneGeometry,
  paintPaneGeometry,
} from './paneDragGeometry'

export interface PaneStripArgs {
  /** That tab bar (computed fresh by GroupBody and passed in; same element as the top-bar mode; the two bar-head buttons are inside it) */
  children: ReactNode
}

export function PaneStrip({ children }: PaneStripArgs) {
  /** While dragging width, this bar's own left must be written along (see paneDragGeometry) */
  const stripRef = useRef<HTMLDivElement | null>(null)
  return (
    <>
      <div
        ref={stripRef}
        data-doc-pane-strip=""
        className="absolute top-0 right-0 z-20 flex h-10 items-stretch gap-1 border-b border-line/60 bg-paper"
        // Left edge comes from the CSS variable (left column width, see workspace.css's [data-doc-split])
        style={{ left: 'var(--moji-pane-left)' }}
      >
        {/*
         * Bar body: same container duty as `.topbar-tabs` in the top bar — give this
         * strip a definite width; when tabs overflow, scroll horizontally inside the
         * strip. The two bar-head buttons (mode switch / collapse pane) are in
         * children. **No overflow-hidden here**: on mode switch the bar flies in from
         * the old container, and clipping at the side pane's left edge leaves only its
         * sudden final appearance (see workspace/tabBarMorph). Tabs' own overflow is
         * held by TabStrip's overflow-x-auto, and the TabBar root node presses width
         * into the strip with max-w-full.
         */}
        <div className="flex h-full min-w-0 flex-1 items-stretch overflow-visible">{children}</div>
      </div>

      {/*
       * Grab bar between the two columns: drag to change width (only the percentage
       * changes, clamped in agentPane). A narrow strip pressed on the column boundary,
       * not blocking selection and clicks in the body.
       */}
      <div
        data-doc-pane-grab=""
        title={t('Drag to resize side pane')}
        className="absolute top-0 bottom-0 z-20 w-1.5 cursor-col-resize hover:bg-seal/30"
        style={{ left: 'calc(var(--moji-pane-left) - 0.1875rem)' }}
        onPointerDown={(e) => {
          const box = e.currentTarget.parentElement
          const stripEl = stripRef.current
          if (!box || !stripEl) return
          const width = box.getBoundingClientRect().width
          if (width <= 0) return
          const startX = e.clientX
          // The last width drag may not have finished restoring (commit queued to idle, restore queued to rAF); settle it before taking the original value
          flushPendingPaneGeometry(box)
          // Start point reads the live value in the module: the release commit may still be in the idle queue, so the pct in props is stale
          const startPct = effectiveAgentPanePct()
          e.currentTarget.setPointerCapture(e.pointerId)
          /*
           * Turn off geometry tweening for both columns during the drag (see
           * workspace.css's [data-doc-resizing]): every frame changes --moji-pane-left; a
           * 0.26s easing would become 'drifting slowly after the hand'.
           */
          box.setAttribute('data-doc-resizing', '')
          /*
           * 'Do not measure yet': the chat column's useMsgRail is woken every frame by
           * ResizeObserver and runs a full-page measurement, reading intermediate frames
           * (see lib/layoutHold's note). Close the door during drag, open it on release; that
           * final measurement runs as usual.
           */
          holdLayout()

          /*
           * **The drag writes inline geometry for only these few dozen elements — neither
           * the store nor the CSS variables** (2026-12-03 report of 'width drag stutter';
           * 2026-12-04 trace located the real cause):
           * - Writing the store: setAgentPanePct emits, the whole GroupBody re-renders,
           *   pointermove cannot keep up;
           * - Changing `--moji-pane-left`: it is an **inherited property**; changing it every
           *   frame makes Blink mark the whole tree 'inheritance changed', measured at
           *   **35ms full style recalc per frame** (Layout only 0.2ms).
           *   Now only the geometry of a few spots such as [data-doc-right] /
           *   [data-doc-right-flex] / .moji-chat-layer is written per frame (see
           *   paneDragGeometry), and recalc scope narrows to these few dozen nodes.
           */
          const geom = collectPaneGeometry(box, stripEl, e.currentTarget)
          let livePct = startPct
          let frame = 0
          const paint = () => {
            frame = 0
            paintPaneGeometry(geom, `${100 - livePct}%`)
            // Also write into module level: if another re-render happens mid-drag, GroupBody reads this copy, not bouncing back to the old width
            setAgentPaneLivePct(livePct)
          }
          const move = (ev: PointerEvent) => {
            // Dragging left = side pane widens: invert the displacement, then convert to percentage by slot width
            livePct = clampAgentPanePct(startPct + ((startX - ev.clientX) / width) * 100)
            if (!frame) frame = requestAnimationFrame(paint)
          }
          const up = () => {
            if (frame) cancelAnimationFrame(frame)
            frame = 0
            box.removeAttribute('data-doc-resizing')
            releaseLayout()
            window.removeEventListener('pointermove', move)
            window.removeEventListener('pointerup', up)
            window.removeEventListener('pointercancel', up)
            /*
             * On release **do not get stuck at the finger-lifted moment**: committing pct
             * re-renders GroupBody once (68ms in the trace); running it synchronously puts all of
             * that on pointerup. The frame is already correct (inline geometry was written long
             * ago), so let the finger release finish immediately and queue the commit to
             * browser idle; afterward remove the inline geometry and hand geometry control back
             * to `--moji-pane-left`.
             */
            const commit = () => {
              if (livePct !== startPct) setAgentPanePct(livePct)
              setAgentPaneLivePct(null)
              // Wait until React writes the new percentage into the variable and the value catches up, then hand geometry control back (otherwise it jumps back to the old width)
              handBackPaneGeometry(box, geom, `${100 - livePct}%`)
            }
            if (typeof window.requestIdleCallback === 'function') {
              window.requestIdleCallback(commit, { timeout: 400 })
            } else {
              window.setTimeout(commit, 0)
            }
          }
          window.addEventListener('pointermove', move)
          window.addEventListener('pointerup', up)
          window.addEventListener('pointercancel', up)
        }}
      />
    </>
  )
}
