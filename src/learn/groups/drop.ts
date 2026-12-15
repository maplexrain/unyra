/** This file owns the geometry of a drop target: which edge of which slot the pointer lands on (pure coordinate math, so it can be pinned by unit tests) */

import type { DropZoneKind } from './types'

/* ---------- Drop target for dragging tabs ---------- */

/** Edge threshold: within 30% of any of the four edges counts as edge; the central 40% square counts as "drop into this slot" */
export const DROP_EDGE = 0.3

/**
 * Which edge of this slot the pointer is on; returns null when not inside the slot.
 *
 * box uses the measured rect (getBoundingClientRect); only pure relative-position judgment
 * happens here.
 */
export function zoneAtPoint(
  box: { left: number; top: number; width: number; height: number },
  x: number,
  y: number,
): DropZoneKind | null {
  if (x < box.left || y < box.top || x > box.left + box.width || y > box.top + box.height) return null
  // Relative position (0~1): measure distance to each edge once; the nearest edge is the drop edge
  const fx = (x - box.left) / Math.max(1, box.width)
  const fy = (y - box.top) / Math.max(1, box.height)
  const d = { left: fx, right: 1 - fx, top: fy, bottom: 1 - fy }
  const edge = Math.min(d.left, d.right, d.top, d.bottom)
  if (edge > DROP_EDGE) return 'center'
  return edge === d.left ? 'left' : edge === d.right ? 'right' : edge === d.top ? 'top' : 'bottom'
}
