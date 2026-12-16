/**
 * Camera hook for the structure canvas: viewport measurement (ResizeObserver), camera state
 * (x/y/zoom) and RAF batching (high-frequency wheel updates merged per frame), animated jump
 * (300ms transition glide), fit-to-canvas, focus card, double-click reading position, focusTarget
 * routing, wheel zoom/pan, and screen↔world coordinate conversion. The camera is a **fixed**
 * orthographic projection (no perspective), so pointer conversion is just multiplication.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { HeightOf } from '../../../learn/structure'
import { boundsOf, cardWidthOf, centerPan, clampZoom, fitZoom } from '../../../learn/structure'
import { FOCUS_VERTICAL, FOCUS_ZOOM } from './canvasTypes'
import { clientToLocal } from './canvasCoords'
import type { CardView } from './structureView'

/** Camera jump transition: kept in step with the plane's transition-transform. */
const CAMERA_TRANSITION = 'transform 300ms cubic-bezier(0.16, 1, 0.3, 1)'

/** Host capabilities and shared state needed by the camera hook. */
export interface CanvasCameraDeps {
  containerRef: RefObject<HTMLDivElement | null>
  planeRef: RefObject<HTMLDivElement | null>
  goalId: string
  cards: CardView[]
  height: HeightOf
  /** Overall node bounding box (null = no cards on the canvas yet). */
  bounds: { x: number; y: number; width: number; height: number } | null
  /** Externally specified focus target (chip route): move the camera to the card whose uuid matches. */
  focusTarget?: { nodeId: string; nonce: number } | null
  onFocusHandled?: () => void
  /** The card that flashes after the jump (cleared after 900ms); state lives in the host. */
  setFlashId: Dispatch<SetStateAction<string | null>>
  setSelectedId: Dispatch<SetStateAction<string | null>>
  setMultiIds: Dispatch<SetStateAction<Set<string> | null>>
  /** Whether to auto-fit the lens after the next cards change (used after auto-layout), written by the host. */
  fitNextRef: RefObject<boolean>
}

