/**
 * ScreenshotEditor.tsx — screenshot editor facade component.
 * Owns: assembling the editor's split modules (external exports unchanged: ScreenshotEditorProps
 * + default):
 * - useShotAssets   original-image preload and offscreen canvas resources
 * - useShotHistory  annotation objects and undo
 * - useShotSelection  selection rect and window auto-snap state
 * - useShotLoupe    color-picking loupe
 * - useShotExport   final cropped canvas and download / pin / copy actions
 * - useShotCanvas   canvas interaction mechanism (mouse / keyboard / cursor / text editing)
 * - useShotRender   main canvas rendering
 * - ShotToolbar    toolbar presentational component
 */
import { useRef } from 'react'
import { t } from '../../../i18n'
import type { PinnedItemData } from './types'
import { getLoupeStyle, getToolbarStyle } from './shotGeometry'
import { useShotHistory } from './useShotHistory'
import { useShotAssets } from './useShotAssets'
import { useShotSelection } from './useShotSelection'
import { useShotLoupe } from './useShotLoupe'
import { useShotExport } from './useShotExport'
import { useShotCanvas } from './useShotCanvas'
import { useShotRender } from './useShotRender'
import ShotToolbar from './ShotToolbar'

export interface ScreenshotEditorProps {
  imageSrc: string
  onClose: () => void
  onPin: (pinned: PinnedItemData) => void
  onToast: (msg: string) => void
  onReady?: () => void
}

