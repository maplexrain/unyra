/**
 * Model layer for annotations: identity, anchor inference, and stable keys.
 *
 * This is the only place in the repo allowed to "infer an old Annotation into a new anchor".
 * Business code must not write its own `a.term === term` lookup; take id/anchor first, then
 * operate by id.
 */
import type { Annotation, AnnotationAnchor, AnnotationRect, AnnotationTurn, Gloss, GlossKind } from './types'

export type { AnnotationAnchor } from './types'

/** Generate a stable annotation id; legacy fallback via `annotationKey` when old data has no id */
export function newAnnotationId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch {
    // Some restricted runtimes have no crypto.randomUUID
  }
  return `anno-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function validRect(r: AnnotationRect | undefined | null): r is AnnotationRect {
  return !!r && Number.isFinite(r.left) && Number.isFinite(r.top) && Number.isFinite(r.width) && Number.isFinite(r.height)
}

/** PDF shape of old data: pageNum + rects are already enough to restore the position */
function pdfAnchorOf(a: Annotation): AnnotationAnchor | null {
  if (typeof a.pageNum !== 'number' || !Number.isFinite(a.pageNum)) return null
  const rects = (a.rects ?? []).filter(validRect)
  if (!rects.length) return null
  return { type: 'pdf', pageNum: a.pageNum, rects }
}

/**
 * Get one annotation's anchor.
 *
 * New data returns `a.anchor` directly; old data is inferred in the order PDF rect →
 * occurrence → term. This function is pure and does not mutate the input; rendering and
 * add/remove/edit all call it, so every layer doesn't guess its own version.
 */
export function annotationAnchorOf(a: Annotation): AnnotationAnchor {
  if (a.anchor) return a.anchor
  const pdf = pdfAnchorOf(a)
  if (pdf) return pdf
  if (a.kind === 'understand' && (a.occurrence === undefined || a.occurrence === null)) {
    // Old "understand" entry: no occurrence means every occurrence in the whole text
    return { type: 'term', term: a.term }
  }
  return { type: 'term', term: a.term, occurrence: a.occurrence ?? 0 }
}

/** Stable key of the anchor itself, used to compare the same spot; does not include the annotation id */
export function annotationAnchorKey(anchor: AnnotationAnchor): string {
  switch (anchor.type) {
    case 'doc':
    case 'web':
      return `${anchor.type}:${anchor.start}:${anchor.end}`
    case 'pdf': {
      const rects = anchor.rects
        .map((r) => `${r.left.toFixed(3)},${r.top.toFixed(3)},${r.width.toFixed(3)},${r.height.toFixed(3)}`)
        .join('|')
      return `pdf:${anchor.pageNum}:${rects}`
    }
    case 'term':
      return `term:${anchor.term}#${anchor.occurrence ?? 'all'}`
  }
}

/**
 * Identity key of one annotation:
 * - New data: id;
 * - Old data: legacy:<term>#<occurrence|all> (stable delete/modify even without an id).
 *
 * Note: this key is only for "finding the same record", not for judging whether positions
 * are the same; two annotations with the same position but different ids are still two, and
 * the render layer draws them separately.
 */
export function annotationKey(a: Annotation): string {
  if (a.id) return `id:${a.id}`
  return `legacy:${annotationAnchorKey(annotationAnchorOf(a))}`
}

/** Identity value written into the DOM / passed to the popup (no id: prefix, for compat with old spans) */
export function annotationDomKey(a: Annotation): string {
  return a.id ?? annotationKey(a)
}

/** Find one annotation by id or legacy key */
export function findAnnotationById(list: Annotation[], key: string): Annotation | undefined {
  return list.find((a) => annotationKey(a) === key || (a.id !== undefined && a.id === key))
}

/** Whether the current selection hits this annotation's anchor (doc/web by range overlap; PDF judged by the page layer itself) */
export function textAnchorsOverlap(
  a: AnnotationAnchor,
  b: AnnotationAnchor,
): boolean {
  if (a.type !== b.type) return false
  if (a.type === 'doc' && b.type === 'doc') {
    return a.start < b.end && b.start < a.end
  }
  if (a.type === 'web' && b.type === 'web') {
    return a.start < b.end && b.start < a.end
  }
  if (a.type === 'term' && b.type === 'term') {
    if (a.term !== b.term) return false
    return a.occurrence === undefined || b.occurrence === undefined || a.occurrence === b.occurrence
  }
  return false
}

