/**
 * DOM annotation shell mounting for rendered content surfaces.
 *
 * This module no longer owns a popup UI: the sole marker tip is `note/GlossPanel`, rendered by
 * each surface's React controller (document / LocalDoc / PPTX / DOCX / EPUB / HTML / PDF / web /
 * super-doc). Here we only:
 * - wrap annotations onto already-rendered DOM text (`hydrateAnnotations`);
 * - relay imperative open/close requests (vim caret movement, legacy callers) to the owning
 *   surface via DOM events, so no module-level mutable action registry can be clobbered across
 *   concurrently mounted tabs.
 */
import type { Annotation } from '../../learn/types'
import { annotationDomKey } from '../../learn/annotationModel'
import { applyAnnotation, renderOrder } from './dom'

/** Opening intent for the unified marker tip (kept for selection menu / PDF / web / super-doc) */
export type GlossOpenMode = 'browse' | 'ai' | 'manual'

export const MARKER_TIP_OPEN_EVENT = 'moji:marker-tip-open'
export const MARKER_TIP_CLOSE_EVENT = 'moji:marker-tip-close'

export interface MarkerTipOpenDetail {
  level?: 1 | 2
}

/**
 * Full apply: used when the body was just rebuilt (wrap piece by piece after clearing). After
 * that, further annotation changes go through syncAnnotations. Returns a cleanup hook; mark
 * removal / HTML rebuild is handled by the caller, so cleanup is intentionally inert.
 */
export function hydrateAnnotations(
  root: HTMLElement,
  annotations: Annotation[],
  source?: string,
): () => void {
  /** One id marked once; old data uses legacy key. Never dedupe by term. */
  const used = new Set<string>()
  for (const a of renderOrder(annotations)) {
    const key = annotationDomKey(a)
    if (used.has(key)) continue
    if (applyAnnotation(root, a, source)) used.add(key)
  }
  return () => {}
}

/**
 * Imperative open request used by vim / legacy callers: dispatches from the target marker so the
 * surface that owns that DOM handles it with its own annotation store.
 */
export function showAnnotationPopup(target: HTMLElement, openLevel: 1 | 2 = 1): void {
  target.dispatchEvent(
    new CustomEvent<MarkerTipOpenDetail>(MARKER_TIP_OPEN_EVENT, {
      bubbles: true,
      detail: { level: openLevel },
    }),
  )
}

/** Imperative close request: any mounted surface closes its currently open marker tip. */
export function hideAnnotationPopup(): void {
  if (typeof document !== 'undefined') {
    document.dispatchEvent(new CustomEvent(MARKER_TIP_CLOSE_EVENT))
  }
}