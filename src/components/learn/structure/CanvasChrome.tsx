/**
 * 结构画布的「画布外框」渲染件： KindIcon（palette 行的自绘类型图标）、
 * ControlButton（右下角工具组的图标按钮）、以及工具组 / 节点列表 / 垃圾桶 /
 * 拖拽影子这四块悬浮 UI。全部是展示件：逐项 props + 内联回调，不带自己的状态。
 */

import { memo, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, ChevronUp, FolderTree, LayoutGrid } from 'lucide-react'
import type { StructureMap } from '../../../learn/structure'
import {
  boundsOf,
  clampZoom,
  EDGE_STYLES,
  LAYOUT_MODES,
  type EdgeStyle,
  type LayoutMode,
} from '../../../learn/structure'
import type { NodeKind } from '../../../learn/v4/types'
import { kindLabel } from '../../../learn/v4/registry'
import { t } from '../../../i18n'
import { ICON_STROKE, PALETTE_FILE_ITEMS, PALETTE_TOP, type PalettePreset } from './canvasTypes'
import { FileTypeIcon } from '../FileTypeIcon'
import { toneOf } from './structureView'
import { ghostSizeOf } from './canvasCoords'

/**
 * palette 行的图标：全部 24×24、描边 2、圆角端点——与 lucide 同一套笔画语言
 * （自绘图标纪律：比例先对齐成熟图形语言，不自造异形字）。图形口径：
 * 文档=带折角与行线的纸、大纲=圆点列表、笔记=折角便签、试卷=带勾的夹板、
 * 超级文档=闪光。
 */
export const KindIcon = memo(function KindIcon({ kind, size = 16 }: { kind: NodeKind; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  }
  if (kind === 'doc') {
    return (
      <svg {...common}>
        <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
        <path d="M14 2v4a2 2 0 0 0 2 2h4" />
        <path d="M10 9H8" />
        <path d="M16 13H8" />
        <path d="M16 17H8" />
      </svg>
    )
  }
  if (kind === 'video') {
    // monitor-play 的同款笔画：屏幕 + 居中播放三角 + 底座（比例对齐 lucide，不自造异形）
    return (
      <svg {...common}>
        <path d="M10 7.5v9l7-4.5Z" />
        <rect width="20" height="14" x="2" y="3" rx="2" />
        <path d="M8 21h8" />
        <path d="M12 17v4" />
      </svg>
    )
  }
  if (kind === 'directory') {
    // 文件夹 + 内部两行缩进条目：一眼是「一个目录」（比例对齐 lucide，不自造异形）
    return (
      <svg {...common}>
        <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
        <path d="M10 12h6" />
        <path d="M10 16h4" />
      </svg>
    )
  }
  if (kind === 'exam') {
    return (
      <svg {...common}>
        <rect width="8" height="4" x="8" y="2" rx="1" />
        <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
        <path d="m9 14 2 2 4-4" />
      </svg>
    )
  }
  if (kind === 'file') {
    return (
      <svg {...common}>
        <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
        <polyline points="14 2 14 8 20 8" />
      </svg>
    )
  }
  if (kind === 'web') {
    // 地球（lucide globe 同款笔画）：一条赤道 + 一条经线，一眼是「一个页面/一个站点」。
    // 与 file 的纸不同——文件是「本机的一份」，网页是「网上的一页」。
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="10" />
        <path d="M2 12h20" />
        <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z" />
      </svg>
    )
  }
  if (kind === 'classroom') {
    return (
      <svg {...common}>
        <path d="M2 3h20" />
        <path d="M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3" />
        <path d="m7 21 5-5 5 5" />
      </svg>
    )
  }
  if (kind === 'group') {
    // 两层堆叠 + 内嵌线条：视觉归纳，不是大纲的列表图标。
    return (
      <svg {...common}>
        <rect x="3" y="5" width="14" height="14" rx="2.4" />
        <path d="M7 9h6M7 12h4M7 15h5" />
        <path d="M17 8h2.5a1.5 1.5 0 0 1 1.5 1.5V19a2 2 0 0 1-2 2h-9" />
      </svg>
    )
  }

  return (
    <svg {...common}>
      <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L13.663 8.5a2 2 0 0 0 1.401 1.398l6.135 1.581a.5.5 0 0 1 0 .964L13.5 14.063a2 2 0 0 0-1.4 1.402l-1.582 6.135a.5.5 0 0 1-.963 0z" />
      <path d="M20 3v4" />
      <path d="M22 5h-4" />
      <path d="M4 17v2" />
      <path d="M5 18H3" />
    </svg>
  )
})

/**
 * 右下角工具组的图标按钮：文字说明只住在悬停 tip 里，平时零占位。
 * tip 从按钮**左侧**探出——工具组贴着画布右下角，右边没有地方。
 */
