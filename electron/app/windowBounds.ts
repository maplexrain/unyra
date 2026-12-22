/**
 * Pure window-bounds repair helpers. Kept free of Electron imports so unit tests can drive
 * multi-monitor / resolution-change cases directly.
 */
export interface WorkArea {
  x: number
  y: number
  width: number
  height: number
}

export interface SavedWindowBounds {
  x?: number
  y?: number
  width: number
  height: number
}

export interface FittedWindowBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface FitWindowOptions {
  minWidth: number
  minHeight: number
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(max, Math.max(min, value))
}

function intersectionArea(a: WorkArea, b: WorkArea): number {
  const left = Math.max(a.x, b.x)
  const top = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  if (right <= left || bottom <= top) return 0
  return (right - left) * (bottom - top)
}

/**
 * Keep a restored window fully inside a display work area.
 *
 * - Picks the display the saved rectangle overlaps most; if it overlaps none (monitor removed,
 *   resolution changed, coordinates off-screen), falls back to the primary display and centers it.
 * - Shrinks oversized restored bounds to the chosen display (critical when moving from a 2K/4K
 *   monitor to a 1366×768 one).
 * - Clamps x/y so the title bar and window edges always stay reachable.
 *
 * `workAreas[0]` must be the primary display.
 */
export function fitWindowBoundsToWorkAreas(
  saved: SavedWindowBounds,
  workAreas: readonly WorkArea[],
  options: FitWindowOptions,
): FittedWindowBounds {
  const minWidth = Math.max(1, Math.floor(options.minWidth))
  const minHeight = Math.max(1, Math.floor(options.minHeight))
  const areas = workAreas.filter(
    (area) =>
      area &&
      isFiniteNumber(area.x) &&
      isFiniteNumber(area.y) &&
      isFiniteNumber(area.width) &&
      isFiniteNumber(area.height) &&
      area.width > 0 &&
      area.height > 0,
  )
  const widthSeed = isFiniteNumber(saved.width) ? Math.round(saved.width) : minWidth
  const heightSeed = isFiniteNumber(saved.height) ? Math.round(saved.height) : minHeight

  if (areas.length === 0) {
    return {
      x: Math.round(isFiniteNumber(saved.x) ? saved.x : 0),
      y: Math.round(isFiniteNumber(saved.y) ? saved.y : 0),
      width: Math.max(minWidth, widthSeed),
      height: Math.max(minHeight, heightSeed),
    }
  }

  const primary = areas[0]
  const hasPosition = isFiniteNumber(saved.x) && isFiniteNumber(saved.y)
  let target = primary
  let center = !hasPosition

  if (hasPosition) {
    const savedRect: WorkArea = {
      x: Math.round(saved.x as number),
      y: Math.round(saved.y as number),
      width: Math.max(1, widthSeed),
      height: Math.max(1, heightSeed),
    }
    let bestOverlap = 0
    for (const area of areas) {
      const overlap = intersectionArea(savedRect, area)
      if (overlap > bestOverlap) {
        bestOverlap = overlap
        target = area
      }
    }
    if (bestOverlap === 0) center = true
  }

  const width = Math.min(target.width, Math.max(minWidth, widthSeed))
  const height = Math.min(target.height, Math.max(minHeight, heightSeed))

  if (center) {
    return {
      width,
      height,
      x: Math.round(target.x + (target.width - width) / 2),
      y: Math.round(target.y + (target.height - height) / 2),
    }
  }

  const savedX = Math.round(saved.x as number)
  const savedY = Math.round(saved.y as number)
  return {
    width,
    height,
    x: clamp(savedX, target.x, target.x + target.width - width),
    y: clamp(savedY, target.y, target.y + target.height - height),
  }
}