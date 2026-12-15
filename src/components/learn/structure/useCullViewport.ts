/**
 * Culling viewport: the camera pans only on a 192px screen grid.
 *
 * Both cards and edges use this box to decide whether to render the full DOM. If the box moved
 * with every pixel of pan, tens of thousands of cards would be re-checked each frame; snapping
 * to the grid means a new batch only swaps after crossing a small distance. The 500px world
 * buffer pad is far larger than the snap step, so edges do not flicker.
 */

import { useRef } from 'react'
import type { CanvasViewportBox } from './cardViewport'

const PAD = 500
const SNAP = 192

export function useCullViewport(
  camera: { x: number; y: number; zoom: number },
  view: { width: number; height: number },
): CanvasViewportBox | null {
  const cache = useRef<{ key: string; box: CanvasViewportBox | null } | null>(null)
  if (!view.width || !view.height) return null

  const z = Math.max(camera.zoom || 1, 0.05)
  const qx = Math.round(camera.x / SNAP) * SNAP
  const qy = Math.round(camera.y / SNAP) * SNAP
  const key = `${qx}|${qy}|${view.width}|${view.height}|${z}`

  if (cache.current?.key !== key) {
    cache.current = {
      key,
      box: {
        left: -qx / z - PAD,
        top: -qy / z - PAD,
        right: (-qx + view.width) / z + PAD,
        bottom: (-qy + view.height) / z + PAD,
      },
    }
  }
  return cache.current.box
}