export default function ScreenshotEditor({
  imageSrc,
  onClose,
  onPin,
  onToast,
  onReady,
}: ScreenshotEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null)

  // Edit history (annotation objects and undo)
  const history = useShotHistory()
  // Canvas and offscreen resources (original-image preload / first-frame ready / late-bound render mount point)
  const assets = useShotAssets({ imageSrc, onReady })
  // Selection rect and window auto-snap
  const sel = useShotSelection()
  // Loupe and color picking
  const loupe = useShotLoupe({ offscreenCanvasRef: assets.offscreenCanvasRef, onToast })
  // Result output (download save / pin sticky image / copy to clipboard)
  const exporter = useShotExport({
    selection: sel.selection,
    objects: history.objects,
    imageElementRef: assets.imageElementRef,
    offscreenCanvasRef: assets.offscreenCanvasRef,
    onClose,
    onPin,
    onToast,
  })
  // Canvas interaction mechanism (selection / annotation objects / text editing / shortcuts / cursor)
  const canvas = useShotCanvas({
    sel,
    history,
    loupe,
    offscreenCanvasRef: assets.offscreenCanvasRef,
    onClose,
    onConfirm: exporter.handleConfirm,
  })
  // Main canvas rendering (selection mask / candidate-window highlight / annotation objects)
  const render = useShotRender({
    selection: sel.selection,
    hoveredWindowRect: sel.hoveredWindowRect,
    isSelecting: sel.isSelecting,
    objects: history.objects,
    draftObject: canvas.draftObject,
    selectedObjectId: history.selectedObjectId,
    tool: canvas.tool,
    isLoaded: assets.isLoaded,
    offscreenCanvasRef: assets.offscreenCanvasRef,
    drawMainRef: assets.drawMainRef,
  })

  const {
    selection,
    hoveredWindowRect,
    isSelecting,
    selectionResizeHandle,
  } = sel
  const {
    tool,
    activeColor,
    strokeWidth,
    editingTarget,
    setEditingTarget,
    handleCommitEditing,
    textInputRef,
    currentCursor,
    handleColorChange,
    handleStrokeWidthChange,
    setTool,
    handleMouseMove,
    handleMouseDown,
    handleMouseUp,
    handleDoubleClick,
    handleContextMenu,
  } = canvas
  const { mousePos, colorMode, currentColor, copiedNotice, loupeCanvasRef } = loupe
  const { canvasRef } = render

  // Attribute sub-toolbar visibility (original condition: a draw tool is active or a selected object exists)
  const showSubToolbar = tool === 'rect' || tool === 'circle' || tool === 'arrow' || tool === 'text' || history.selectedObjectId !== null

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
      style={{ cursor: currentCursor }}
      className="fixed inset-0 z-[9999] select-none overflow-hidden"
    >
      {/* Underlying hardware-accelerated original image: 100% ensures no black screen under any circumstances */}
      <img
        src={imageSrc}
        alt="captured desktop"
        className="absolute inset-0 w-full h-full object-fill pointer-events-none select-none -z-10"
        draggable={false}
      />
      <canvas ref={canvasRef} className="block w-full h-full" />

      {/* Operation guidance before anything is selected */}
      {!selection && assets.isLoaded && (
        <div className="pointer-events-none absolute top-6 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 rounded-full border border-white/20 bg-black/85 px-4 py-1.5 text-xs text-white/95 shadow-2xl backdrop-blur-md">
          <span>{t('Click a window · drag to select · double-click to copy · right-click to exit')}</span>
          <span className="text-white/40">|</span>
          <span className="text-white/60">{t('Shift to switch color · press the shortcut to open')}</span>
        </div>
      )}

      {/* Live size of the auto-captured candidate window shown top-left */}
      {!selection && hoveredWindowRect && (
        <div
          style={{
            left: `${Math.max(10, Math.min(window.innerWidth - 110, hoveredWindowRect.x))}px`,
            top: `${hoveredWindowRect.y >= 32 ? hoveredWindowRect.y - 28 : hoveredWindowRect.y + 8}px`,
          }}
          className="pointer-events-none absolute z-30 flex items-center justify-center rounded-md bg-black/85 px-2 py-0.8 font-mono text-[11px] font-bold text-sky-400 shadow-lg backdrop-blur-sm border border-sky-400/30"
        >
          {Math.round(hoveredWindowRect.width)} × {Math.round(hoveredWindowRect.height)}
        </div>
      )}

      {/* Live selection-box size shown top-left */}
      {selection && (selection.width > 2 || selection.height > 2) && (
        <div
          style={{
            left: `${Math.max(10, Math.min(window.innerWidth - 110, selection.x))}px`,
            top: `${selection.y >= 32 ? selection.y - 28 : selection.y + 8}px`,
          }}
          className="pointer-events-none absolute z-30 flex items-center justify-center rounded-md bg-black/85 px-2 py-0.8 font-mono text-[11px] font-bold text-sky-400 shadow-lg backdrop-blur-sm border border-sky-400/30"
        >
          {Math.round(selection.width)} × {Math.round(selection.height)}
        </div>
      )}

      {/* Arrow connecting a text box or standalone text-edit popover */}
      {editingTarget && (
        <div
          style={{
            left: `${editingTarget.x - (editingTarget.type === 'arrowTail' ? 70 : 0)}px`,
            top: `${editingTarget.y - (editingTarget.type === 'arrowTail' ? 36 : 0)}px`,
          }}
          className="text-editor-box absolute z-40"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <input
            ref={textInputRef}
            value={editingTarget.text}
            onChange={(e) => setEditingTarget({ ...editingTarget, text: e.target.value })}
            onKeyDown={(e) => {
              // Let an IME composition commit its candidate with Enter through
              if (e.nativeEvent.isComposing || e.key === 'Process') return
              if (e.key === 'Enter') {
                e.preventDefault()
                handleCommitEditing()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                setEditingTarget(null)
              }
            }}
            onBlur={handleCommitEditing}
            placeholder={editingTarget.type === 'arrowTail' ? t('Enter arrow label...') : t('Enter text...')}
            style={{
              borderColor: activeColor,
              color: editingTarget.type === 'arrowTail' ? '#ffffff' : activeColor,
            }}
            className="rounded-lg border-2 bg-slate-950/95 px-2.5 py-1 text-[14px] font-semibold shadow-2xl outline-none min-w-[140px]"
          />
        </div>
      )}

      {/* Pixel-level color-picker magnifier (comfortable scale, fine-tune friendly, follows cursor while selecting) */}
      {mousePos.x > 0 && (!selection || isSelecting) && !editingTarget && !selectionResizeHandle && (
        <div
          style={getLoupeStyle(mousePos)}
          className="pointer-events-none absolute z-20 flex flex-col items-center rounded-xl border border-white/20 bg-slate-950/95 p-1.5 shadow-2xl backdrop-blur-md text-white w-[115px]"
        >
          <div className="relative overflow-hidden rounded-md border border-white/10 shadow-inner">
            <canvas ref={loupeCanvasRef} className="block" />
          </div>

          <div className="mt-1.5 flex w-full items-center justify-between gap-1 px-0.5">
            <span
              style={{ backgroundColor: currentColor }}
              className="h-3 w-3 shrink-0 rounded-full border border-white/40 shadow-sm"
            />
            <span className="font-mono text-[10.5px] font-semibold tracking-tight text-white/95 truncate">
              {currentColor}
            </span>
            <span className="shrink-0 rounded bg-white/10 px-1 py-0.2 text-[8.5px] font-medium text-white/70">
              {colorMode}
            </span>
          </div>

          <div className="mt-0.5 flex w-full justify-between text-[9px] text-zinc-400 px-0.5 font-mono">
            <span>{`X:${Math.round(mousePos.x)} Y:${Math.round(mousePos.y)}`}</span>
          </div>

          <div className="mt-1 border-t border-white/10 pt-0.5 flex w-full justify-between text-[8px] text-zinc-400">
            <span>{t('Shift to switch mode')}</span>
            <span className={copiedNotice ? 'text-green-400 font-bold' : ''}>
              {copiedNotice ? t('Copied!') : t('Ctrl+C to copy')}
            </span>
          </div>
        </div>
      )}

      {/* Screenshot toolbar */}
      {selection && selection.width > 15 && selection.height > 15 && (
        <ShotToolbar
          style={getToolbarStyle(selection)}
          tool={tool}
          activeColor={activeColor}
          strokeWidth={strokeWidth}
          objectsCount={history.objects.length}
          showSubToolbar={showSubToolbar}
          onToolToggle={setTool}
          onUndo={history.undo}
          onDownload={exporter.handleDownload}
          onPin={exporter.handlePin}
          onCancel={onClose}
          onConfirm={exporter.handleConfirm}
          onColorChange={handleColorChange}
          onStrokeWidthChange={handleStrokeWidthChange}
        />
      )}
    </div>
  )
}
