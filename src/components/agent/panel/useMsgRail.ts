/**
 * All logic for the message locate rail: measure each user message's position, compute hit
 * areas, decide whether the rail still shows.
 *
 * Moved out whole from AgentPanel's big function. What is measured here is live DOM geometry;
 * the comment explains 'why it must be measured this way, and when measuring is not allowed' —
 * unchanged when moved. What draws it is MsgRail.tsx; scroll-following lives in useScrollFollow.ts.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConversationMessage } from '../../../agent/types'
import { isInstructionMark } from '../../../agent/messageKind'
import { RAIL_MIN_WIDTH, RAIL_PAD, RAIL_PITCH } from './constants'
import { layoutHeld, onLayoutRelease } from '../../../lib/layoutHold'
import type { MsgAnchor } from './types'
import { messagePreview } from './preview'
import { t } from '../../../i18n'

export interface MsgRail {
  /** Points on the rail, recomputed on message / size / font change */
  anchors: MsgAnchor[]
  /** Which point the pointer is over (popover follows it) */
  railHover: string | null
  setRailHover: (next: string | null | ((prev: string | null) => string | null)) => void
  /** Which one is currently read (the highlighted one) */
  railActive: string | null
  setRailActive: (next: string | null) => void
  /** Whether the mentor bar is wide enough: not wide enough, the rail stays hidden (criterion in RAIL_MIN_WIDTH) */
  railWide: boolean
  /** The one the popover currently shows (null when no hover) */
  hoverAnchor: MsgAnchor | null
  /**
   * Re-measure the rail: the caller mounts a useLayoutEffect that calls it on 'message / streaming
   * content / font' change (duplicate requests in the same frame merge into the last one: the
   * measured result is unchanged, avoiding intermediate forced layouts, see scheduleMeasure)
   */
  measureAnchors: () => void
}

/**
 * @param messages currently displayed messages; anchors are taken only from their user
 *   messages and mentor actions (with mark)
 * @param refs the DOM batch shared with useScrollFollow: scroll container (measured top uses
 *   the same pixels as its scrollTop), whole panel (the rail mounts on it, measured in panel
 *   coordinates), each message's DOM, and the points written back after measuring (onScroll
 *   reads from there)
 *
 * The useLayoutEffect that 're-measures on every message / streaming-content change' stays in
 * the caller (AgentPanel): it must mount **after** this hook to stay ordered after the
 * 'pinned to bottom' effect as before the split.
 */
