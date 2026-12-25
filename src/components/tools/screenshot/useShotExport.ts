/**
 * useShotExport.ts — screenshot result output actions.
 * Owns: compositing the current selection and annotation objects into the final high-res
 * cropped canvas (renderFinalCroppedCanvas), and the three exit actions: download / save,
 * pin-as-sticky-image, copy to clipboard and exit.
 */
import type { MouseEvent as ReactMouseEvent } from 'react'
import { native } from '../../../lib/native'
import { t } from '../../../i18n'
import type { AnnotationObject, PinnedItemData, Rect } from './types'
import { renderAnnotationObject } from './shotShapes'

export interface ShotExportDeps {
  selection: Rect | null
  objects: AnnotationObject[]
  /** Source image element / offscreen canvas: pixel source for the final export (from useShotAssets) */
  imageElementRef: React.RefObject<HTMLImageElement | null>
  offscreenCanvasRef: React.RefObject<HTMLCanvasElement | null>
  onClose: () => void
  onPin: (pinned: PinnedItemData) => void
  onToast: (msg: string) => void
}

export function useShotExport(deps: ShotExportDeps) {
  const { selection, objects, imageElementRef, offscreenCanvasRef, onClose, onPin, onToast } = deps

  // Generate the final high-res merged cropped canvas (a target rect can be specified; defaults to the current selection when omitted)
  const renderFinalCroppedCanvas = (targetRect?: Rect | null): HTMLCanvasElement | null => {
    const target = targetRect || selection
    if (!target) return null
    const { x, y, width, height } = target
    const rw = Math.round(width)
    const rh = Math.round(height)
    if (rw <= 0 || rh <= 0) return null

    const canvas = document.createElement('canvas')
    canvas.width = rw
    canvas.height = rh
    const ctx = canvas.getContext('2d')
    if (!ctx) return null

    const img = imageElementRef.current
    const off = offscreenCanvasRef.current
    const source: CanvasImageSource | null = img && img.naturalWidth > 0 ? img : off
    if (!source) return null

    const naturalW = img?.naturalWidth || off?.width || window.innerWidth
    const naturalH = img?.naturalHeight || off?.height || window.innerHeight

    const scaleX = naturalW / window.innerWidth
    const scaleY = naturalH / window.innerHeight

    ctx.drawImage(
      source,
      x * scaleX,
      y * scaleY,
      width * scaleX,
      height * scaleY,
      0,
      0,
      rw,
      rh,
    )

    if (objects.length > 0) {
      ctx.save()
      ctx.translate(-x, -y)
      for (const obj of objects) {
        renderAnnotationObject(ctx, obj, false, offscreenCanvasRef.current)
      }
      ctx.restore()
    }

    return canvas
  }

  // Download and save
  const handleDownload = async () => {
    const finalCanvas = renderFinalCroppedCanvas()
    if (!finalCanvas) return
    const dataUrl = finalCanvas.toDataURL('image/png')
    const suggestedName = `Screenshot_${Date.now()}.png`

    try {
      const bridge = native()
      if (bridge.tools?.saveImage) {
        const res = await bridge.tools.saveImage({ suggestedName, dataUrl })
        if (res.ok && !res.canceled) {
          onToast(t('Screenshot saved'))
          onClose()
          return
        }
      }
      const a = document.createElement('a')
      a.href = dataUrl
      a.download = suggestedName
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      onToast(t('Screenshot saved'))
      onClose()
    } catch {
      onToast(t('Save failed'))
    }
  }

  // Pin / sticky image
  const handlePin = () => {
    if (!selection) return
    const finalCanvas = renderFinalCroppedCanvas()
    if (!finalCanvas) return
    const dataUrl = finalCanvas.toDataURL('image/png')
    onPin({
      id: `pin_${Date.now()}`,
      dataUrl,
      width: selection.width,
      height: selection.height,
      x: selection.x,
      y: selection.y,
    })
    onToast(t('Pinned screenshot created'))
    onClose()
  }

  // Confirm: copy to clipboard and exit (a target rect can be specified; double-click with no selection quickly copies the full screen or candidate window)
  const handleConfirm = async (targetRect?: Rect | null | ReactMouseEvent) => {
    const isRect = (r: unknown): r is Rect =>
      typeof r === 'object' && r !== null && 'x' in r && 'y' in r && 'width' in r && 'height' in r
    const rect = isRect(targetRect) ? targetRect : selection
    const finalCanvas = renderFinalCroppedCanvas(rect)
    if (!finalCanvas) return
    const dataUrl = finalCanvas.toDataURL('image/png')

    try {
      const bridge = native()
      // 1. Electron standalone screenshot-window environment: the main process writes the full system clipboard format directly and closes the screenshot window safely
      if (bridge.tools?.confirmScreenshot) {
        const res = await bridge.tools.confirmScreenshot(dataUrl)
        if (res && !res.ok) {
          onToast(res.error || t('Failed to write clipboard'))
        }
        return
      }

      // 2. WebUI / standalone workspace environment: written via bridge.tools.copyImage
      if (bridge.tools?.copyImage) {
        await bridge.tools.copyImage(dataUrl)
      } else if (navigator.clipboard && window.ClipboardItem) {
        const blob = await new Promise<Blob | null>((resolve) => finalCanvas.toBlob(resolve, 'image/png'))
        if (blob) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        }
      }
      onToast(t('Screenshot copied to clipboard'))
      onClose()
    } catch {
      onToast(t('Copy failed'))
    }
  }

  return { handleDownload, handlePin, handleConfirm }
}