/** Marker = note + empty body; old data kind defaults to understand, so an empty body isn't mistaken for a marker */
export function isMarkAnnotation(a: Annotation): boolean {
  return a.kind === 'note' && !(a.body ?? '').trim()
}

/** Annotation with body */
export function isNoteAnnotation(a: Annotation): boolean {
  return a.kind === 'note' && !!(a.body ?? '').trim()
}

/* ---------- Glosses: hang on a marker; one marker may have zero to many ---------- */

export function newGlossId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  } catch {
    // Restricted environments have no crypto.randomUUID
  }
  return `gloss-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/**
 * Guess a gloss's granularity (used only for old-data fallback and the default on manual
 * entry).
 *
 * AI glosses have word/sentence decided by the model itself (see the kind parameter of
 * write_explanation); this is only a reasonable guess "when not explicitly declared":
 * sentence punctuation or clearly long → sentence gloss.
 */
export function guessGlossKind(term: string): GlossKind {
  const flat = term.replace(/\s+/g, ' ').trim()
  if (!flat) return 'word'
  if (/[。！？；!?;，,]/.test(flat)) return 'sentence'
  return flat.length > 12 ? 'sentence' : 'word'
}

/**
 * All glosses on one annotation.
 *
 * Old data (body / kind / thread) is folded into one: understand (AI-written) → source 'ai',
 * note (user-written) → 'manual'. What is returned is always an "array", so callers needn't
 * check whether body is empty.
 */
export function glossesOf(a: Annotation): Gloss[] {
  if (a.glosses && a.glosses.length) return a.glosses
  const body = (a.body ?? '').trim()
  if (!body) return []
  return [
    {
      id: `legacy-${annotationKey(a)}`,
      body: a.body,
      kind: guessGlossKind(a.term),
      source: a.kind === 'note' ? 'manual' : 'ai',
      ...(a.thread && a.thread.length ? { thread: a.thread } : {}),
      ...(a.createdAt ? { createdAt: a.createdAt } : {}),
    },
  ]
}

/** Current gloss: the one referenced by primaryGlossId; the first in the list if unset or deleted */
export function primaryGlossOf(a: Annotation): Gloss | null {
  const list = glossesOf(a)
  if (!list.length) return null
  return list.find((g) => g.id === a.primaryGlossId) ?? list[0]
}

/** Primary gloss: the one used for unmarked occurrences under global state; falls back to the current gloss if unset */
export function firstGlossOf(a: Annotation): Gloss | null {
  const list = glossesOf(a)
  if (!list.length) return null
  return list.find((g) => g.id === a.firstGlossId) ?? primaryGlossOf(a)
}

/**
 * The gloss actually shown at this spot.
 *
 * A global marker shows the primary gloss (used at every spot it lays out); a local marker
 * shows the current gloss. The two states each store one id, without overwriting each other.
 */
export function shownGlossOf(a: Annotation): Gloss | null {
  return a.global === true ? firstGlossOf(a) : primaryGlossOf(a)
}

/**
 * Promote to global marker: pinned on the term, the original precise anchor is backed up into
 * localAnchor.
 *
 * The render layer lays the global marker over the whole term, but only occurrences with no
 * local marker; spots already manually marked still show their own current gloss and aren't
 * overwritten here.
 */
export function withGlobalMark(a: Annotation): Annotation {
  if (a.global === true) return a
  const local = a.localAnchor ?? a.anchor ?? annotationAnchorOf(a)
  return {
    ...a,
    global: true,
    localAnchor: local,
    anchor: { type: 'term', term: a.term },
    // First enabling global: the primary gloss starts from the current gloss; afterward the two can be edited separately
    ...(a.firstGlossId ? {} : { firstGlossId: primaryGlossOf(a)?.id }),
  }
}

/** Turn off the global marker: back to the original spot; fall back to the term's first occurrence if no backed-up anchor */
export function withoutGlobalMark(a: Annotation): Annotation {
  if (a.global !== true) return a
  const next: Annotation = { ...a }
  delete next.global
  const anchor = a.localAnchor
  if (anchor) next.anchor = anchor
  else next.anchor = { type: 'term', term: a.term }
  delete next.localAnchor
  return next
}

/** The hover tip / knowledge-base summary uniformly use this body (global → primary gloss, local → current gloss) */
export function glossBodyOf(a: Annotation): string {
  return shownGlossOf(a)?.body ?? ''
}

/** Follow-up thread count of one gloss (old data sits on a.thread; still derivable after folding) */
export function followUpCountOfGloss(gloss: Gloss | null): number {
  if (!gloss?.thread?.length) return 0
  return gloss.thread.reduce((n, turn) => n + (turn.role === 'user' ? 1 : 0), 0)
}

/** Create one gloss (not persisted); id generated if absent, createdAt stamped now */
export function createGloss(input: {
  id?: string
  body: string
  kind: GlossKind
  source: Gloss['source']
  thread?: AnnotationTurn[]
  createdAt?: number
}): Gloss {
  return {
    id: input.id ?? newGlossId(),
    body: input.body,
    kind: input.kind,
    source: input.source,
    ...(input.thread ? { thread: input.thread } : {}),
    createdAt: input.createdAt ?? Date.now(),
  }
}

/** Append/replace one gloss; `body` stays in sync with the primary gloss (compat field) */
export function withGloss(a: Annotation, gloss: Gloss): Annotation {
  const list = glossesOf(a)
  const at = list.findIndex((g) => g.id === gloss.id)
  const next = at >= 0 ? list.map((g, i) => (i === at ? gloss : g)) : [...list, gloss]
  const merged: Annotation = { ...a, glosses: next, kind: a.kind ?? 'note' }
  // The current gloss can only point at a real existing one; when old data points at a synthetic legacy entry, repoint to the newly added / first
  if (!merged.primaryGlossId || !next.some((g) => g.id === merged.primaryGlossId)) {
    merged.primaryGlossId = (next.length === 1 ? gloss.id : next[0]!.id)
  }
  const primary = next.find((g) => g.id === merged.primaryGlossId) ?? next[0]
  // When the global marker has no primary gloss yet, the newly added one is the one laid out
  if (merged.global === true && !merged.firstGlossId) merged.firstGlossId = gloss.id
  merged.body = primary?.body ?? a.body
  merged.kind = 'note'
  delete merged.thread
  return merged
}

/** Remove one gloss; deleting the primary gloss auto-repoints to the remaining first */
export function withoutGloss(a: Annotation, glossId: string): Annotation {
  const next = glossesOf(a).filter((g) => g.id !== glossId)
  const merged: Annotation = { ...a, glosses: next, kind: 'note' }
  if (!next.length) {
    merged.body = ''
    delete merged.primaryGlossId
    delete merged.firstGlossId
    return merged
  }
  if (!next.some((g) => g.id === merged.primaryGlossId)) merged.primaryGlossId = next[0]!.id
  if (merged.firstGlossId && !next.some((g) => g.id === merged.firstGlossId)) delete merged.firstGlossId
  merged.body = primaryGlossOf(merged)?.body ?? ''
  return merged
}

/** Set current gloss: only decides which one shows at this spot, doesn't touch the global primary gloss */
export function withPrimaryGloss(a: Annotation, glossId: string): Annotation {
  const list = glossesOf(a)
  if (!list.some((g) => g.id === glossId)) return a
  const merged: Annotation = { ...a, glosses: list, primaryGlossId: glossId, kind: 'note' }
  merged.body = primaryGlossOf(merged)?.body ?? a.body
  return merged
}

/** Set primary gloss: only decides which one is used when laying out globally, doesn't touch this spot's current gloss */
export function withFirstGloss(a: Annotation, glossId: string): Annotation {
  const list = glossesOf(a)
  if (!list.some((g) => g.id === glossId)) return a
  return { ...a, glosses: list, firstGlossId: glossId, kind: 'note' }
}

/** Write shape for a new annotation: the anchor must be given explicitly; the store no longer guesses term */
export interface AnnotationInput {
  id?: string
  term: string
  body: string
  kind?: Annotation['kind']
  anchor: AnnotationAnchor
  style?: Annotation['style']
  thread?: Annotation['thread']
  glosses?: Gloss[]
  primaryGlossId?: string
  firstGlossId?: string
  global?: boolean
  createdAt?: number
}

/** Turn input into a persistable Annotation; keep an existing id as-is (edit path) */
export function createAnnotation(input: AnnotationInput): Annotation {
  return {
    id: input.id ?? newAnnotationId(),
    term: input.term.trim(),
    body: input.body,
    ...(input.kind ? { kind: input.kind } : {}),
    ...(input.glosses && input.glosses.length ? { glosses: input.glosses } : {}),
    ...(input.primaryGlossId ? { primaryGlossId: input.primaryGlossId } : {}),
    ...(input.firstGlossId ? { firstGlossId: input.firstGlossId } : {}),
    ...(input.global ? { global: true } : {}),
    anchor: input.anchor,
    ...(input.anchor.type === 'term' && input.anchor.occurrence !== undefined
      ? { occurrence: input.anchor.occurrence }
      : {}),
    ...(input.style ? { style: input.style } : {}),
    ...(input.thread ? { thread: input.thread } : {}),
    createdAt: input.createdAt ?? Date.now(),
  }
}

/** Text anchor: doc and web share one range scheme, only the coordinate system differs */
export function isTextAnchor(anchor: AnnotationAnchor): anchor is Extract<AnnotationAnchor, { type: 'doc' | 'web' }> {
  return anchor.type === 'doc' || anchor.type === 'web'
}

function normalizeAnchorText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/**
 * Match a doc anchor back to the current source.
 *
 * Prefer the original range; if the source changed (copy-paste, AI rewrite), re-anchor
 * nearby using the quote + prefix/suffix recorded in the anchor, avoiding "once the source
 * changed it marks the first same-name word". Return null only when the same passage truly
 * can't be found; the render layer then prompts instead of hard-marking.
 */
export function resolveDocAnchor(
  source: string,
  anchor: Extract<AnnotationAnchor, { type: 'doc' }>,
): { start: number; end: number } | null {
  const start = Math.max(0, Math.min(source.length, Math.floor(anchor.start)))
  const end = Math.max(start, Math.min(source.length, Math.floor(anchor.end)))
  if (end > start) {
    const exact = normalizeAnchorText(source.slice(start, end))
    const quote = normalizeAnchorText(anchor.quote)
    if (!quote || exact === quote) return { start, end }
  }

  const quote = anchor.quote.trim()
  if (!quote) return null
  const prefix = normalizeAnchorText(anchor.prefix ?? '')
  const suffix = normalizeAnchorText(anchor.suffix ?? '')
  let best: { start: number; end: number; score: number } | null = null
  for (let at = source.indexOf(quote); at >= 0; at = source.indexOf(quote, at + 1)) {
    const candidateStart = at
    const candidateEnd = at + quote.length
    const before = normalizeAnchorText(source.slice(Math.max(0, candidateStart - 32), candidateStart))
    const after = normalizeAnchorText(source.slice(candidateEnd, Math.min(source.length, candidateEnd + 32)))
    let score = 0
    if (prefix && before.endsWith(prefix)) score += 4
    if (suffix && after.startsWith(suffix)) score += 4
    // With no context, pick the "nearest to the original position" one; still more reliable than the first match in the whole text
    score -= Math.min(2, Math.abs(candidateStart - start) / 500)
    if (!best || score > best.score) best = { start: candidateStart, end: candidateEnd, score }
  }
  if (!best) return end > start ? { start, end } : null
  // Context present but nothing matches: not the same passage; better not to mark than to mark wrong
  if ((prefix || suffix) && best.score < 0) return null
  return { start: best.start, end: best.end }
}
