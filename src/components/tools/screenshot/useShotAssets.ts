/**
 * useShotAssets.ts — offscreen screenshot canvas resources and original-image preload.
 * Preloads the original screenshot into an <img> and offscreen canvas (color picker loupe
 * / mosaic sampling / final export pixel source), maintains the isLoaded first-frame ready
 * flag and the drawMainRef late-binding hook (the main canvas renderer is backfilled by
 * useShotRender).
 */
import { useEffect, useRef, useState } from 'react'

export interface ShotAssetsDeps {
  imageSrc: string
  onReady?: () => void
}

export interface ShotAssetsState {
  // Canvas and offscreen resources
  /** Offscreen original-image canvas: pixel source for loupe sampling, mosaic sampling and final export */
  offscreenCanvasRef: React.RefObject<HTMLCanvasElement | null>
  imageElementRef: React.RefObject<HTMLImageElement | null>
  isLoaded: boolean
  /** Late-binding hook: the main canvas render function is backfilled by useShotRender and called here once the first frame is ready */
  drawMainRef: React.RefObject<() => void>
}

export function useShotAssets(deps: ShotAssetsDeps): ShotAssetsState {
  const { imageSrc, onReady } = deps
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const imageElementRef = useRef<HTMLImageElement | null>(null)
  const drawMainRef = useRef<() => void>(() => {})
  const [isLoaded, setIsLoaded] = useState(false)

  // Preload the original image so the frame appears instantly, never a black flash.
  useEffect(() => {
    let active = true
    const img = new Image()
    img.src = imageSrc
    img.onload = () => {
      if (!active) return
      imageElementRef.current = img
      const offscreen = document.createElement('canvas')
      offscreen.width = img.naturalWidth
      offscreen.height = img.naturalHeight
      const ctx = offscreen.getContext('2d', { willReadFrequently: true })
      if (ctx) ctx.drawImage(img, 0, 0)
      offscreenCanvasRef.current = offscreen
      setIsLoaded(true)
      // First-frame double-buffered drawing, so the window shows only once ready.
      requestAnimationFrame(() => {
        drawMainRef.current?.()
        onReady?.()
      })
    }
    return () => {
      active = false
    }
  }, [imageSrc, onReady])

  return {
    offscreenCanvasRef,
    imageElementRef,
    isLoaded,
    drawMainRef,
  }
}
