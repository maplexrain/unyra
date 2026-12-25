/* eslint-disable react-refresh/only-export-components */
/**
 * The 'Flag' on the topology canvas — the globally unique location marker.
 *
 * Interaction has two layers:
 * - The flag in front of the node list at the lower-left is the entry. With no flag, drag it into
 *   the canvas; where it is dropped is the pole's landing point.
 * - When a flag exists, it greys out; clicking pans the camera to its position, and a 'recall'
 *   appears beside it to pull the flag back.
 *
 * The on-canvas flag does not go through the main canvas's pointer state machine (otherwise
 * dragging the flag would pick up cards or draw a selection box): it captures the pointer itself,
 * computes world coordinates itself, and hands the new coordinates back to the canvas on release.
 * While picked up, the flag lifts and its ground projection stays at the landing point; on release
 * it settles back over the shadow. There is one red flag only; a new landing overwrites the old
 * one, and whether 'another one' is allowed is guaranteed by the data structure itself.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Undo2 } from 'lucide-react'
import type { StructureFlag } from '../../../learn/structure'
import { t } from '../../../i18n'
import { FLAG_ANCHOR, FlagGlyph, FlagProjectionShadow } from './CanvasFlagArt'

export { FlagGlyph } from './CanvasFlagArt'

/** Display size of the on-canvas flag (4:5 aspect, matching FlagGlyph's viewBox) */
const MARKER_WIDTH = 36
const MARKER_HEIGHT = 45
/** The ghost shadow that follows the pointer while dragging out the handle */
const GHOST_WIDTH = 40
const GHOST_HEIGHT = 50

type SyncPoint = { x: number; y: number }

interface FlagButtonProps {
  flag: StructureFlag | null
  containerRef: RefObject<HTMLDivElement | null>
  toWorld: (clientX: number, clientY: number) => SyncPoint
  onPlace: (point: SyncPoint) => void
  onJump: () => void
  onClear: () => void
}

/**
 * The lower-left flag entry (hung at the front of the node list). Dragging is enabled only when
 * 'there is no flag yet'; once a flag exists it is the jump button, and further dragging only
 * moves the on-canvas flag (see CanvasFlagMarker) — a second one is never copied.
 */
export function CanvasFlagButton({ flag, containerRef, toWorld, onPlace, onJump, onClear }: FlagButtonProps) {
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    moved: boolean
  } | null>(null)
  const suppressClickRef = useRef(false)
  const [ghost, setGhost] = useState<SyncPoint | null>(null)

  const stop = (event: ReactPointerEvent) => {
    event.stopPropagation()
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    stop(event)
    // Flag already exists: this press is a jump click, do not enter drag state
    if (flag) return
    event.preventDefault()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Without pointer capture we can still rely on pointermove; a fallback that does not block interaction
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.stopPropagation()
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 4) drag.moved = true
    if (drag.moved) setGhost({ x: event.clientX, y: event.clientY })
  }

  const endDrag = (event: ReactPointerEvent<HTMLButtonElement>, canceled: boolean) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.stopPropagation()
    dragRef.current = null
    setGhost(null)
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // Capture already lost: nothing to handle
    }
    if (canceled || !drag.moved) return
    /*
     * After drag ends the browser still fires a click; if not suppressed, the just-dropped flag
     * would immediately be treated as a 'jump click' and jump to itself (the camera looks like it
     * bounced for no reason). Suppress this one click only.
     */
    suppressClickRef.current = true
    window.setTimeout(() => {
      suppressClickRef.current = false
    }, 0)
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    ) {
      return
    }
    onPlace(toWorld(event.clientX, event.clientY))
  }

  const onClick = () => {
    if (suppressClickRef.current) return
    if (flag) onJump()
  }

  return (
    <div
      data-canvas-flag-control="true"
      className="relative flex items-center gap-1.5 self-center"
      onPointerDown={stop}
    >
      <button
        type="button"
        data-canvas-flag-button="true"
        data-has-flag={flag ? 'true' : 'false'}
        title={flag ? t('Click to jump to flag') : t('Drag the flag onto the canvas to place it')}
        aria-label={flag ? t('Jump to flag') : t('Place bookmark flag')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => endDrag(event, false)}
        onPointerCancel={(event) => endDrag(event, true)}
        onClick={onClick}
        className="topo-flag-btn"
      >
        <span className="topo-flag-stage" aria-hidden>
          <FlagGlyph width={36} height={45} className="topo-flag-art" />
        </span>
      </button>
      {flag && (
        <button
          type="button"
          data-canvas-flag-recall="true"
          title={t('Recall flag')}
          onPointerDown={stop}
          onClick={(event) => {
            event.stopPropagation()
            onClear()
          }}
          className="flex h-7 cursor-pointer items-center gap-1 rounded-full border border-line/60 bg-card/90 px-2.5 text-[11px] text-ink-soft shadow-sm backdrop-blur transition hover:border-line-strong hover:text-ink"
        >
          <Undo2 size={11} />
          {t('Recall')}
        </button>
      )}
      {ghost &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="pointer-events-none fixed z-[100]"
            style={{
              left: ghost.x - FLAG_ANCHOR.x * GHOST_WIDTH,
              top: ghost.y - FLAG_ANCHOR.y * GHOST_HEIGHT,
            }}
            aria-hidden
          >
            <FlagGlyph width={GHOST_WIDTH} height={GHOST_HEIGHT} />
          </div>,
          document.body,
        )}
    </div>
  )
}