export function useMsgRail(
  messages: ConversationMessage[],
  refs: {
    scrollRef: React.RefObject<HTMLDivElement | null>
    rootRef: React.RefObject<HTMLDivElement | null>
    msgRefs: React.RefObject<Map<string, HTMLDivElement>>
    railAnchorsRef: React.RefObject<MsgAnchor[]>
  },
): MsgRail {
  const { scrollRef, rootRef, msgRefs, railAnchorsRef } = refs
  /** Points on the rail, recomputed on message / size / font change */
  const [anchors, setAnchors] = useState<MsgAnchor[]>([])
  /**
   * Whether the rail is really displayed right now.
   *
   * Why a separate ref: measuring anchors requires getBoundingClientRect per message, a
   * **forced whole-page layout**; a history session with dozens of messages spends tens of extra
   * milliseconds on startup for this, and the rail is hidden when the bar is too narrow (see
   * RAIL_MIN_WIDTH below), so measuring is wasted. Ref rather than state: when measureAnchors
   * identity changes, the effects hanging on it all rerun; no need to rebuild for that.
   */
  const railLiveRef = useRef(false)
  /** Which point the pointer is over (popover follows it), and which one is currently read (highlighted) */
  const [railHover, setRailHover] = useState<string | null>(null)
  const [railActive, setRailActive] = useState<string | null>(null)
  /** Whether the mentor bar is wide enough: not wide enough, the rail stays hidden (criterion in RAIL_MIN_WIDTH) */
  const [railWide, setRailWide] = useState(false)

  /**
   * Re-measure the rail.
   *
   * Message tops always go through getBoundingClientRect subtraction (not offsetTop): list
   * content carries zoom; only viewport coordinates live in the same pixel system as the scroll
   * container's scrollTop.
   */
  const measureAnchors = useCallback(() => {
    // If the rail is hidden there is no such thing as an anchor (see railLiveRef): no forced layout for something invisible
    if (!railLiveRef.current) return
    // The following spots read identity-stable refs (react(refs) cannot tell they are inside the callback body)
    // eslint-disable-next-line react/refs
    const box = scrollRef.current
    // eslint-disable-next-line react/refs
    const panel = rootRef.current
    if (!box || !panel) return
    const boxTop = box.getBoundingClientRect().top
    const rows: Array<{ id: string; text: string; top: number }> = []
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i]
      // Anchors = things the user said + the workflow instructions the mentor itself initiated (divider bar)
      if (m.role !== 'user') continue
      /*
       * Prompt injections (persona / format / skill library / module) draw no divider bar — they
       * merge into that turn's process group (see agent/messageKind), so they have no own line to
       * point at and naturally do not take an anchor.
       */
      if (m.hidden && !isInstructionMark(m)) continue
      /*
       * Adjacent mentor actions already merge into **one** divider line in the message list (see
       * HiddenDivider), so the rail puts one anchor per cluster: the first message in it. If each
       * hidden message took a point, visually several anchors would point at the same line.
       * The criterion recognizes 'is the previous one an **instruction**', not 'is the previous one a
       * hidden message': a prompt injection wedged between two instructions does not split that
       * divider; the next instruction is still the second item in the same cluster.
       */
      if (m.hidden && messages[i - 1] && isInstructionMark(messages[i - 1])) continue
      // eslint-disable-next-line react/refs
      const el = msgRefs.current.get(m.id)
      if (!el) continue
      rows.push({
        id: m.id,
        text: m.hidden ? t(m.mark ?? 'Tutor action') : messagePreview(m),
        top: el.getBoundingClientRect().top - boxTop + box.scrollTop,
      })
    }
    /*
     * Points on the rail are spaced evenly by 'which number message', not by its position in the
     * conversation.
     * Position-based spacing feels intuitive but does not work: with two messages at the start and
     * end, a big gap opens in the middle, and the reader cannot match up (which point was that
     * line?); with dozens they crowd into one line.
     * Even spacing always means 'top to bottom = first to last', RAIL_PITCH between points; when
     * there are more messages than one screen, the whole track splits evenly (span / (n-1)), no
     * overflow at either end.
     */
    const span = Math.max(0, box.clientHeight - RAIL_PAD * 2)
    const pitch = rows.length > 1 ? Math.min(RAIL_PITCH, span / (rows.length - 1)) : 0
    // If the cluster fits, center it; when full, this formula naturally falls back to RAIL_PAD at top and bottom
    const start = (box.clientHeight - pitch * (rows.length - 1)) / 2
    // The rail mounts on the whole panel (against its right edge), so add the list's offset from the panel top (header)
    const listTop = boxTop - panel.getBoundingClientRect().top
    const next: MsgAnchor[] = rows.map((r, i) => ({
      ...r,
      y: listTop + start + i * pitch,
      // The hit area takes this spacing: adjacent items meet head to tail. When the spacing crowds below 4px, apply a floor,
      // otherwise those points shrink to an invisible seam
      h: Math.max(4, pitch),
    }))
    // onScroll reads it when judging 'which line is read now', so after measuring write the ref first (that is an event callback, not part of render)
    // eslint-disable-next-line react/refs
    railAnchorsRef.current = next
    // Do not write back when the value is unchanged: writing on every ResizeObserver callback causes a needless re-render
    // Height must compare too: spacing changes with count, and when h changes these points must re-space
    const same = (p: MsgAnchor, i: number): boolean => {
      const q = next[i]
      return p.id === q.id && p.y === q.y && p.top === q.top && p.h === q.h
    }
    setAnchors((prev) => (prev.length === next.length && prev.every(same) ? prev : next))
    // scrollRef / rootRef / msgRefs / railAnchorsRef are all identity-stable refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages])

  /** The measurement already queued this frame (0 = none): however many requests arrive in the same frame it runs once */
  const frameRef = useRef(0)

  /**
   * Request a re-measure: merge to **at most once per frame**.
   *
   * Why this economy is possible: what is measured above is the **current** DOM geometry, and the
   * earlier reads in the same frame see the same unchanged layout — those intermediate reads never
   * get a chance to be drawn; only the one at frame end matters. So after merging, the measured
   * result is byte-identical to 'measure immediately on every request'; what is saved is only
   * the intermediate forced whole-page layouts computed for nothing.
   *
   * While streaming, the caller (AgentPanel's useLayoutEffect) calls once per chunk; with dozens of
   * history messages that is the main per-token cost.
   */
  const scheduleMeasure = useCallback(() => {
    if (frameRef.current) return
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0
      measureAnchors()
    })
    // measureAnchors is 'the measuring method for this messages batch'; when it changes, this wrapper changes too (same cadence as before the merge)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measureAnchors])

  /** On unmount cancel the frame not yet run: the component is gone by then, nobody reads the result */
  useEffect(
    () => () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current)
    },
    [],
  )

  /**
   * Re-measure on size change: container height decides how points space on the rail, bar width
   * decides whether the rail shows at all, so both the panel itself and the scroll container are
   * observed.
   */
  useEffect(() => {
    // eslint-disable-next-line react/refs
    const panel = rootRef.current
    // eslint-disable-next-line react/refs
    const box = scrollRef.current
    if (!panel || !box || typeof ResizeObserver === 'undefined') return
    const sync = () => {
      const wide = panel.clientWidth >= RAIL_MIN_WIDTH
      railLiveRef.current = wide
      setRailWide(wide)
    }
    /*
     * What is measured here is anchors; one measure needs getBoundingClientRect per item (forced
     * whole-page layout), so measure only when this pass really needs it: sync settles 'is the bar
     * wide enough' first; when narrow, measureAnchors exits early on its own (see railLiveRef).
     *
     * Note: do not move this call into rAF — measured slower that way. On startup this subscribe
     * segment runs only **after the first frame paints** (React schedules passive effects after
     * paint); measuring once now does not affect when the window appears. Scheduling it into rAF
     * would land before the next frame's paint, shoving whole-page layout back onto the first-frame
     * path; window display dropped from 506 ms to 705 ms.
     */
    const remeasure = () => {
      sync()
      // While dragging the divider the gate is held: geometry changes every frame, measuring is wasted and costs a whole-page layout for nothing
      // (who holds the gate, and how the missed measure is made up on release, see lib/layoutHold)
      if (layoutHeld()) return
      measureAnchors()
    }
    remeasure()
    const ro = new ResizeObserver(remeasure)
    ro.observe(panel)
    ro.observe(box)
    /*
     * Make up one measurement at the drag-release moment: the last frame's RO may have been held
     * by the gate, and the post-release size happens not to change anymore (RO goes quiet); without
     * this pass the rail keeps old geometry. Schedule into the next frame: by then the layout from
     * release has settled, and the measured value is final.
     */
    const offRelease = onLayoutRelease(() => {
      if (frameRef.current) return
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = 0
        sync()
        measureAnchors()
      })
    })
    return () => {
      ro.disconnect()
      offRelease()
    }
    // Above reads identity-stable refs; the only dependency is measuring anchors
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measureAnchors])

  /** The rail popover's currently shown one (null when no hover) */
  const hoverAnchor = railHover ? (anchors.find((a) => a.id === railHover) ?? null) : null

  return {
    anchors,
    railHover,
    setRailHover,
    railActive,
    setRailActive,
    railWide,
    hoverAnchor,
    // Exposed as just 're-measure' still: the per-frame merge of duplicate requests is not leaked out; callers change no line
    measureAnchors: scheduleMeasure,
  }
}
