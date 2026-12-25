/**
 * useShotLoupe.ts — pixel color-picker loupe and color copy.
 * Responsibilities: loupe sampling render following the cursor (17×17 sampling grid),
 * current color / color format state, clipboard color copy, and Shift cycle format
 * switching.
 */
import { useCallback, useRef, useState } from 'react'
import { t } from '../../../i18n'
import type { ColorMode } from './types'
import { formatColor } from './shotGeometry'

export interface ShotLoupeDeps {
  /** Offscreen original-image canvas: pixel source for loupe sampling (from useShotAssets) */
  offscreenCanvasRef: React.RefObject<HTMLCanvasElement | null>
  onToast: (msg: string) => void
}

export interface ShotLoupeState {
  // Loupe and color picker
  mousePos: { x: number; y: number }
  setMousePos: React.Dispatch<React.SetStateAction<{ x: number; y: number }>>
  colorMode: ColorMode
  currentColor: string
  currentRgb: [number, number, number]
  copiedNotice: boolean
  loupeCanvasRef: React.RefObject<HTMLCanvasElement | null>
  updateLoupe: (clientX: number, clientY: number) => void
  copyCurrentColor: (overrideColor?: string) => void
  /** Shift cycles HEX → RGB → HSL and syncs the current color display */
  cycleColorMode: () => void
}

export function useShotLoupe(deps: ShotLoupeDeps): ShotLoupeState {
  const { offscreenCanvasRef, onToast } = deps
  // Loupe and color picker
  const [mousePos, setMousePos] = useState<{ x: number; y: number }>({ x: -1000, y: -1000 })
  const [colorMode, setColorMode] = useState<ColorMode>('HEX')
  const [currentColor, setCurrentColor] = useState<string>('#000000')
  const [currentRgb, setCurrentRgb] = useState<[number, number, number]>([0, 0, 0])
  const [copiedNotice, setCopiedNotice] = useState(false)
  const loupeCanvasRef = useRef<HTMLCanvasElement>(null)

  // Loupe sampling (smaller scale, 17×17 sample, 5px cell, wider and more comfortable view)
  const updateLoupe = useCallback((clientX: number, clientY: number) => {
    const loupeCanvas = loupeCanvasRef.current
    const offCanvas = offscreenCanvasRef.current
    if (!loupeCanvas || !offCanvas) return
    const offCtx = offCanvas.getContext('2d')
    if (!offCtx) return

    const scaleX = offCanvas.width / window.innerWidth
    const scaleY = offCanvas.height / window.innerHeight
    const imgX = Math.round(clientX * scaleX)
    const imgY = Math.round(clientY * scaleY)

    const clampedX = Math.max(0, Math.min(offCanvas.width - 1, imgX))
    const clampedY = Math.max(0, Math.min(offCanvas.height - 1, imgY))
    const p = offCtx.getImageData(clampedX, clampedY, 1, 1).data
    const r = p[0]
    const g = p[1]
    const b = p[2]
    setCurrentRgb([r, g, b])
    setCurrentColor(formatColor(r, g, b, colorMode))

    const gridSize = 17
    const cellSize = 5
    loupeCanvas.width = gridSize * cellSize
    loupeCanvas.height = gridSize * cellSize

    const lCtx = loupeCanvas.getContext('2d')
    if (!lCtx) return
    lCtx.imageSmoothingEnabled = false

    const half = Math.floor(gridSize / 2)
    const sx = Math.max(0, Math.min(offCanvas.width - gridSize, imgX - half))
    const sy = Math.max(0, Math.min(offCanvas.height - gridSize, imgY - half))

    lCtx.drawImage(offCanvas, sx, sy, gridSize, gridSize, 0, 0, gridSize * cellSize, gridSize * cellSize)

    // Fine grid lines
    lCtx.strokeStyle = 'rgba(255, 255, 255, 0.16)'
    lCtx.lineWidth = 0.5
    for (let i = 0; i <= gridSize; i++) {
      lCtx.beginPath()
      lCtx.moveTo(i * cellSize, 0)
      lCtx.lineTo(i * cellSize, gridSize * cellSize)
      lCtx.stroke()
      lCtx.beginPath()
      lCtx.moveTo(0, i * cellSize)
      lCtx.lineTo(gridSize * cellSize, i * cellSize)
      lCtx.stroke()
    }

    // Center pixel crosshair
    lCtx.strokeStyle = '#38bdf8'
    lCtx.lineWidth = 1.2
    lCtx.strokeRect(half * cellSize, half * cellSize, cellSize, cellSize)
    // deps: offscreenCanvasRef is a stable ref object; listed only to satisfy exhaustive-deps (behavior unchanged)
  }, [colorMode, offscreenCanvasRef])

  // Copy the current cursor color
  const copyCurrentColor = useCallback((overrideColor?: string) => {
    const val = overrideColor || currentColor
    void navigator.clipboard.writeText(val).then(() => {
      setCopiedNotice(true)
      setTimeout(() => setCopiedNotice(false), 1200)
      onToast(t('Copied color: {0}', val))
    }).catch(() => {
      onToast(t('Copy failed'))
    })
  }, [currentColor, onToast])

  // Shift switches format (the old keyboard Shift branch logic folded in as-is: cycles HEX → RGB → HSL)
  const cycleColorMode = useCallback(() => {
    setColorMode((prev) => {
      const next = prev === 'HEX' ? 'RGB' : prev === 'RGB' ? 'HSL' : 'HEX'
      setCurrentColor(formatColor(currentRgb[0], currentRgb[1], currentRgb[2], next))
      return next
    })
  }, [currentRgb])

  return {
    mousePos,
    setMousePos,
    colorMode,
    currentColor,
    currentRgb,
    copiedNotice,
    loupeCanvasRef,
    updateLoupe,
    copyCurrentColor,
    cycleColorMode,
  }
}