interface FlagMarkerProps {
  flag: StructureFlag
  toWorld: (clientX: number, clientY: number) => SyncPoint
  onChange: (point: SyncPoint) => void
}

/**
 * The on-canvas flag. Like cards it lives in world coordinates, so it follows on zoom/pan;
 * while dragging, the local preview changes first and the structure graph is written on release
 * — one clean operation enters the undo stack once.
 */
export function CanvasFlagMarker({ flag, toWorld, onChange }: FlagMarkerProps) {
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    moved: boolean
  } | null>(null)
  const [preview, setPreview] = useState<SyncPoint | null>(null)
  const previewRef = useRef<SyncPoint | null>(null)
  const [picked, setPicked] = useState(false)

  useEffect(() => {
    if (dragRef.current) return
    previewRef.current = null
    setPreview(null)
  }, [flag.x, flag.y])

  // Also drop the flag when the pointer is released outside the canvas or the window blurs, so it does not stay picked up
  useEffect(() => {
    if (!picked) return
    const drop = () => setPicked(false)
    window.addEventListener('pointerup', drop)
    window.addEventListener('pointercancel', drop)
    window.addEventListener('blur', drop)
    return () => {
      window.removeEventListener('pointerup', drop)
      window.removeEventListener('pointercancel', drop)
      window.removeEventListener('blur', drop)
    }
  }, [picked])

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation()
    event.preventDefault()
    setPicked(true)
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Same as above: do not block pointer movement
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.stopPropagation()
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 2) drag.moved = true
    if (!drag.moved) return
    const next = toWorld(event.clientX, event.clientY)
    previewRef.current = next
    setPreview(next)
  }

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>, canceled: boolean) => {
    setPicked(false)
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.stopPropagation()
    dragRef.current = null
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // Capture already lost: nothing to handle
    }
    const point = canceled ? null : previewRef.current
    previewRef.current = null
    setPreview(null)
    if (point) onChange(point)
  }

  const p = preview ?? flag

  return (
    <div
      data-canvas-flag="true"
      data-picked={picked ? 'true' : 'false'}
      title={t('Drag the flag to move it')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => endDrag(event, false)}
      onPointerCancel={(event) => endDrag(event, true)}
      className={`topo-flag-marker absolute z-40 touch-none select-none${picked ? ' is-picked' : ''}`}
      style={{ left: p.x - FLAG_ANCHOR.x * MARKER_WIDTH, top: p.y - FLAG_ANCHOR.y * MARKER_HEIGHT }}
    >
      <span className="topo-flag-marker-stage">
        <FlagProjectionShadow className="topo-flag-marker-shadow" width={44} height={14} />
        <span className="topo-flag-marker-lift">
          <FlagGlyph width={MARKER_WIDTH} height={MARKER_HEIGHT} />
        </span>
      </span>
    </div>
  )
}
