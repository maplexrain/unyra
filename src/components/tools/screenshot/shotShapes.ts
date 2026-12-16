/**
 * shotShapes.ts — canvas rendering of screenshot annotation objects.
 * Owns: drawing annotation objects (rectangle / circle / mosaic / arrow / text) onto a given
 * 2D context, and providing object/selection scaling handles, rounded-rectangle and other
 * drawing helpers.
 * (Moved over unchanged from ScreenshotEditor.tsx; the offscreen canvas for mosaic sampling
 * changed from closure read to an explicit offCanvas parameter.)
 */
import type { AnnotationObject, Rect } from './types'

// Draw the 8 border scaling handles for a selected geometric object (signaling the user it can be resized)
const drawObjectResizeHandles = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => {
  const normX = Math.min(x, x + w)
  const normY = Math.min(y, y + h)
  const normW = Math.abs(w)
  const normH = Math.abs(h)
  const sz = 6
  const half = sz / 2
  const pts = [
    [normX, normY], [normX + normW / 2, normY], [normX + normW, normY],
    [normX + normW, normY + normH / 2], [normX + normW, normY + normH],
    [normX + normW / 2, normY + normH], [normX, normY + normH], [normX, normY + normH / 2],
  ]
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = '#0284c7'
  ctx.lineWidth = 1.2
  for (const [px, py] of pts) {
    ctx.fillRect(px - half, py - half, sz, sz)
    ctx.strokeRect(px - half, py - half, sz, sz)
  }
}

// Draw the 8 handles
export const drawSelectionHandles = (ctx: CanvasRenderingContext2D, sel: Rect) => {
  const { x, y, width: w, height: h } = sel
  const sz = 7
  const half = sz / 2
  const pts = [
    [x, y], [x + w / 2, y], [x + w, y],
    [x + w, y + h / 2], [x + w, y + h],
    [x + w / 2, y + h], [x, y + h], [x, y + h / 2],
  ]
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = '#0284c7'
  ctx.lineWidth = 1.5
  for (const [px, py] of pts) {
    ctx.fillRect(px - half, py - half, sz, sz)
    ctx.strokeRect(px - half, py - half, sz, sz)
  }
}

// Rounded-rectangle drawing helper
function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  fill: boolean,
  stroke: boolean,
) {
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + width - radius, y)
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius)
  ctx.lineTo(x + width, y + height - radius)
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height)
  ctx.lineTo(x + radius, y + height)
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius)
  ctx.lineTo(x, y + radius)
  ctx.quadraticCurveTo(x, y, x + radius, y)
  ctx.closePath()
  if (fill) ctx.fill()
  if (stroke) ctx.stroke()
}

