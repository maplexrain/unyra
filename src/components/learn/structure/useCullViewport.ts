/**
 * 裁剪视口：相机平移时只按 192px 的屏幕网格更新。
 *
 * 卡片与连线都按这个盒子决定「要不要渲染完整 DOM」。如果盒子跟着每一像素平移变，
 * 每帧都会让成千上万个卡片重新比对；按网格吸附后，只有跨过一小段距离才换一批。
 * 500px 世界缓冲垫远大于吸附步长，所以边缘不会闪。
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