export function ControlButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="topo-ctrl">
      {children}
      <span className="topo-ctrl-tip">{label}</span>
    </button>
  )
}


/**
 * 右下角「排列方式」菜单：当前方式直接写在按钮上，点开向上弹。
 * 选任何一项都会按该方式重排整张图，并写回坐标与 layoutMode。
 */
export function CanvasLayoutMenu({
  mode,
  onPick,
}: {
  mode: LayoutMode
  onPick: (mode: LayoutMode) => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const options: Array<{ mode: LayoutMode; label: string; hint: string }> = [
    { mode: 'folded', label: t('分层折叠'), hint: t('按层级折列，父子成组') },
    { mode: 'dense', label: t('纯密铺'), hint: t('最短列装填，卡片更紧凑') },
  ]

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const current = options.find((option) => option.mode === mode) ?? options[0]

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        data-layout-menu
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('排列方式：{0}', current.label)}
        className="topo-ctrl topo-ctrl-wide shrink-0"
        onClick={() => setOpen((value) => !value)}
      >
        <LayoutGrid size={13} />
        <span>{current.label}</span>
        <ChevronUp
          size={10}
          className={`transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        <div
          role="menu"
          className="topo-menu absolute right-0 bottom-full z-50 mb-2 w-[224px] p-1 text-[12px] text-ink"
        >
          <div className="px-2 pb-1 pt-1.5 text-[10px] text-ink-faint">{t('排列方式')}</div>
          {LAYOUT_MODES.map((optionMode) => {
            const option = options.find((item) => item.mode === optionMode) ?? options[0]
            const isActive = option.mode === mode
            return (
              <button
                key={option.mode}
                type="button"
                role="menuitemradio"
                aria-checked={isActive}
                data-layout-option={option.mode}
                className="topo-menu-item topo-menu-option"
                onClick={() => {
                  setOpen(false)
                  onPick(option.mode)
                }}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[12px] font-medium">{option.label}</span>
                  <span className="mt-0.5 block text-[10px] leading-4 text-ink-faint">{option.hint}</span>
                </span>
                {isActive && <Check size={12} className="mt-0.5 shrink-0 text-seal" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}


/** 缩放读数：画布右下角工具组里的百分比 */
export function CanvasControls({
  camera,
  cameraRef,
  setCameraSync,
  cards,
  height,
  view,
  edgeStyle,
  saved,
  onChange,
  layoutMode,
  canUndo,
  undo,
  fit,
  onArrange,
  onToggleViewMode,
  onOpenTour,
}: {
  camera: { x: number; y: number; zoom: number }
  cameraRef: RefObject<{ x: number; y: number; zoom: number }>
  setCameraSync: (next: { x: number; y: number; zoom: number }) => void
  cards: Array<{ uuid: string; kind: NodeKind; x: number; y: number }>
  height: (c: { uuid: string; kind: NodeKind }) => number
  view: { width: number; height: number }
  edgeStyle: EdgeStyle
  saved: StructureMap | undefined
  onChange: (next: StructureMap) => void
  layoutMode: LayoutMode
  canUndo: boolean
  undo: () => void
  fit: () => void
  onArrange: (mode: LayoutMode) => void
  onToggleViewMode?: () => void
  onOpenTour: () => void
}) {
  const zoomPct = Math.round(camera.zoom * 100)
  return (
    <div
      data-tour="controls"
      className="topo-panel topo-controls absolute right-4 bottom-4 z-20 flex items-center gap-0.5 px-1.5 py-1 text-[11px] text-ink-soft"
    >
      <ControlButton
        label={t('缩小')}
        onClick={() => {
          const cam = cameraRef.current
          const next = clampZoom(cam.zoom - 0.15, boundsOf(cards, height), view)
          if (next !== cam.zoom) setCameraSync({ ...cam, zoom: next })
        }}
      >
        <svg {...ICON_STROKE}>
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.3-4.3" />
          <path d="M8 11h6" />
        </svg>
      </ControlButton>
      <span className="topo-zoom">{zoomPct}%</span>
      <ControlButton
        label={t('放大')}
        onClick={() => {
          const cam = cameraRef.current
          const next = clampZoom(cam.zoom + 0.15, boundsOf(cards, height), view)
          if (next !== cam.zoom) setCameraSync({ ...cam, zoom: next })
        }}
      >
        <svg {...ICON_STROKE}>
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.3-4.3" />
          <path d="M11 8v6" />
          <path d="M8 11h6" />
        </svg>
      </ControlButton>
      <span className="topo-sep" />
      <ControlButton
        label={edgeStyle === 'straight' ? t('切换为曲线') : t('切换为直线')}
        onClick={() => {
          const next = EDGE_STYLES[(EDGE_STYLES.indexOf(edgeStyle) + 1) % EDGE_STYLES.length]
          // 只是显示口径，不进撤回栈（Ctrl+Z 不该把线拉回曲线）
          onChange({ ...(saved ?? { version: 2, positions: {} }), edgeStyle: next })
        }}
      >
        <svg {...ICON_STROKE}>
          {edgeStyle === 'straight' ? <path d="M4 18C10 18 14 6 20 6" /> : <path d="M5 19 19 5" />}
        </svg>
      </ControlButton>
      <ControlButton label={t('撤回上一步')} disabled={!canUndo} onClick={undo}>
        <svg {...ICON_STROKE}>
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11" />
        </svg>
      </ControlButton>
      <ControlButton label={t('适应画布')} onClick={fit}>
        <svg {...ICON_STROKE}>
          <path d="M8 3H5a2 2 0 0 0-2 2v3" />
          <path d="M16 3h3a2 2 0 0 1 2 2v3" />
          <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
          <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
        </svg>
      </ControlButton>
      <CanvasLayoutMenu mode={layoutMode} onPick={onArrange} />
      {onToggleViewMode && (
        <>
          <span className="topo-sep" />
          <ControlButton label={t('切换为大纲树视图')} onClick={onToggleViewMode}>
            <FolderTree size={13} />
          </ControlButton>
        </>
      )}
      <span className="topo-sep" />
      <ControlButton label={t('新手教学')} onClick={onOpenTour}>
        <svg {...ICON_STROKE}>
          <circle cx="12" cy="12" r="10" />
          <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
          <path d="M12 17h.01" />
        </svg>
      </ControlButton>
    </div>
  )
}

const paletteItemLabel = (kind: NodeKind, preset?: PalettePreset) =>
  PALETTE_FILE_ITEMS.find((item) => item.preset === preset)?.label ?? t(kindLabel(kind))

/** 二级文件项按「第二后缀」取图标：.exam.xml / .lesson.xml / .superdoc.html 各自有专属字形 */
const PALETTE_FILE_ICON: Record<PalettePreset, string> = {
  superdoc: 'a.superdoc.html',
  classroom: 'a.lesson.xml',
  exam: 'a.exam.xml',
  markdown: 'a.md',
  txt: 'a.txt',
  tex: 'a.tex',
  word: 'a.docx',
}

function paletteFileIcon(preset: PalettePreset | undefined, size: number) {
  return <FileTypeIcon name={preset ? PALETTE_FILE_ICON[preset] : 'a.file'} size={size} />
}

/** 悬停 tip：宽度固定、贴在行右侧（见 .topo-palette-tip） */
const PALETTE_TIP_WIDTH = 248
const PALETTE_TIP_GAP = 10
/** 离开一行到进下一行之间留的宽限，免得 tip 闪两下 */
const PALETTE_TIP_CLOSE_DELAY = 140

interface PaletteTipState {
  left: number
  /** 行的垂直中心：tip 以它为中线，CSS 里 translate -50% */
  top: number
  label: string
  hint: string
  kind: NodeKind
}

/**
 * 左侧悬浮节点列表：一级项是实体大类，文件组**默认展开**，行本身拖出普通节点、箭头开合。
 * 二级项才带 data-palette-kind + preset；拖动镜头（panning）时整块列表收起，松手后再滑回来。
 *
 * 鼠标经过某一项时，右侧弹一张说明这条节点「拿来干什么」的 tip。tip 走 portal 挂到 body：
 * 列表自身是 overflow-y: auto，绝对定位的子元素会被它裁掉。
 */
export function CanvasPalette({
  paletteRef,
  hidden = false,
}: {
  paletteRef: RefObject<HTMLDivElement | null>
  hidden?: boolean
}) {
  const [filesOpen, setFilesOpen] = useState(true)
  const [tip, setTip] = useState<PaletteTipState | null>(null)
  const closeTimer = useRef<number | null>(null)

  const cancelClose = (): void => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
  }
  const closeNow = (): void => {
    cancelClose()
    setTip(null)
  }
  /** 换行时立刻换内容；离开时留一点宽限，免得在相邻两行之间闪 */
  const closeSoon = (): void => {
    cancelClose()
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null
      setTip(null)
    }, PALETTE_TIP_CLOSE_DELAY)
  }
  const openTip = (node: HTMLElement, label: string, hint: string, kind: NodeKind): void => {
    cancelClose()
    const rect = node.getBoundingClientRect()
    const left = Math.min(rect.right + PALETTE_TIP_GAP, window.innerWidth - PALETTE_TIP_WIDTH - 8)
    const top = Math.max(12, Math.min(rect.top + rect.height / 2, window.innerHeight - 24))
    setTip({ left, top, label, hint, kind })
  }

  // 收起列表（拖镜头）或卸载时，tip 必须一起走，否则会留在画布上
  useEffect(() => {
    if (!hidden) return
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
    setTip(null)
  }, [hidden])
  useEffect(
    () => () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    },
    [],
  )

  return (
    <>
      <div
        ref={paletteRef}
        data-tour="palette"
        className={`topo-panel topo-palette absolute left-4 top-[12.25rem] z-20 flex flex-col ${hidden ? 'is-hidden' : ''}`}
      >
        <div className="topo-palette-heading">{t('节点')}</div>
        {PALETTE_TOP.map((item) =>
          item.expandable ? (
            <div key={item.key} className="topo-palette-group">
              <div
                data-palette-kind={item.kind}
                data-palette-group-toggle={item.key}
                data-palette-top={item.key}
                title={t(item.label)}
                className={`topo-palette-item ${toneOf(item.kind)}`}
                onMouseEnter={(e) => openTip(e.currentTarget, t(item.label), t(item.hint), item.kind)}
                onMouseLeave={closeSoon}
                onPointerDown={closeNow}
              >
                <span className="topo-palette-icon">
                  <KindIcon kind={item.kind} size={15} />
                </span>
                <span className="topo-palette-label">{t(item.label)}</span>
                <button
                  type="button"
                  data-palette-group={item.key}
                  aria-expanded={filesOpen}
                  aria-label={t('文件节点：展开选择')}
                  title={filesOpen ? t('收起文件节点') : t('展开文件节点')}
                  className="topo-palette-expand"
                  onClick={(e) => {
                    e.stopPropagation()
                    setFilesOpen((value) => !value)
                  }}
                >
                  <ChevronDown
                    size={12}
                    className={`topo-palette-chevron ${filesOpen ? 'is-open' : ''}`}
                  />
                </button>
              </div>
              {filesOpen && (
                <div data-palette-sub={item.key} className="topo-palette-sub">
                  {PALETTE_FILE_ITEMS.map((sub) => (
                    <div
                      key={sub.key}
                      data-palette-kind={sub.kind}
                      data-palette-preset={sub.preset}
                      data-palette-label={sub.label}
                      title={sub.label}
                      className={`topo-palette-item topo-palette-subitem ${toneOf(sub.kind)}`}
                      onMouseEnter={(e) => openTip(e.currentTarget, t(sub.label), t(sub.hint), sub.kind)}
                      onMouseLeave={closeSoon}
                      onPointerDown={closeNow}
                    >
                      <span className="topo-palette-icon">
                        {sub.kind === 'file' ? paletteFileIcon(sub.preset, 13) : <KindIcon kind={sub.kind} size={13} />}
                      </span>
                      <span className="topo-palette-label">{sub.label}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div
              key={item.key}
              data-palette-kind={item.kind}
              data-palette-top={item.key}
              title={t(item.label)}
              className={`topo-palette-item ${toneOf(item.kind)}`}
              onMouseEnter={(e) => openTip(e.currentTarget, t(item.label), t(item.hint), item.kind)}
              onMouseLeave={closeSoon}
              onPointerDown={closeNow}
            >
              <span className="topo-palette-icon">
                <KindIcon kind={item.kind} size={15} />
              </span>
              <span className="topo-palette-label">{t(item.label)}</span>
            </div>
          ),
        )}
      </div>
      {tip &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-palette-tip=""
            className={`topo-palette-tip ${toneOf(tip.kind)}`}
            style={{ left: tip.left, top: tip.top }}
            role="tooltip"
          >
            <div className="topo-palette-tip-title">{tip.label}</div>
            <div className="topo-palette-tip-text">{tip.hint}</div>
          </div>,
          document.body,
        )}
    </>
  )
}

/** 从列表拖出来时跟着指针的那张卡（宽度/高度都跟着落地后的种类走：目录卡更宽、网页卡更高） */
export function CanvasPaletteGhost({
  paletteKind,
  palettePreset,
  paletteAt,
}: {
  paletteKind: NodeKind
  palettePreset?: PalettePreset | null
  paletteAt: { x: number; y: number }
}) {
  const size = ghostSizeOf(paletteKind)
  return (
    <div
      className={`topo-ghost fixed z-50 ${toneOf(paletteKind)}`}
      style={{ left: paletteAt.x - size.width / 2, top: paletteAt.y - size.height / 2, width: size.width, height: size.height }}
    >
      <span className={`topo-badge shrink-0 ${toneOf(paletteKind)}`}>{paletteItemLabel(paletteKind, palettePreset ?? undefined)}</span>
      <span className="text-ink-soft">{t('松手放下')}</span>
    </div>
  )
}