// Single-object renderer (includes arrows connected to bordered text boxes)
export const renderAnnotationObject = (
  ctx: CanvasRenderingContext2D,
  obj: AnnotationObject,
  isSelected: boolean,
  // Offscreen original canvas: pixel source for mosaic sampling (offscreenCanvasRef.current in the original component closure)
  offCanvas: HTMLCanvasElement | null,
) => {
  ctx.save()

  if (obj.type === 'rect') {
    ctx.strokeStyle = obj.color
    ctx.lineWidth = obj.strokeWidth
    ctx.strokeRect(obj.x, obj.y, obj.width, obj.height)
    if (isSelected) {
      ctx.strokeStyle = '#38bdf8'
      ctx.lineWidth = 1
      ctx.setLineDash([3, 3])
      ctx.strokeRect(obj.x - 3, obj.y - 3, obj.width + 6, obj.height + 6)
      ctx.setLineDash([])
      drawObjectResizeHandles(ctx, obj.x, obj.y, obj.width, obj.height)
    }
  } else if (obj.type === 'circle') {
    ctx.strokeStyle = obj.color
    ctx.lineWidth = obj.strokeWidth
    const cx = obj.x + obj.width / 2
    const cy = obj.y + obj.height / 2
    const rx = Math.abs(obj.width) / 2
    const ry = Math.abs(obj.height) / 2
    ctx.beginPath()
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
    ctx.stroke()
    if (isSelected) {
      ctx.strokeStyle = '#38bdf8'
      ctx.lineWidth = 1
      ctx.setLineDash([3, 3])
      ctx.strokeRect(obj.x - 3, obj.y - 3, obj.width + 6, obj.height + 6)
      ctx.setLineDash([])
      drawObjectResizeHandles(ctx, obj.x, obj.y, obj.width, obj.height)
    }
  } else if (obj.type === 'mosaic') {
    // Mosaic object handling
    const off = offCanvas
    if (off) {
      const offCtx = off.getContext('2d')
      if (offCtx) {
        const scaleX = off.width / window.innerWidth
        const scaleY = off.height / window.innerHeight
        const bs = obj.blockSize || 10
        for (let bx = obj.x; bx < obj.x + obj.width; bx += bs) {
          for (let by = obj.y; by < obj.y + obj.height; by += bs) {
            const sx = Math.floor((bx + bs / 2) * scaleX)
            const sy = Math.floor((by + bs / 2) * scaleY)
            const p = offCtx.getImageData(sx, sy, 1, 1).data
            ctx.fillStyle = `rgb(${p[0]}, ${p[1]}, ${p[2]})`
            ctx.fillRect(bx, by, bs, bs)
          }
        }
      }
    }
    if (isSelected) {
      ctx.strokeStyle = '#38bdf8'
      ctx.lineWidth = 1.5
      ctx.strokeRect(obj.x, obj.y, obj.width, obj.height)
      drawObjectResizeHandles(ctx, obj.x, obj.y, obj.width, obj.height)
    }
  } else if (obj.type === 'arrow') {
    ctx.strokeStyle = obj.color
    ctx.fillStyle = obj.color
    ctx.lineWidth = obj.strokeWidth

    const dx = obj.x2 - obj.x1
    const dy = obj.y2 - obj.y1
    const angle = Math.atan2(dy, dx)
    const headlen = Math.max(12, obj.strokeWidth * 3.5)

    // Arrow shaft
    ctx.beginPath()
    ctx.moveTo(obj.x1, obj.y1)
    ctx.lineTo(obj.x2, obj.y2)
    ctx.stroke()

    // Arrow head (at (x2, y2))
    ctx.beginPath()
    ctx.moveTo(obj.x2, obj.y2)
    ctx.lineTo(
      obj.x2 - headlen * Math.cos(angle - Math.PI / 6),
      obj.y2 - headlen * Math.sin(angle - Math.PI / 6),
    )
    ctx.lineTo(
      obj.x2 - headlen * Math.cos(angle + Math.PI / 6),
      obj.y2 - headlen * Math.sin(angle + Math.PI / 6),
    )
    ctx.closePath()
    ctx.fill()

    // Non-arrow end (start x1, y1) dot connector indicator
    ctx.beginPath()
    ctx.arc(obj.x1, obj.y1, Math.max(3, obj.strokeWidth), 0, Math.PI * 2)
    ctx.fill()

    // Connected bordered text box display (non-arrow end)
    if (obj.text) {
      ctx.font = 'bold 13px system-ui, sans-serif'
      ctx.textBaseline = 'middle'
      const metrics = ctx.measureText(obj.text)
      const textW = Math.max(50, metrics.width + 16)
      const textH = 24
      const tx = obj.x1 - textW / 2
      const ty = obj.y1 - textH - 8

      // Line to the text box bottom edge
      ctx.beginPath()
      ctx.moveTo(obj.x1, obj.y1)
      ctx.lineTo(obj.x1, ty + textH)
      ctx.strokeStyle = obj.color
      ctx.lineWidth = 1.5
      ctx.stroke()

      // Text box background and border
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)'
      ctx.strokeStyle = obj.color
      ctx.lineWidth = 1.8
      roundRect(ctx, tx, ty, textW, textH, 6, true, true)

      // Text content
      ctx.fillStyle = '#ffffff'
      ctx.fillText(obj.text, tx + 8, ty + textH / 2)
    }

    if (isSelected) {
      // Show both-end handles when selected
      ctx.fillStyle = '#ffffff'
      ctx.strokeStyle = '#38bdf8'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(obj.x1, obj.y1, 5, 0, Math.PI * 2)
      ctx.fill(); ctx.stroke()
      ctx.beginPath()
      ctx.arc(obj.x2, obj.y2, 5, 0, Math.PI * 2)
      ctx.fill(); ctx.stroke()
    }
  } else if (obj.type === 'text') {
    ctx.font = `bold ${obj.fontSize}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`
    ctx.textBaseline = 'top'
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)'
    ctx.lineWidth = 3
    ctx.strokeText(obj.text, obj.x, obj.y)
    ctx.fillStyle = obj.color
    ctx.fillText(obj.text, obj.x, obj.y)

    if (isSelected) {
      const metrics = ctx.measureText(obj.text)
      const textW = Math.max(30, metrics.width)
      const textH = Math.max(16, obj.fontSize * 1.2)
      ctx.strokeStyle = '#38bdf8'
      ctx.lineWidth = 1.2
      ctx.setLineDash([3, 3])
      ctx.strokeRect(obj.x - 4, obj.y - 4, textW + 8, textH + 8)
      ctx.setLineDash([])

      // Bottom-right scaling handle (resize)
      const sz = 6
      const half = sz / 2
      const hx = obj.x + textW + 4
      const hy = obj.y + textH + 4
      ctx.fillStyle = '#ffffff'
      ctx.strokeStyle = '#0284c7'
      ctx.lineWidth = 1.2
      ctx.fillRect(hx - half, hy - half, sz, sz)
      ctx.strokeRect(hx - half, hy - half, sz, sz)
    }
  }

  ctx.restore()
}
