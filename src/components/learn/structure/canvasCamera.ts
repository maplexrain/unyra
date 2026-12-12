/**
 * 结构画布的镜头 hook：视口测量（ResizeObserver）、相机状态（x/y/zoom）与 RAF 批量
 * 调度（滚轮高频更新合并到每一帧）、动画跳转（300ms transition 滑过去）、适应画布、
 * 聚焦卡片、双击阅读位、focusTarget 路由、滚轮缩放/平移、屏幕↔世界坐标换算。
 * 相机是**固定的**正交投影（不开 perspective），指针换算只是乘法。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { HeightOf } from '../../../learn/structure'
import { boundsOf, cardWidthOf, centerPan, clampZoom, fitZoom } from '../../../learn/structure'
import { outlineUuid } from '../../../learn/outlineId'
import { FOCUS_VERTICAL, FOCUS_ZOOM } from './canvasTypes'
import { clientToLocal } from './canvasCoords'
import type { CardView } from './structureView'

/** 镜头跳转的过渡：和平面上的 transition-transform 保持一致 */
const CAMERA_TRANSITION = 'transform 300ms cubic-bezier(0.16, 1, 0.3, 1)'

/** 镜头 hook 需要的宿主能力与共享状态 */
export interface CanvasCameraDeps {
  containerRef: RefObject<HTMLDivElement | null>
  planeRef: RefObject<HTMLDivElement | null>
  trashRef: RefObject<HTMLDivElement | null>
  goalId: string
  cards: CardView[]
  height: HeightOf
  /** 节点总包围盒（null = 画布上还没有卡） */
  bounds: { x: number; y: number; width: number; height: number } | null
  /** 外部指定的聚焦目标（chip 路由）：把镜头挪到 uuid 对得上的那张卡 */
  focusTarget?: { nodeId: string; nonce: number } | null
  onFocusHandled?: () => void
  /** 跳转后闪一下的那张卡（900ms 后清掉），状态在宿主 */
  setFlashId: Dispatch<SetStateAction<string | null>>
  setSelectedId: Dispatch<SetStateAction<string | null>>
  setMultiIds: Dispatch<SetStateAction<Set<string> | null>>
  /** 下一次 cards 变了之后要不要自动对镜头（自动排列之后用），宿主写入 */
  fitNextRef: RefObject<boolean>
}

export function useCanvasCamera({
  containerRef,
  planeRef,
  trashRef,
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
   * RAF 批量合并相机更新（滚轮缩放/平移防卡顿）：
   * 高频滚轮/手势事件累积到 pendingCameraRef 中，每一帧 VSync 最多触发一次 React 渲染，
   * 彻底避免一帧内几十次 React 重排导致的掉帧卡顿。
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
    // 手动拖动 / 滚轮接管之前，先把上一段跳转的 transition 摘掉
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
  /** 镜头正在做过渡（这段时间平面带 transition，跳转才是「滑过去」而不是瞬移） */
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
  /* ---------- 视口尺寸（缩放的下限要靠它算） ---------- */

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
  /* ---------- 镜头 ---------- */

  /**
   * 镜头跳转：**滑过去**而不是瞬移。
   *
   * 不能只在同一帧里 setAnimating + setCamera：transition 属性和最终 transform
   * 一起提交时，浏览器可能按「原本没有 transition」处理，结果直接闪过去。
   * 先在平面上落 transition、强制一次样式 flush，再写目标 transform，最后让
   * React 的 camera 状态跟上——这样无论从点击、effect 还是初始 fit 进来都稳定。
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
      // 强制浏览器先认下这个 transition，避免 transition + transform 同帧提交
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
   * 把世界坐标里的一点带到视口中心，并给一个能看清定位标的尺寸。
   * 默认用双击节点同一档 140%——全图缩到 0.8 时一面小旗只有几十像素，
   * 跳过去等于没跳。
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

  /** 闪一下边框：跳转之后告诉用户「你被带到这儿了」 */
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
   * 双击节点：把它带到一个**固定**的阅读位——垂直 40%、水平居中、放大 140%。
   * 走 animateCamera 的过渡（300ms ease-out），是滑过去不是闪过去。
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
     * 画布还没量到尺寸（浮层刚挂上 / 刚切成可见，view 还是 0×0）就先不记账：
     * 这时候算出来的镜头是错的原点，而且**一旦记了 nonce 就再也不会重算**——
     * 「生成节点」当场弹出浮层时那一帧正是这个状态。view 一变本 effect 会再跑，
     * 那时才真的把镜头挪过去（结果同为一次跳转，只是晚一帧）。
     */
    if (!view.width) return
    lastFocusNonce.current = focusTarget.nonce
    const target = cards.find((c) => c.uuid === outlineUuid(focusTarget.nodeId)) ?? cards.find((c) => c.uuid === focusTarget.nodeId)
    if (target) {
      const zoom = Math.max(cameraRef.current.zoom, 1)
      animateCamera({ ...centerPan({ x: target.x, y: target.y, width: cardWidthOf(target.kind), height: height(target) }, view, zoom), zoom })
      setSelectedId(target.uuid)
      flash(target.uuid)
    }
    onFocusHandled?.()
  }, [focusTarget, cards, view, height, onFocusHandled, flash, animateCamera, setSelectedId])

  /* ---------- 滚轮：平移为主，Ctrl/⌘ + 滚轮缩放（RAF 批量调度防卡顿，连续平滑缩放） ---------- */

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
      // Shift + 滚轮：横向滚动（触控板横滑本来就给 deltaX，两种都给上）
      const rawDx = e.shiftKey ? e.deltaY : e.deltaX
      const rawDy = e.shiftKey ? 0 : e.deltaY
      if (rawDx === 0 && rawDy === 0) return
      scheduleCameraUpdate({ ...cam, x: cam.x - rawDx, y: cam.y - rawDy })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [scheduleCameraUpdate, containerRef, planeRef])

  /* ---------- 坐标换算（正交投影：y 除以 cos 就把倾斜还原了） ---------- */

  const toWorld = useCallback((clientX: number, clientY: number) => {
    const el = containerRef.current
    const cam = cameraRef.current
    // 先还原「视口 → 容器内部」（含祖先缩放），再减相机
    const p = el ? clientToLocal(el, clientX, clientY) : { x: clientX, y: clientY }
    return {
      x: (p.x - cam.x) / cam.zoom,
      y: (p.y - cam.y) / cam.zoom,
    }
  }, [containerRef])

  const isOverTrash = useCallback((clientX: number, clientY: number) => {
    const rect = trashRef.current?.getBoundingClientRect()
    if (!rect) return false
    return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom
  }, [trashRef])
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
    focusPoint,
    centerOn,
    focusCard,
    toWorld,
    isOverTrash,
  }
}
