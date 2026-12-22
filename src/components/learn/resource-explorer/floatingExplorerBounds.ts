/**
 * Viewport-fitting rules for the floating resource explorer.
 *
 * Stored dimensions are user preferences (300–400 × 420–1100), but the visible panel must also
 * fit the current window — otherwise shrinking the window or moving from a large monitor leaves
 * the bottom/right edge off-screen and unreachable.
 */
import { EXPLORER_HEIGHT_MAX, EXPLORER_WIDTH_MAX } from '../../../lib/appearance'

export interface ExplorerViewport {
  w: number
  h: number
}

export interface ExplorerRect {
  left: number
  top: number
  width: number
  height: number
}

export const EXPLORER_VIEWPORT_MARGIN = 8
/** Top bar is 40px tall; keep the floating panel's header below it plus an 8px breathing gap. */
export const EXPLORER_MIN_TOP = 48
/** Below the top bar - one margin; keeps the panel header and a usable body visible on 640px-tall windows. */
export const EXPLORER_TOP_RESERVE = 56

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(max, Math.max(min, value))
}

function finite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback
}

export function explorerViewportLimits(vp: ExplorerViewport): { maxWidth: number; maxHeight: number } {
  return {
    maxWidth: Math.max(160, Math.floor(finite(vp.w, 1280)) - EXPLORER_VIEWPORT_MARGIN * 2),
    maxHeight: Math.max(240, Math.floor(finite(vp.h, 800)) - EXPLORER_TOP_RESERVE),
  }
}

export function fitExplorerRect(rect: ExplorerRect, vp: ExplorerViewport): ExplorerRect {
  const safeW = Math.max(1, Math.floor(finite(vp.w, 1280)))
  const safeH = Math.max(1, Math.floor(finite(vp.h, 800)))
  const { maxWidth, maxHeight } = explorerViewportLimits({ w: safeW, h: safeH })
  const width = Math.min(Math.max(1, Math.round(finite(rect.width, 330))), maxWidth, EXPLORER_WIDTH_MAX)
  const height = Math.min(Math.max(1, Math.round(finite(rect.height, 750))), maxHeight, EXPLORER_HEIGHT_MAX)
  const maxLeft = Math.max(EXPLORER_VIEWPORT_MARGIN, safeW - width - EXPLORER_VIEWPORT_MARGIN)
  const maxTop = Math.max(EXPLORER_MIN_TOP, safeH - height - EXPLORER_VIEWPORT_MARGIN)
  return {
    width,
    height,
    left: Math.round(clamp(finite(rect.left, 24), EXPLORER_VIEWPORT_MARGIN, maxLeft)),
    top: Math.round(clamp(finite(rect.top, 72), EXPLORER_MIN_TOP, maxTop)),
  }
}