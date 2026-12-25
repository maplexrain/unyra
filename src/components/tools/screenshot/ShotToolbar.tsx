/**
 * ShotToolbar.tsx — screenshot toolbar (presentational component).
 * Responsibilities: render the main toolbar (draw tool switch, undo, download, pin
 * sticker, cancel, confirm copy) and the property sub-toolbar (palette, line width). Pure
 * presentational: props per item + inline callbacks, holds no state.
 */
import type { CSSProperties } from 'react'
import {
  ArrowUpRight,
  Check,
  Circle,
  Download,
  Grid,
  Pin,
  Square,
  Type,
  Undo2,
  X,
} from 'lucide-react'
import { t } from '../../../i18n'
import type { ToolType } from './types'

const COLOR_PALETTE = [
  '#ef4444', // red
  '#f97316', // orange
  '#eab308', // yellow
  '#22c55e', // green
  '#3b82f6', // blue
  '#a855f7', // purple
  '#ffffff', // white
  '#000000', // black
]

const STROKE_WIDTHS = [2, 4, 6]

export interface ShotToolbarProps {
  style: CSSProperties
  tool: ToolType
  activeColor: string
  strokeWidth: number
  /** Current annotation object count (undo button disabled at 0) */
  objectsCount: number
  /** Whether to show the property sub-toolbar (a draw tool active or a selected object exists) */
  showSubToolbar: boolean
  onToolToggle: (tool: ToolType) => void
  onUndo: () => void
  onDownload: () => void
  onPin: () => void
  onCancel: () => void
  onConfirm: () => void
  onColorChange: (c: string) => void
  onStrokeWidthChange: (sw: number) => void
}

export default function ShotToolbar({
  style,
  tool,
  activeColor,
  strokeWidth,
  objectsCount,
  showSubToolbar,
  onToolToggle,
  onUndo,
  onDownload,
  onPin,
  onCancel,
  onConfirm,
  onColorChange,
  onStrokeWidthChange,
}: ShotToolbarProps) {
  return (
    <div
      style={style}
      className="screenshot-toolbar absolute z-30 flex flex-col gap-1.5"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Main toolbar */}
      <div className="flex items-center gap-1 rounded-xl border border-line-strong/80 bg-card/95 p-1 shadow-2xl backdrop-blur-md text-ink">
        {/* 1. Rect */}
        <button
          type="button"
          title={t('Frame (rectangle)')}
          onClick={() => onToolToggle(tool === 'rect' ? 'none' : 'rect')}
          className={`flex h-8 w-8 items-center justify-center rounded-lg transition ${
            tool === 'rect' ? 'bg-seal text-white' : 'hover:bg-line/60 text-ink-soft hover:text-ink'
          }`}
        >
          <Square size={15} />
        </button>

        {/* 2. Ellipse */}
        <button
          type="button"
          title={t('Ellipse')}
          onClick={() => onToolToggle(tool === 'circle' ? 'none' : 'circle')}
          className={`flex h-8 w-8 items-center justify-center rounded-lg transition ${
            tool === 'circle' ? 'bg-seal text-white' : 'hover:bg-line/60 text-ink-soft hover:text-ink'
          }`}
        >
          <Circle size={15} />
        </button>

        {/* 3. Arrow (with trailing note text box) */}
        <button
          type="button"
          title={t('Arrow (with label)')}
          onClick={() => onToolToggle(tool === 'arrow' ? 'none' : 'arrow')}
          className={`flex h-8 w-8 items-center justify-center rounded-lg transition ${
            tool === 'arrow' ? 'bg-seal text-white' : 'hover:bg-line/60 text-ink-soft hover:text-ink'
          }`}
        >
          <ArrowUpRight size={17} />
        </button>

        {/* 4. Mosaic */}
        <button
          type="button"
          title={t('Mosaic')}
          onClick={() => onToolToggle(tool === 'mosaic' ? 'none' : 'mosaic')}
          className={`flex h-8 w-8 items-center justify-center rounded-lg transition ${
            tool === 'mosaic' ? 'bg-seal text-white' : 'hover:bg-line/60 text-ink-soft hover:text-ink'
          }`}
        >
          <Grid size={15} />
        </button>

        {/* 5. Text */}
        <button
          type="button"
          title={t('Text annotation')}
          onClick={() => onToolToggle(tool === 'text' ? 'none' : 'text')}
          className={`flex h-8 w-8 items-center justify-center rounded-lg transition ${
            tool === 'text' ? 'bg-seal text-white' : 'hover:bg-line/60 text-ink-soft hover:text-ink'
          }`}
        >
          <Type size={16} />
        </button>

        {/* Undo */}
        <button
          type="button"
          title={t('Undo (Ctrl+Z)')}
          disabled={objectsCount === 0}
          onClick={() => onUndo()}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-soft hover:bg-line/60 hover:text-ink disabled:opacity-30 disabled:pointer-events-none"
        >
          <Undo2 size={15} />
        </button>

        <div className="mx-0.5 h-4 w-px bg-line/60" />

        {/* 6. Download */}
        <button
          type="button"
          title={t('Download / save')}
          onClick={() => onDownload()}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-soft hover:bg-line/60 hover:text-ink"
        >
          <Download size={15} />
        </button>

        {/* 7. Pin / stick-on sticker */}
        <button
          type="button"
          title={t('Select / pin image')}
          onClick={() => onPin()}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-soft hover:bg-line/60 hover:text-ink"
        >
          <Pin size={15} />
        </button>

        {/* Cancel / close */}
        <button
          type="button"
          title={t('Cancel (Esc)')}
          onClick={() => onCancel()}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-soft hover:bg-red-500/20 hover:text-red-500"
        >
          <X size={16} />
        </button>

        {/* 8. Confirm (copy to clipboard) */}
        <button
          type="button"
          title={t('Confirm (copy to clipboard and exit)')}
          onClick={() => onConfirm()}
          className="flex h-8 items-center gap-1 rounded-lg bg-seal px-2.5 text-[12px] font-semibold text-white shadow-sm transition hover:bg-seal/90"
        >
          <Check size={14} />
          <span>{t('OK')}</span>
        </button>
      </div>

      {/* Property sub-toolbar (jointly edits the current selected object or new object properties) */}
      {showSubToolbar && (
        <div className="flex items-center justify-between rounded-xl border border-line-strong/80 bg-card/95 px-2.5 py-1.5 shadow-xl backdrop-blur-md">
          <div className="flex items-center gap-1.5">
            {COLOR_PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => onColorChange(c)}
                style={{ backgroundColor: c }}
                className={`h-4 w-4 rounded-full border ${
                  activeColor === c ? 'ring-2 ring-seal ring-offset-1 border-white shadow-md' : 'border-black/20 hover:border-black/50'
                }`}
              />
            ))}
          </div>

          {tool !== 'text' && (
            <div className="flex items-center gap-1 pl-2 border-l border-line/60">
              {STROKE_WIDTHS.map((sw) => (
                <button
                  key={sw}
                  type="button"
                  onClick={() => onStrokeWidthChange(sw)}
                  className={`flex h-5 w-5 items-center justify-center rounded ${
                    strokeWidth === sw ? 'bg-line text-seal font-bold' : 'text-ink-soft hover:bg-line/50'
                  }`}
                >
                  <div
                    style={{ height: `${sw}px`, width: '12px', backgroundColor: activeColor }}
                    className="rounded-full"
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
