/* eslint-disable react-refresh/only-export-components */
/**
 * 拓扑画布上的「Flag」——全局唯一的定位红旗。
 *
 * 交互分两层：
 * - 右侧居中的圆钮里就是那面旗。没有旗时从圆钮里把旗拖进画布，松手处就是旗杆落点；
 * - 有旗时圆钮里的旗变灰，点圆钮把镜头带到旗的位置，圆钮下方出现「召回」把旗收回。
 *
 * 画布上的旗不经过主画布的指针状态机（否则拖动旗会顺手拖起卡片、拉选框）：
 * 自己捕获指针、自己换算世界坐标，松手才把新坐标交回画布。红旗只有一个，
 * 新落点直接覆盖旧落点，是否允许“再来一面”由数据结构本身保证。
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Undo2 } from 'lucide-react'
import type { StructureFlag } from '../../../learn/structure'
import { t } from '../../../i18n'

/** 红旗图形：旗杆 + 三角旗面；颜色交给外层 currentColor（放下后红、已放置时灰） */
export function FlagGlyph({ width = 22, height = 30 }: { width?: number; height?: number }) {
  return (
    <svg width={width} height={height} viewBox="0 0 24 32" fill="none" aria-hidden>
      <path d="M5 30.2V2.2" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      <path
        d="M5.2 3.4c4.4-2 7.8 2.9 13.6 1.2v8.6c-5.8 1.7-9.2-3.2-13.6-1.2z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="0.8"
        strokeLinejoin="round"
      />
    </svg>
  )
}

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
        className={`flex h-12 w-12 cursor-pointer touch-none flex-col items-center justify-center gap-0.5 rounded-full border bg-card/90 shadow-lg backdrop-blur transition select-none hover:bg-card active:scale-95 ${
          flag
            ? 'border-line/55 text-ink-faint hover:border-line-strong'
            : 'border-seal/35 text-seal hover:border-seal/60'
        }`}
      >
        <FlagGlyph width={20} height={26} />
        <span className={`text-[8px] font-semibold tracking-[0.14em] ${flag ? 'text-ink-faint' : 'text-seal/85'}`}>
          FLAG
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
            className="pointer-events-none fixed z-[100] -translate-x-1/2 -translate-y-full text-seal drop-shadow-lg"
            style={{ left: ghost.x, top: ghost.y }}
            aria-hidden
          >
            <FlagGlyph width={30} height={40} />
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

  useEffect(() => {
    if (dragRef.current) return
    previewRef.current = null
    setPreview(null)
  }, [flag.x, flag.y])

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation()
    event.preventDefault()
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
      title={t('拖动红旗可以改位置')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => endDrag(event, false)}
      onPointerCancel={(event) => endDrag(event, true)}
      className="absolute z-40 cursor-grab touch-none select-none active:cursor-grabbing"
      style={{ left: p.x - 5, top: p.y, transform: 'translateY(-100%)' }}
    >
      <div className="text-seal drop-shadow-[0_2px_3px_rgba(0,0,0,0.28)]">
        <FlagGlyph width={26} height={36} />
      </div>
      {/* 旗杆底端的小落点：让“插在哪”一眼可见，也方便抓住 */}
      <div className="absolute -bottom-[2px] left-[3px] h-[5px] w-[5px] -translate-x-1/2 rounded-full bg-seal/80 shadow" />
    </div>
  )
}
