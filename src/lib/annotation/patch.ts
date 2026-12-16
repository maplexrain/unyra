/** What this file does: how to update the DOM after the annotation list changes — incremental patches, plus live style preview during editing. */

import type { Annotation, AnnotationStyle } from '../../learn/types'
import { annotationAnchorKey, annotationAnchorOf, annotationDomKey } from '../../learn/annotationModel'
import { applyAnnotationStyle, serializeStyle } from '../annotationStyle'
import { applyAnnotation, renderOrder, restyleAnnotation, retagAnnotation, spansOfAnnotation, unwrapAnnotation, unwrapSpan } from './dom'

/**
 * Incremental patch: the body text has not changed a character, only the annotation list
 * changed (add / modify / delete / reposition).
 *
 * This is the alternative to "rewrite the whole body every time one annotation changes". The
 * old path, measured on a 276KB teaching doc, replaced all 8432 elements, forced a 28~30ms
 * layout, and reached the next frame in 48~52ms (dropping 2~3 frames); already-drawn function
 * plots were also discarded together and only restored at idle — visually a flash.
 * Here only the spots that truly changed are touched: changing a style replaces 0 elements,
 * adding/removing 1.
 *
 * Compared field by field as [gloss, kind, style, anchor], minimizing churn: style is changed
 * in place; gloss/kind only swap the dataset; only "position moved" or "span already gone"
 * forces unwrap and rewrap.
 *
 * Equivalent to "clear and fully hydrate again": first unwrap everything that should be
 * unwrapped (including entangled nested annotations), then wrap back in annotation-array order.
 */
export function syncAnnotations(
  root: HTMLElement,
  prev: Annotation[],
  next: Annotation[],
  source?: string,
): void {
  const fp = (a: Annotation) => ({
    body: a.body,
    kind: a.kind === 'note' ? 'note' : 'understand',
    style: serializeStyle(a.style),
    anchor: annotationAnchorKey(annotationAnchorOf(a)),
    // The thread records also require rewriting the span's dataset, so the tip's "N threads" stays in sync
    thread: a.thread?.length ?? 0,
    // Gloss add/remove / switch current gloss / toggle global: the tip's body and metadata must follow
    glosses: (a.glosses ?? []).map((g) => `${g.id}:${g.kind}:${g.source}:${g.thread?.length ?? 0}`).join(','),
    primary: a.primaryGlossId ?? '',
    first: a.firstGlossId ?? '',
    global: a.global === true,
  })
  const before = new Map(prev.map((a) => [annotationDomKey(a), { a, fp: fp(a) }]))
  const after = new Map(next.map((a) => [annotationDomKey(a), a]))

  // Query the DOM once, grouped by annotation id: far cheaper than a querySelectorAll per annotation
  const spanCount = new Map<string, number>()
  for (const raw of root.querySelectorAll('.moji-anno')) {
    if (raw.nodeType !== 1) continue
    const el = raw as HTMLElement
    const key = el.dataset.annoId || (
      el.dataset.annoTerm
        ? `legacy:term:${el.dataset.annoTerm}#${el.dataset.annoOccurrence ?? 0}`
        : ''
    )
    if (key) spanCount.set(key, (spanCount.get(key) ?? 0) + 1)
  }

  /** Annotations to unwrap and rewrap (added, anchor changed, span gone, and entangled nested annotations) */
  const dirty = new Set<string>()
  /** Actions that can finish in place */
  const inPlace: Array<() => void> = []

  for (const [key, a] of after) {
    const was = before.get(key)
    const has = (spanCount.get(key) ?? 0) > 0
    if (!was || !has) {
      dirty.add(key)
      continue
    }
    const to = fp(a)
    if (was.fp.anchor !== to.anchor) {
      dirty.add(key)
      continue
    }
    if (
      was.fp.body !== to.body ||
      was.fp.kind !== to.kind ||
      was.fp.thread !== to.thread ||
      was.fp.glosses !== to.glosses ||
      was.fp.primary !== to.primary ||
      was.fp.global !== to.global
    ) {
      inPlace.push(() => retagAnnotation(root, a))
    }
    if (was.fp.style !== to.style) inPlace.push(() => restyleAnnotation(root, a))
  }
  // Annotations no longer in this turn's list: unwrap together with its span
  for (const key of before.keys()) if (!after.has(key)) dirty.add(key)

  /*
   * After a local marker cedes its place, the global marker must fill the vacated spot.
   * When a local marker is deleted / moved away, the text it occupied reverts to plain text;
   * if the same term still has a global marker, that spot should fall back to the "first
   * gloss". The global one itself didn't change; without rewrapping it can never be filled —
   * here the related global markers are marked dirty per term.
   */
  const dirtyTerms = new Set<string>()
  for (const key of dirty) {
    const a = before.get(key)?.a ?? after.get(key)
    if (a) dirtyTerms.add(a.term)
  }
  for (const a of next) {
    if (a.global === true && dirtyTerms.has(a.term)) dirty.add(annotationDomKey(a))
  }

  // Order matters: change in place first (structure untouched, locating is stable), then unwrap, finally wrap back in next's order
  for (const run of inPlace) run()
  // dirty gains nested annotations through "unwrap the outer"; Set iteration walks the newly added ones too
  for (const key of dirty) {
    const a = before.get(key)?.a ?? after.get(key)
    if (a) unwrapAnnotation(root, a, dirty)
  }
  // Wrap global markers last: they fall back for occurrences with no local marker; wrapping first would nest local markers inside them
  for (const a of renderOrder(next)) if (dirty.has(annotationDomKey(a))) applyAnnotation(root, a, source)
}

