/**
 * Annotations left by PDF text selection (marker + glosses attached to the marker).
 *
 * One annotation = one marker; glosses hang on it, may be absent or multiple, and one is the
 * primary gloss. Hover shows the primary gloss; the gloss panel adds/removes/edits — all share
 * the same model as the doc page (learn/annotationModel).
 *
 * Data ownership has two cases:
 * - File already bound to a node: the annotation is written into the file node's
 *   `data.annotations` (same Annotation convention as the web tab); it follows along on
 *   machine changes / topology shares;
 * - Not yet bound to a node: temporarily stored in localStorage by file path; when the user
 *   confirms creating the node, migrated wholesale onto it (`annotationsFromNode` /
 *   `annotationsToNode` convert between the two shapes).
 */
import type { Annotation, AnnotationAnchor, AnnotationRect, AnnotationStyle, AnnotationTurn, Gloss } from '../../../learn/types'
import { glossesOf, primaryGlossOf } from '../../../learn/annotationModel'
import { normalizeAnnotationStyle } from '../../../lib/annotationStyle'
import { sanitizeFollowUpThread } from '../../../../shared/understandFollowUp'

export type PdfMarkRect = AnnotationRect

export type PdfAnnotationKind = 'understand' | 'note' | 'mark'

/** Intersection area of two rectangles within the page / smaller rectangle area; ≥50% counts as "on the same spot" */
function rectOverlap(a: PdfMarkRect, b: PdfMarkRect): number {
  const left = Math.max(a.left, b.left)
  const top = Math.max(a.top, b.top)
  const right = Math.min(a.left + a.width, b.left + b.width)
  const bottom = Math.min(a.top + a.height, b.top + b.height)
  if (right <= left || bottom <= top) return 0
  const inter = (right - left) * (bottom - top)
  const minArea = Math.min(a.width * a.height, b.width * b.height)
  return minArea > 0 ? inter / minArea : 0
}

/**
 * Whether two PDF selections land on the same spot: judged by in-page rectangle overlap; text
 * equality is never used again. When the same text appears twice on one page, the two spots
 * have no rectangle intersection and are naturally two different annotations.
 */
export function samePdfRange(
  a: { pageNum: number; rects: PdfMarkRect[] },
  b: { pageNum: number; rects: PdfMarkRect[] },
): boolean {
  if (a.pageNum !== b.pageNum) return false
  return a.rects.some((ra) => b.rects.some((rb) => rectOverlap(ra, rb) >= 0.5))
}

/** PDF persistent anchor: page number + in-page percentage rect, independent of text content */
export function pdfAnchorOf(pageNum: number, rects: PdfMarkRect[]): AnnotationAnchor {
  return { type: 'pdf', pageNum, rects: rects.map((r) => ({ ...r })) }
}

export interface PdfAnnotation {
  id: string
  pageNum: number
  /** Old data distinguishes note / understand; new data are all 'note', whether there is a gloss depends on glosses */
  kind: PdfAnnotationKind
  /** Selected source text (recognized on hover / locate) */
  text: string
  /** Primary gloss body (compat field, synced with glosses; empty string for a marker) */
  note: string
  /** Glosses attached to this marker, may be multiple */
  glosses?: Gloss[]
  /** Primary gloss id: the tip shows it by default */
  primaryGlossId?: string
  /** Global marker: every occurrence of the term across the whole document is marked */
  global?: boolean
  /** Follow-up thread from old data (new data hangs on gloss.thread) */
  thread?: AnnotationTurn[]
  rects: PdfMarkRect[]
  /** Text/mark styling; selection marks only use style.highlight */
  style?: AnnotationStyle
  createdAt: number
}

