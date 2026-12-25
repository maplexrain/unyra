/**
 * "Canvas frame" renderers for the structure canvas: KindIcon (hand-drawn kind icons for the
 * palette row), ControlButton (icon button in the bottom-right tool group), plus the tool group /
 * node list / trash / drag ghost — these four floating UIs. All presentational: props one by one
 * + inline callbacks, no state of their own.
 */

import { memo, useEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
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
 * Icons for the palette row: all 24×24, stroke 2, rounded caps — the same stroke language as
 * lucide (hand-drawn icon discipline: align proportions to a mature icon language first, do not
 * invent exotic glyphs). Shape scheme:
 * doc = paper with a folded corner and line rules, outline = dot list, note = folded sticky,
 * exam = clipboard with a check, superdoc = sparkle.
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
    // Same stroke as monitor-play: screen + centered play triangle + base (proportions aligned to lucide, no exotic glyph)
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
    // Folder + two indented entries inside: reads as "one directory" at a glance (proportions aligned to lucide, no exotic glyph)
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
    // Globe (same stroke as lucide globe): one equator + one meridian, reads as "a page / a site"
    // at a glance. Unlike the file paper — a file is "one copy on this machine", a web page is
    // "one page on the web".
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
    // Two stacked layers + inner rules: a visual summary, not the outline list icon.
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
 * Icon button for the bottom-right tool group: the text label lives only in the hover tip, taking
 * no place otherwise. The tip pops out to the button's **left** — the tool group hugs the canvas
 * bottom-right, leaving no room on the right.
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
 * Bottom-right "layout mode" menu: the current mode is written on the button itself; it pops up
 * upward when opened. Picking any item re-lays-out the whole map in that mode and writes back the
 * coordinates and layoutMode.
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
    { mode: 'folded', label: t('Layered fold'), hint: t('Fold by depth and keep parent-child groups together') },
    { mode: 'dense', label: t('Dense pack'), hint: t('Fill the shortest column for a tighter graph') },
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
        aria-label={t('Arrangement: {0}', current.label)}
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
          <div className="px-2 pb-1 pt-1.5 text-[10px] text-ink-faint">{t('Arrangement')}</div>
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


/** Zoom readout: the percentage in the bottom-right canvas tool group */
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
        label={t('Zoom out')}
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
        label={t('Zoom in')}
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
        label={edgeStyle === 'straight' ? t('Switch to curves') : t('Switch to straight lines')}
        onClick={() => {
          const next = EDGE_STYLES[(EDGE_STYLES.indexOf(edgeStyle) + 1) % EDGE_STYLES.length]
          // Display-only scheme, not pushed onto the undo stack (Ctrl+Z must not pull the edge back to curved)
          onChange({ ...(saved ?? { version: 2, positions: {} }), edgeStyle: next })
        }}
      >
        <svg {...ICON_STROKE}>
          {edgeStyle === 'straight' ? <path d="M4 18C10 18 14 6 20 6" /> : <path d="M5 19 19 5" />}
        </svg>
      </ControlButton>
      <ControlButton label={t('Undo last step')} disabled={!canUndo} onClick={undo}>
        <svg {...ICON_STROKE}>
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11" />
        </svg>
      </ControlButton>
      <ControlButton label={t('Fit canvas')} onClick={fit}>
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
          <ControlButton label={t('Switch to outline tree view')} onClick={onToggleViewMode}>
            <FolderTree size={13} />
          </ControlButton>
        </>
      )}
      <span className="topo-sep" />
      <ControlButton label={t('Guided tour')} onClick={onOpenTour}>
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

/** Second-level file items pick their icon by "second suffix": .exam.xml / .lesson.xml / .superdoc.html each have a dedicated glyph */
const PALETTE_FILE_ICON: Record<PalettePreset, string> = {
  superdoc: 'a.superdoc.html',
  classroom: 'a.lesson.xml',
  exam: 'a.exam.xml',
  openbook: 'a.open.exam.xml',
  markdown: 'a.md',
  txt: 'a.txt',
  tex: 'a.tex',
  word: 'a.docx',
}

function paletteFileIcon(preset: PalettePreset | undefined, size: number) {
  return <FileTypeIcon name={preset ? PALETTE_FILE_ICON[preset] : 'a.file'} size={size} />
}

/** Hover tip: fixed width, hugging the **top** of the row (see .topo-palette-tip) */
const PALETTE_TIP_WIDTH = 248
const PALETTE_TIP_GAP = 10
/** Grace period between leaving one row and entering the next, so the tip does not flash twice */
const PALETTE_TIP_CLOSE_DELAY = 140