export function useCanvasCamera({
  containerRef,
  planeRef,
  goalId,
  cards,
  height,
  bounds,
  focusTarget,
  onFocusHandled,
  setFlashId,
  setSelectedId,
  setMultiIds,
  fitNextRef,
}: CanvasCameraDeps) {

  const [view, setView] = useState({ width: 0, height: 0 })
  const [camera, setCamera] = useState({ x: 72, y: 72, zoom: 1 })
  const cameraRef = useRef(camera)
  const setCameraSync = useCallback((next: { x: number; y: number; zoom: number }) => {
    cameraRef.current = next
    setCamera(next)
  }, [])
  const pendingCameraRef = useRef<{ x: number; y: number; zoom: number } | null>(null)
  const wheelRafRef = useRef<number | null>(null)
  /**
   * RAF batching of camera updates (prevents jank on wheel zoom/pan): high-frequency wheel/gesture
   * events accumulate into pendingCameraRef; at most one React render per VSync frame, eliminating
   * the frame drops from dozens of React re-renders inside a single frame.
   */
  const scheduleCameraUpdate = useCallback((nextCam: { x: number; y: number; zoom: number }) => {
    pendingCameraRef.current = nextCam
    cameraRef.current = nextCam
    if (wheelRafRef.current == null) {
      wheelRafRef.current = requestAnimationFrame(() => {
        wheelRafRef.current = null
        if (pendingCameraRef.current) {
          const next = pendingCameraRef.current
          pendingCameraRef.current = null
          setCamera(next)
        }
      })
    }
  }, [])

  const flushPendingCamera = useCallback(() => {
    if (wheelRafRef.current != null) {
      cancelAnimationFrame(wheelRafRef.current)
      wheelRafRef.current = null
    }
    // Before manual drag / wheel takes over, remove the previous jump's transition first.
    if (planeRef.current) planeRef.current.style.transition = 'none'
    if (pendingCameraRef.current) {
      const next = pendingCameraRef.current
      pendingCameraRef.current = null
      setCameraSync(next)
    }
  }, [planeRef, setCameraSync])

  useEffect(() => {
    return () => {
      if (wheelRafRef.current != null) {
        cancelAnimationFrame(wheelRafRef.current)
      }
    }
  }, [])
  /** The camera is animating (the plane carries a transition during this window, so the jump glides instead of teleporting). */
  const [animating, setAnimating] = useState(false)
  const animTimer = useRef<number | null>(null)
  const flashTimer = useRef<number | null>(null)
  const fittedRef = useRef(false)
  const boundsRef = useRef(bounds)
  boundsRef.current = bounds
  const viewRef = useRef(view)
  viewRef.current = view
  const heightRef = useRef(height)
  heightRef.current = height
  /* ---------- Viewport size (the zoom floor is computed from it) ---------- */

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const measure = () => {
      const rect = el.getBoundingClientRect()
      setView((prev) => (prev.width === rect.width && prev.height === rect.height ? prev : { width: rect.width, height: rect.height }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [containerRef])
  /* ---------- Camera ---------- */

  /**
   * Camera jump: **glide over**, not teleport.
   *
   * You cannot setAnimating + setCamera in the same frame: when the transition property and final
   * transform are submitted together, the browser may treat it as 'no transition originally', and
   * it flashes over directly. First lay the transition on the plane, force a style flush, then
   * write the target transform, and finally let React's camera state catch up — stable whether the
   * entry comes from click, effect, or initial fit.
   */
  const animateCamera = useCallback((next: { x: number; y: number; zoom: number }) => {
    cameraRef.current = next
    if (wheelRafRef.current != null) {
      cancelAnimationFrame(wheelRafRef.current)
      wheelRafRef.current = null
      pendingCameraRef.current = null
    }
    const plane = planeRef.current
    if (plane) {
      plane.style.transition = CAMERA_TRANSITION
      // Force the browser to register this transition first, avoiding transition + transform submitted in one frame.
      void plane.offsetWidth
      plane.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.zoom})`
    }
    setAnimating(true)
    setCamera(next)
    if (animTimer.current !== null) window.clearTimeout(animTimer.current)
    animTimer.current = window.setTimeout(() => {
      animTimer.current = null
      setAnimating(false)
      if (planeRef.current) planeRef.current.style.transition = ''
    }, 340)
  }, [planeRef])

  const fit = useCallback(() => {
    const box = boundsOf(cards, height)
    if (!box || !view.width || !view.height) return
    const zoom = fitZoom(box, view)
    animateCamera({ ...centerPan(box, view, zoom), zoom })
  }, [cards, height, view, animateCamera])

  /**
   * Bring a world-coordinate point to the viewport center, at a size that shows the locator
   * clearly. Defaults to the same 140% tier as double-click: when the whole graph is at 0.8 a
   * small flag is only tens of pixels; jumping there equals no jump.
   */
  const focusPoint = useCallback(
    (x: number, y: number, zoom = FOCUS_ZOOM) => {
      const v = viewRef.current
      if (!v.width || !v.height) return
      animateCamera({ x: v.width / 2 - x * zoom, y: v.height / 2 - y * zoom, zoom })
    },
    [animateCamera],
  )

  useEffect(() => {
    fittedRef.current = false
  }, [goalId])

  useEffect(() => {
    if (fitNextRef.current) {
      fitNextRef.current = false
      fit()
      return
    }
    if (fittedRef.current) return
    if (!view.width || !bounds) return
    fittedRef.current = true
    fit()
  }, [view.width, bounds, fit, fitNextRef])

  /** Flash the border: tell the user 'you were brought here' after the jump. */
  const flash = useCallback((id: string) => {
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current)
    setFlashId(id)
    flashTimer.current = window.setTimeout(() => {
      flashTimer.current = null
      setFlashId(null)
    }, 900)
  }, [setFlashId])
  useEffect(
    () => () => {
      if (flashTimer.current !== null) window.clearTimeout(flashTimer.current)
    },
    [],
  )
  useEffect(
    () => () => {
      if (animTimer.current !== null) window.clearTimeout(animTimer.current)
    },
    [],
  )

  const centerOn = useCallback(
    (id: string) => {
      const card = cards.find((c) => c.uuid === id)
      if (!card || !view.width) return
      const zoom = Math.max(cameraRef.current.zoom, 1)
      animateCamera({
        ...centerPan({ x: card.x, y: card.y, width: cardWidthOf(card.kind), height: height(card) }, view, zoom),
        zoom,
      })
      setSelectedId(id)
      flash(id)
    },
    [cards, view, height, flash, animateCamera, setSelectedId],
  )

  /**
   * Double-click a node: bring it to a **fixed** reading position — 40% vertical, horizontally
   * centered, 140% zoom. It goes through animateCamera's transition (300ms ease-out), gliding over
   * rather than flashing.
   */
  const focusCard = useCallback(
    (card: CardView) => {
      if (!view.width || !view.height) return
      animateCamera({
        x: view.width / 2 - (card.x + cardWidthOf(card.kind) / 2) * FOCUS_ZOOM,
        y: view.height * FOCUS_VERTICAL - (card.y + height(card) / 2) * FOCUS_ZOOM,
        zoom: FOCUS_ZOOM,
      })
      setSelectedId(card.uuid)
      setMultiIds(null)
      flash(card.uuid)
    },
    [view, height, animateCamera, flash, setSelectedId, setMultiIds],
  )

  const lastFocusNonce = useRef<number | null>(null)
  useEffect(() => {
    if (!focusTarget || focusTarget.nonce === lastFocusNonce.current) return
    /*
     * Do not record yet when the canvas has not been measured (overlay just mounted / just became
     * visible, view still 0×0): the computed camera origin would be wrong, and **once a nonce is
     * recorded it never recomputes** — the frame where the overlay pops on 'generate node' is
     * exactly this state. This effect reruns when view changes; that is when the camera really
     * moves (the result is still one jump, just one frame late).
     */
    if (!view.width) return
    lastFocusNonce.current = focusTarget.nonce
    const target = cards.find((c) => c.uuid === focusTarget.nodeId)
    if (target) {
      const zoom = Math.max(cameraRef.current.zoom, 1)
      animateCamera({ ...centerPan({ x: target.x, y: target.y, width: cardWidthOf(target.kind), height: height(target) }, view, zoom), zoom })
      setSelectedId(target.uuid)
      flash(target.uuid)
    }
    onFocusHandled?.()
  }, [focusTarget, cards, view, height, onFocusHandled, flash, animateCamera, setSelectedId])

  /* ---------- Wheel: pan first, Ctrl/⌘ + wheel zoom (RAF batched to avoid jank, continuous smooth zoom) ---------- */

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const cam = cameraRef.current
      if (animTimer.current !== null) {
        window.clearTimeout(animTimer.current)
        animTimer.current = null
      }
      if (planeRef.current) {
        planeRef.current.style.transition = 'none'
      }
      setAnimating(false)

      if (e.ctrlKey || e.metaKey) {
        const rect = el.getBoundingClientRect()
        const px = e.clientX - rect.left
        const py = e.clientY - rect.top
        const normDelta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY
        const clampedDelta = Math.max(-120, Math.min(120, normDelta))
        const factor = Math.exp(-clampedDelta * 0.0018)
        const next = clampZoom(cam.zoom * factor, boundsRef.current, viewRef.current)
        if (next === cam.zoom) return
        const k = next / cam.zoom
        scheduleCameraUpdate({ x: px - (px - cam.x) * k, y: py - (py - cam.y) * k, zoom: next })
        return
      }
      // Shift + wheel: horizontal scroll (trackpad horizontal swipe already gives deltaX; support both).
      const rawDx = e.shiftKey ? e.deltaY : e.deltaX
      const rawDy = e.shiftKey ? 0 : e.deltaY
      if (rawDx === 0 && rawDy === 0) return
      scheduleCameraUpdate({ ...cam, x: cam.x - rawDx, y: cam.y - rawDy })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [scheduleCameraUpdate, containerRef, planeRef])

  /* ---------- Coordinate conversion (orthographic projection: y ÷ cos restores the tilt) ---------- */

  const toWorld = useCallback((clientX: number, clientY: number) => {
    const el = containerRef.current
    const cam = cameraRef.current
    // First restore 'viewport → inside container' (including ancestor zoom), then subtract the camera.
    const p = el ? clientToLocal(el, clientX, clientY) : { x: clientX, y: clientY }
    return {
      x: (p.x - cam.x) / cam.zoom,
      y: (p.y - cam.y) / cam.zoom,
    }
  }, [containerRef])

  return {
    view,
    camera,
    cameraRef,
    boundsRef,
    viewRef,
    animating,
    setAnimating,
    setCameraSync,
    scheduleCameraUpdate,
    flushPendingCamera,
    animTimer,
    fit,
    animateCamera,
    focusPoint,
    centerOn,
    focusCard,
    toWorld,
  }
}
