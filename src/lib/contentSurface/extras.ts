/**
 * Extra-info layer on top of the content rendering view: after rendering, attach marks /
 * 'got it' / annotations.
 *
 * This layer only adds the shell (wrapping spans, style classes, hover echoes) and changes
 * no body text:
 * - `mountExtras` applies the shell once the whole DOM is in place (restored on unmount,
 *   see hydrateAnnotations' cleanup function);
 * - `patchExtras` patches only the diff when annotations are added/removed, without
 *   rebuilding the body;
 * - `bindSurface` binds source ranges after both — annotation wrapping spans also get
 *   their indexes in this binding.
 *
 * Order is fixed: render → attach extras → bind ranges. Binding first would leave newly
 * inserted wrapping spans as a shell with no range, so clicking them couldn't locate the
 * source text.
 */
import type { Annotation } from '../../learn/types'
import { hydrateAnnotations, syncAnnotations, type AnnotationActions } from '../annotation'
import { bindTextRanges, type SurfaceKind } from './bind'

export function mountExtras(
  root: HTMLElement,
  annotations: Annotation[],
  actions: AnnotationActions | undefined,
  source?: string,
): () => void {
  return hydrateAnnotations(root, annotations, actions, source)
}

export function patchExtras(
  root: HTMLElement,
  prev: Annotation[],
  next: Annotation[],
  source?: string,
): void {
  syncAnnotations(root, prev, next, source)
}

/** Align rendered output to source: write `data-src-start/end` on every element and record text-node indexes */
export function bindSurface(root: HTMLElement, source: string, kind: SurfaceKind = 'doc'): void {
  bindTextRanges(root, source, kind)
}