interface PaletteTipState {
  /** Tip's horizontal center aligns to the row's horizontal center; CSS translate -50% re-centers it horizontally */
  left: number
  /** Top edge of the row: the tip grows upward from it as the bottom edge; CSS translate -100% */
  top: number
  label: string
  hint: string
  kind: NodeKind
}

/**
 * Bottom floating node list: first-level items are the major entity classes; the file group is
 * **open by default**, and a row itself drags out a normal node, with arrows to open/close.
 * Only second-level items carry data-palette-kind + preset; while panning the whole list collapses
 * and slides back after release.
 *
 * Layout: hugging the canvas bottom-left, one horizontal row. On hovering an item, a tip pops
 * **above** explaining what this node is "for". The tip goes through a portal onto body: the list
 * scrolls horizontally itself and would clip absolutely positioned children.
 */
export function CanvasPalette({
  paletteRef,
  hidden = false,
  leading,
}: {
  paletteRef: RefObject<HTMLDivElement | null>
  hidden?: boolean
  /** The thing at the very front of the list (red-flag button): same row and baseline as the list */
  leading?: ReactNode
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
  /** Swap content immediately on row change; leave a small grace period on leave so it does not flash between adjacent rows */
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
    // Horizontally centered on the row, 8px inset on each side, not pushed out of the window
    const left = Math.max(
      PALETTE_TIP_WIDTH / 2 + 8,
      Math.min(rect.left + rect.width / 2, window.innerWidth - PALETTE_TIP_WIDTH / 2 - 8),
    )
    // Top edge minus a 10px gap; leave another 90px for the tip to grow upward (CSS translate -100%)
    const top = Math.max(rect.top - PALETTE_TIP_GAP, 90)
    setTip({ left, top, label, hint, kind })
  }

  // When the list collapses (camera drags) or unmounts, the tip must go with it; otherwise it stays on the canvas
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
        className={`topo-panel topo-palette absolute bottom-4 left-4 z-20 flex ${hidden ? 'is-hidden' : ''}`}
      >
        {leading}
        <div className="topo-palette-heading">{t('Nodes')}</div>
        {PALETTE_TOP.map((item) =>
          item.expandable ? (
            <div
              key={item.key}
              data-palette-kind={item.kind}
              data-palette-group-toggle={item.key}
              data-palette-top={item.key}
              data-open={filesOpen ? 'true' : 'false'}
              title={t(item.label)}
              className={`topo-palette-item topo-palette-parent ${toneOf(item.kind)}${filesOpen ? ' is-expanded' : ''}`}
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
                aria-label={t('File nodes: expand to choose')}
                title={filesOpen ? t('Collapse file nodes') : t('Expand file nodes')}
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
        {/*
         * Second level (file-bearing) takes the **row above** on its own: first-level items always
         * hug the bottom edge, the second level is laid out horizontally in that row, and when it
         * exceeds one line the extra line grows upward. Collapse is not conditional rendering — a
         * 0fr → 1fr grid row-height transition keeps open/close continuous.
         */}
        <div
          data-palette-subwrap="file"
          className={`topo-palette-subwrap${filesOpen ? ' is-open' : ''}`}
          aria-hidden={!filesOpen}
        >
          <div className="topo-palette-subinner">
            <div
              data-palette-sub={filesOpen ? 'file' : undefined}
              className="topo-palette-sub"
            >
              {PALETTE_FILE_ITEMS.map((sub) => (
                <div
                  key={sub.key}
                  data-palette-kind={sub.kind}
                  data-palette-preset={sub.preset}
                  data-palette-label={sub.label}
                  title={t(sub.label)}
                  tabIndex={filesOpen ? 0 : -1}
                  className={`topo-palette-item topo-palette-subitem ${toneOf(sub.kind)}`}
                  onMouseEnter={(e) => openTip(e.currentTarget, t(sub.label), t(sub.hint), sub.kind)}
                  onMouseLeave={closeSoon}
                  onPointerDown={closeNow}
                >
                  <span className="topo-palette-icon">
                    {sub.kind === 'file' ? paletteFileIcon(sub.preset, 13) : <KindIcon kind={sub.kind} size={13} />}
                  </span>
                  <span className="topo-palette-label">{t(sub.label)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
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

/** The card that follows the pointer when dragged out of the list (width/height both follow the landed kind: directory card wider, web card taller) */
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
      <span className="text-ink-soft">{t('Release to drop')}</span>
    </div>
  )
}

