/* eslint-disable react-refresh/only-export-components */
/**
 * 拓扑画布上的「Flag」——全局唯一的定位红旗。
 *
 * 交互分两层：
 * - 右侧居中的圆钮里就是那面旗。没有旗时从圆钮里把旗拖进画布，松手处就是旗杆落点；
 * - 有旗时圆钮里的旗变灰，点圆钮把镜头带到旗的位置，圆钮下方出现「召回」把旗收回。
 *
 * 画布上的旗不经过主画布的指针状态机（否则拖动旗会顺手拖起卡片、拉选框）：
 * 自己捕获指针、自己换算世界坐标，松手才把新坐标交回画布。抓起来时旗面抬高、
 * 地面投影留在落点；松手落回盖住影子。红旗只有一个，新落点直接覆盖旧落点，
 * 是否允许“再来一面”由数据结构本身保证。
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Undo2 } from 'lucide-react'
import type { StructureFlag } from '../../../learn/structure'
import { t } from '../../../i18n'
import { FLAG_ANCHOR, FlagGlyph, FlagProjectionShadow } from './CanvasFlagArt'

export { FlagGlyph } from './CanvasFlagArt'

/** 画布上那面旗的显示尺寸（宽高比 4:5，与 FlagGlyph 的 viewBox 一致） */
const MARKER_WIDTH = 36
const MARKER_HEIGHT = 45
/** 拖出圆钮时跟着指针走的那面影子 */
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
 * 右侧圆钮。拖动只在“还没有旗”时开启；已经有旗时它就是跳转按钮，
 * 再拖只会移动画布上的那面旗（见 CanvasFlagMarker），不会复制出第二面。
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
    // 已有旗：这一下属于点击跳转，不进入拖放态
    if (flag) return
    event.preventDefault()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 没有指针捕获也能靠 pointermove；补一个兜底，不阻断交互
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
      // 捕获已经丢了：无需处理
    }
    if (canceled || !drag.moved) return
    /*
     * 拖动结束后浏览器仍会补一个 click；不压掉它，刚放下的旗会立刻被当成“点击跳转”
     * 跳到它自己身上（看起来像镜头莫名弹了一下）。只压这一下。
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
      className="absolute right-4 top-1/2 z-20 flex -translate-y-1/2 flex-col items-center gap-2"
      onPointerDown={stop}
    >
      <button
        type="button"
        data-canvas-flag-button="true"
        data-has-flag={flag ? 'true' : 'false'}
        title={flag ? t('点击跳转到红旗位置') : t('按住红旗拖到画布上放置')}
        aria-label={flag ? t('跳转到红旗') : t('放置定位红旗')}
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
          title={t('召回红旗')}
          onPointerDown={stop}
          onClick={(event) => {
            event.stopPropagation()
            onClear()
          }}
          className="flex h-7 cursor-pointer items-center gap-1 rounded-full border border-line/60 bg-card/90 px-2.5 text-[11px] text-ink-soft shadow-sm backdrop-blur transition hover:border-line-strong hover:text-ink"
        >
          <Undo2 size={11} />
          {t('召回')}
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
 * 画布里的那面旗。它和卡片一样活在世界坐标里，所以缩放/平移时跟着走；
 * 拖动时先改本地预览，松手才写结构图——一张干净的操作只进一次撤回栈。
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

  // 指针在画布外松开、窗口失焦时也要把旗子放下，避免一直停在提起状态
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
      // 同上：不阻断指针移动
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
      // 捕获已经丢了：无需处理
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
      title={t('拖动红旗可以改位置')}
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
