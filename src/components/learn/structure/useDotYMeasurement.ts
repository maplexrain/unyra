/**
 * Measured positions of summary-card member rows: the single source of truth for the edge origin.
 *
 * Split out of StructureCanvas (that file already hits the 1000-line limit). Two rules here:
 * 1. **Do not treat 0 as measured.** When the card's first frame has not laid out yet (or sits in a
 *    0×0 container) the rect is all 0; writing that into dotY would make every edge fire from one
 *    point on the card top. Leave it empty instead and let groupAnchorY fall back.
 * 2. The screen→world ratio uses 'measured card width / expected card width', not camera zoom. On
 *    first open the camera may still be in its 300ms transform transition: cameraRef already shows
 *    the endpoint while the DOM still shows the start.
 */
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { cardWidthOf } from '../../../learn/structure'
import type { NodeKind } from '../../../learn/v4/types'
import type { CardView } from './structureView'

/**
 * Read each summary-card member row's attachment point offset from the card top, in world coords,
 * from the DOM. Skip any card / point whose real size this frame is missing (rect all 0); if none
 * measured, return null, and the caller keeps an empty table and lets groupAnchorY fall back —
 * never treat 0 as 'attachment point at the card top'.
 */
export function measureDotOffsets(
  root: HTMLElement,
  kindByUuid: ReadonlyMap<string, NodeKind>,
  fallbackZoom: number,
): Record<string, number> | null {
  const next: Record<string, number> = {}
  let valid = 0
  for (const el of root.querySelectorAll<HTMLElement>('[data-group-member-dot]')) {
    const card = el.closest<HTMLElement>('[data-node-id]')
    if (!card) continue
    const cardRect = card.getBoundingClientRect()
    const rect = el.getBoundingClientRect()
    if (!(cardRect.height > 0) || !(rect.height > 0) || !(rect.width > 0)) continue
    const kind = kindByUuid.get(card.dataset.nodeId ?? '')
    const expectedWidth = kind ? cardWidthOf(kind) : 0
    const scale = expectedWidth > 0 && cardRect.width > 0 ? cardRect.width / expectedWidth : fallbackZoom || 1
    if (!(scale > 0)) continue
    const offset = (rect.top + rect.height / 2 - cardRect.top) / scale
    if (!Number.isFinite(offset) || !(offset > 0)) continue
    next[`${el.dataset.groupMemberDotParent ?? ''}|${el.dataset.groupMemberDot ?? ''}`] = offset
    valid++
  }
  return valid ? next : null
}

export function useDotYMeasurement({
  planeRef,
  displayCards,
  cameraRef,
  setDotY,
  revision,
}: {
  planeRef: RefObject<HTMLDivElement | null>
  displayCards: readonly CardView[]
  cameraRef: RefObject<{ zoom: number }>
  setDotY: Dispatch<SetStateAction<Record<string, number>>>
  /** Additional deps that change row position, such as card height (node-list changes are already covered by cardsKey). */
  revision: unknown
}) {
  /*
   * The card array may be rebuilt each render (layout derivation does not mutate cards in place);
   * its array reference cannot be an effect dep — otherwise every setDotY-triggered re-measure
   * would re-measure, and jitter mid-animation would form a setState → re-render → setState nested
   * loop.
   *
   * The latest cards go into a ref here; a stable signature is computed only from fields that affect
   * the dot position, and the effect follows the signature. Measured values are also compared
   * against the previous round first; state is written only when they actually changed.
   */
  const displayCardsRef = useRef(displayCards)
  displayCardsRef.current = displayCards
  const lastDotYRef = useRef<Record<string, number>>({})

  const measure = useCallback(() => {
    const root = planeRef.current
    if (!root) return
    const cards = displayCardsRef.current
    const kindByUuid = new Map(cards.map((c) => [c.uuid, c.kind]))
    const next = measureDotOffsets(root, kindByUuid, cameraRef.current.zoom)
    const prev = lastDotYRef.current
    if (!next) {
      // If a bad set was measured before (all 0 / negative), clear it here; after clearing, anchorOf falls back to the static row height.
      if (Object.keys(prev).some((k) => !(prev[k] > 0))) {
        lastDotYRef.current = {}
        setDotY({})
      }
      return
    }
    const keys = Object.keys(next)
    const same =
      keys.length === Object.keys(prev).length && keys.every((k) => Math.abs((prev[k] ?? -1) - next[k]) < 0.5)
    if (same) return
    lastDotYRef.current = next
    setDotY(next)
  }, [cameraRef, planeRef, setDotY])

  /** Take only content that affects the dot's vertical position; card x/y, drag draft and annotation array changes do not trigger re-measurement. */
  const cardsKey = useMemo(
    () =>
      displayCards
        .filter((c) => c.kind === 'group')
        .map(
          (c) =>
            `${c.uuid}\u0000${c.title}\u0000${(c.members ?? []).map((m) => `${m.uuid}\u0001${m.title}`).join('\u0002')}`,
        )
        .join('\u0003'),
    [displayCards],
  )

  useLayoutEffect(() => {
    measure()
    /*
     * First frame may mount in a 0×0 / still-transitioning container: rect is still 0 when the layout
     * effect finishes. Re-measure once on the next frame, once when the transition ends, once 350ms
     * later; the real value overwrites once measured. It does not re-run repeatedly during zoom / pan.
     */
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(measure) : null
    const timer = window.setTimeout(measure, 350)
    const plane = planeRef.current
    const onEnd = (e: TransitionEvent) => {
      if (e.propertyName === 'transform' || e.propertyName === 'scale') measure()
    }
    plane?.addEventListener('transitionend', onEnd)
    return () => {
      if (raf != null) cancelAnimationFrame(raf)
      window.clearTimeout(timer)
      plane?.removeEventListener('transitionend', onEnd)
    }
  }, [measure, planeRef, revision, cardsKey])
}