/* ---------- Live style preview during editing ---------- */

/**
 * While editing a note, apply its current style live to the corresponding segment of the
 * body.
 *
 * We want "the body follows when switching style", not save first then go back to see the
 * effect. Two cases:
 * - The word already has an annotation (editing a note): change those spans' inline style,
 *   record the original, write it back at the end;
 * - No annotation yet (new note): temporarily wrap one spot by the same rules, unwrap and
 *   restore to plain text at the end. The temp span's data-anno is an empty string — the
 *   popup only recognizes annotations with a gloss, so nothing pops on hover.
 *
 * The session is identified by "root + term": reopening on term or node change. When the body
 * is wholly rewritten (after save), these spans are no longer in the document, so each step
 * checks isConnected and never touches the new DOM.
 */
interface StylePreviewSession {
  root: HTMLElement
  /** Annotation identity: different positions of the same term each keep their own session */
  key: string
  /** Existing spans whose style was changed: original inline style recorded, written back at the end */
  saved: Array<{ el: HTMLElement; style: string | null }>
  /** Temporarily wrapped spans: unwrap back to text at the end */
  created: HTMLElement[]
}

let stylePreview: StylePreviewSession | null = null

export function previewAnnotationStyle(
  root: HTMLElement,
  annotation: Annotation,
  style: AnnotationStyle | undefined,
  source?: string,
): void {
  const key = annotationDomKey(annotation)
  if (!stylePreview || stylePreview.root !== root || stylePreview.key !== key) {
    endAnnotationPreview()
    const session: StylePreviewSession = { root, key, saved: [], created: [] }
    stylePreview = session
    let spans = spansOfAnnotation(root, annotation)
    if (!spans.length) {
      // This one isn't drawn yet (new annotation not saved): temporarily wrap one by the
      // same anchor rules; don't collide with the first occurrence by term again.
      applyAnnotation(root, annotation, source)
      spans = spansOfAnnotation(root, annotation)
      session.created = spans
    }
    session.saved = spans.map((el) => ({ el, style: el.getAttribute('style') }))
  }
  for (const { el, style: original } of stylePreview.saved) {
    if (!el.isConnected) continue
    // Revert to original before applying the new style: applyAnnotationStyle only writes,
    // doesn't remove; without reverting first, actions like "unbold" won't take effect in preview.
    if (original === null) el.removeAttribute('style')
    else el.setAttribute('style', original)
    applyAnnotationStyle(el, style)
  }
}

/** End the preview: unwrap the temporarily wrapped ones, write the restyled ones back to original */
export function endAnnotationPreview(): void {
  const session = stylePreview
  stylePreview = null
  if (!session) return
  for (const { el, style } of session.saved) {
    if (!el.isConnected) continue
    if (style === null) el.removeAttribute('style')
    else el.setAttribute('style', style)
  }
  for (const el of session.created) {
    if (el.isConnected) unwrapSpan(el)
  }
}