/** Fold a PDF marker into an Annotation so annotationModel's gloss add/remove/edit can be reused */
export function pdfAsAnnotation(a: PdfAnnotation): Annotation {
  return {
    id: a.id,
    term: a.text,
    body: a.note,
    kind: a.kind === 'understand' ? 'understand' : 'note',
    glosses: a.glosses,
    primaryGlossId: a.primaryGlossId,
    global: a.global,
    thread: a.thread,
    anchor: pdfAnchorOf(a.pageNum, a.rects),
    pageNum: a.pageNum,
    rects: a.rects,
    ...(a.style ? { style: a.style } : {}),
    createdAt: a.createdAt,
  }
}

/** Write back to the PDF marker after gloss editing: note always equals the primary gloss body */
export function pdfWithAnnotation(a: PdfAnnotation, next: Annotation): PdfAnnotation {
  const out: PdfAnnotation = {
    ...a,
    text: next.term || a.text,
    glosses: next.glosses ?? [],
    note: primaryGlossOf(next)?.body ?? '',
  }
  if (next.primaryGlossId) out.primaryGlossId = next.primaryGlossId
  else delete out.primaryGlossId
  if (next.global) out.global = true
  else delete out.global
  if (next.style) out.style = next.style
  else delete out.style
  // New data only use gloss.thread; the old whole thread is cleared on the first rewrite
  delete out.thread
  return out
}

/** Unified entry for gloss add / edit / delete / set primary (all panel buttons go through here) */
export function pdfGlossPatch(
  items: PdfAnnotation[],
  id: string,
  mutate: (anno: Annotation) => Annotation,
): PdfAnnotation[] {
  return items.map((a) => {
    if (a.id !== id) return a
    const base = pdfAsAnnotation(a)
    return pdfWithAnnotation(a, mutate(base))
  })
}

/** Gloss list on one marker */
export function pdfGlossList(a: PdfAnnotation): Gloss[] {
  return glossesOf(pdfAsAnnotation(a))
}

const KEY_PREFIX = 'moji:pdf-annotations:v1:'
/** At most this many per PDF: prevents repeated selection from filling up localStorage */
const MAX_ITEMS = 400

const keyOf = (path: string): string => KEY_PREFIX + path.replace(/\\/g, '/')

/** Glosses read back from storage: drop bad entries, and those with empty body too */
function cleanPdfGlosses(value: unknown): Gloss[] {
  if (!Array.isArray(value)) return []
  const out: Gloss[] = []
  for (const item of value.slice(0, 40)) {
    if (!item || typeof item !== 'object') continue
    const g = item as Record<string, unknown>
    if (typeof g.id !== 'string' || !g.id) continue
    if (typeof g.body !== 'string' || !g.body.trim()) continue
    const kind: Gloss['kind'] = g.kind === 'sentence' ? 'sentence' : 'word'
    const source: Gloss['source'] = g.source === 'manual' ? 'manual' : 'ai'
    const thread = sanitizeFollowUpThread(g.thread)
    out.push({
      id: g.id,
      body: g.body,
      kind,
      source,
      ...(thread ? { thread } : {}),
      ...(typeof g.createdAt === 'number' ? { createdAt: g.createdAt } : {}),
    })
  }
  return out
}

export function loadPdfAnnotations(path: string): PdfAnnotation[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(keyOf(path))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(isAnnotation)
      .slice(-MAX_ITEMS)
      .map(({ thread: rawThread, glosses: rawGlosses, style: rawStyle, ...a }) => {
        const thread = sanitizeFollowUpThread(rawThread)
        const glosses = cleanPdfGlosses(rawGlosses)
        const style = normalizeAnnotationStyle(rawStyle)
        return {
          ...a,
          ...(glosses.length ? { glosses } : {}),
          ...(thread ? { thread } : {}),
          ...(style ? { style } : {}),
        }
      })
  } catch {
    return []
  }
}

export function savePdfAnnotations(path: string, items: PdfAnnotation[]): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(keyOf(path), JSON.stringify(items.slice(-MAX_ITEMS)))
  } catch {
    // Quota full / privacy mode: a save failure must not interrupt reading
  }
}

