/*
 * Pure geometry for the canvas viewport: convert camera + viewport to a world-coordinate bounding
 * box, then judge whether a card peeks into it.
 *
 * Unlike `viewportBox` used for performance culling in `StructureCanvas`, this one does **not** add
 * a 500px buffer: that box keeps nearby DOM to prevent flicker; auto-read needs 'the range a person
 * actually sees', and padding would wrongly mark new nodes off-screen around the edge as read. The
 * two boxes are computed separately.
 */

export interface CanvasViewportBox {
  left: number
  top: number
  right: number
  bottom: number
}

export interface ViewportCard {
  uuid: string
  x: number
  y: number
  width: number
  height: number
  isNew?: boolean
}

/** Camera + viewport → the truly visible rectangle in world coords; null when size has not been measured yet. */
export function canvasViewportOf(
  camera: { x: number; y: number; zoom: number },
  view: { width: number; height: number },
): CanvasViewportBox | null {
  if (!view.width || !view.height) return null
  const z = Math.max(camera.zoom, 0.05)
  return {
    left: -camera.x / z,
    top: -camera.y / z,
    right: (-camera.x + view.width) / z,
    bottom: (-camera.y + view.height) / z,
  }
}

/** The card intersects the visible rectangle (touching the edge also counts as peeking in). */
export function cardIntersectsViewport(card: Omit<ViewportCard, 'uuid' | 'isNew'>, box: CanvasViewportBox): boolean {
  return card.x <= box.right && card.x + card.width >= box.left && card.y <= box.bottom && card.y + card.height >= box.top
}

/**
 * **New** nodes that peeked into the lens this time.
 * Returns an array of uuids rather than a Set; callers only care 'which ones', and the parent
 * layer records this browse.
 */
export function visibleNewCardIds(cards: readonly ViewportCard[], box: CanvasViewportBox | null): string[] {
  if (!box) return []
  const out: string[] = []
  for (const card of cards) {
    if (!card.isNew) continue
    if (cardIntersectsViewport(card, box)) out.push(card.uuid)
  }
  return out
}