function isAnnotation(value: unknown): value is PdfAnnotation {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  if (typeof v.id !== 'string' || typeof v.text !== 'string' || typeof v.note !== 'string') return false
  if (typeof v.pageNum !== 'number' || typeof v.createdAt !== 'number') return false
  if (v.kind !== 'understand' && v.kind !== 'note' && v.kind !== 'mark') return false
  if (!Array.isArray(v.rects)) return false
  return v.rects.every(
    (r) =>
      !!r &&
      typeof r === 'object' &&
      typeof (r as PdfMarkRect).left === 'number' &&
      typeof (r as PdfMarkRect).top === 'number' &&
      typeof (r as PdfMarkRect).width === 'number' &&
      typeof (r as PdfMarkRect).height === 'number',
  )
}

export function newPdfAnnotationId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

/** Node Annotation → PDF page annotation (bad entries are skipped directly; one dirty record must not interrupt reading) */
export function annotationsFromNode(items: Annotation[] | undefined): PdfAnnotation[] {
  if (!items?.length) return []
  const out: PdfAnnotation[] = []
  for (const [idx, a] of items.entries()) {
    if (!a || typeof a.term !== 'string') continue
    const pdfAnchor =
      a.anchor?.type === 'pdf'
        ? a.anchor
        : a.anchor?.type === 'browse' && a.anchor.locator?.type === 'pdf'
          ? a.anchor.locator
          : undefined
    const pageNum = pdfAnchor?.pageNum ?? a.pageNum
    const sourceRects = pdfAnchor?.rects ?? a.rects
    if (typeof pageNum !== 'number' || !Number.isFinite(pageNum) || pageNum < 1) continue
    if (!Array.isArray(sourceRects) || !sourceRects.length) continue
    const rects = sourceRects.filter(
      (r) =>
        typeof r?.left === 'number' &&
        typeof r?.top === 'number' &&
        typeof r?.width === 'number' &&
        typeof r?.height === 'number',
    )
    if (!rects.length) continue
    // Marker and "body-bearing annotation" are the same shape on the node: kind:'note' + empty body = marker
    const kind: PdfAnnotationKind =
      a.kind === 'understand' ? 'understand' : (a.body ?? '').trim() || a.glosses?.length ? 'note' : 'mark'
    const thread = sanitizeFollowUpThread(a.thread)
    const glosses = cleanPdfGlosses(a.glosses)
    const style = normalizeAnnotationStyle(a.style)
    out.push({
      // Old data without an id gets a deterministic id from "page number + position": every
      // node read yields the same one, otherwise opening the file node would be treated as
      // "annotation changed" and immediately write the store back once.
      id: a.id || `pdf-${pageNum}-${idx}`,
      pageNum,
      kind,
      text: a.term,
      note: a.body ?? '',
      ...(glosses.length ? { glosses } : {}),
      ...(a.primaryGlossId ? { primaryGlossId: a.primaryGlossId } : {}),
      ...(a.global ? { global: true } : {}),
      ...(thread ? { thread } : {}),
      ...(style ? { style } : {}),
      rects,
      createdAt: a.createdAt ?? 1,
    })
  }
  return out.slice(-MAX_ITEMS)
}

/** PDF page annotation → node Annotation: keep id / page number / rect; the tip stats and hover share the same one */
export function annotationsToNode(items: PdfAnnotation[]): Annotation[] {
  return items.slice(-MAX_ITEMS).map((a) => ({
    id: a.id,
    term: a.text,
    body: a.note,
    kind: a.kind === 'understand' ? 'understand' : 'note',
    ...(a.glosses?.length ? { glosses: a.glosses } : {}),
    ...(a.primaryGlossId ? { primaryGlossId: a.primaryGlossId } : {}),
    ...(a.global ? { global: true } : {}),
    ...(a.thread?.length ? { thread: a.thread } : {}),
    ...(a.style ? { style: a.style } : {}),
    pageNum: a.pageNum,
    rects: a.rects,
    anchor: pdfAnchorOf(a.pageNum, a.rects),
    createdAt: a.createdAt,
  }))
}
