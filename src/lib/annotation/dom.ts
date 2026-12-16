/** What this file does: annotation operations on the body DOM — selecting a term, locating it in the text stream, wrapping matched segments into spans, and applying/removing one annotation. */

import type { Annotation } from '../../learn/types'
import {
  annotationAnchorOf,
  annotationDomKey,
  followUpCountOfGloss,
  glossesOf,
  resolveDocAnchor,
  shownGlossOf,
  type AnnotationAnchor,
} from '../../learn/annotationModel'
import { mapSourceToRange } from '../sourceMap'
import { applyAnnotationStyle } from '../annotationStyle'
import { BLOCK_TAGS, HOLE_SELECTOR, SPACER_SELECTOR } from './selectors'

/**
 * There is only one kind of highlight in the body: **marker**.
 * - A marker with no gloss is plain highlighter shading (moji-anno-mark);
 * - A marker with a gloss adds a dashed underline (moji-anno-gloss), indicating a gloss is
 *   visible on hover.
 * The old understand / note color schemes retired together with "understand / note"; old
 * data are folded by glossesOf when read.
 */
function annotationClass(a: Annotation): string {
  return glossesOf(a).length ? 'moji-anno moji-anno-gloss' : 'moji-anno moji-anno-mark'
}

/** Write an annotation's display info into the span's dataset (shared convention for new / retag) */
function decorateSpan(span: HTMLElement, a: Annotation): void {
  const glosses = glossesOf(a)
  const primary = shownGlossOf(a)
  span.className = annotationClass(a)
  span.dataset.anno = primary?.body ?? ''
  span.dataset.annoTerm = a.term
  // kind has compat meaning only: uniformly record note (= marker); old readers no longer distinguish three colors
  span.dataset.annoKind = 'note'
  // Identity written into the DOM: same term at different positions is distinguished by it in the popup, stats bar, and toggle
  span.dataset.annoId = annotationDomKey(a)
  if (typeof a.occurrence === 'number') span.dataset.annoOccurrence = String(a.occurrence)
  // Gloss metadata: the tip's "term/sentence · AI/manual · N glosses · N threads" reads them directly
  span.dataset.annoGlossCount = String(glosses.length)
  span.dataset.annoGlossKind = primary?.kind ?? ''
  span.dataset.annoGlossSource = primary?.source ?? ''
  span.dataset.annoThread = String(followUpCountOfGloss(primary))
  if (a.global) span.dataset.annoGlobal = '1'
  else delete span.dataset.annoGlobal
}

/**
 * Turn a selection into an "annotation term": keep only parts that are really text after
 * rendering, fill the rest with a space.
 *
 * selection.toString() cannot be used directly: on cross-element selection it pulls in
 * formula layout characters and newlines between blocks, none of which exist in the body's
 * text stream; once the term is stored this way it can never match again — "the term is no
 * longer in the body, cannot annotate" comes from exactly this. Here we walk the selection
 * through the DOM instead, sharing the same "what counts as text" convention as render-time
 * matching, so the extracted term is guaranteed to match.
 */
export function selectionTerm(range: Range): string {
  // The whole selection falls inside a formula/figure: not a single body text character
  const host =
    range.commonAncestorContainer.nodeType === 1
      ? (range.commonAncestorContainer as Element)
      : range.commonAncestorContainer.parentElement
  if (host?.closest(SPACER_SELECTOR)) return ''
  const out: string[] = []
  collectText(range.cloneContents(), out)
  return out.join('').replace(/\s+/g, ' ').trim()
}

function collectText(node: Node, out: string[]): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) {
      out.push((child as Text).data)
      continue
    }
    if (child.nodeType !== 1) continue
    const el = child as Element
    if (el.matches(SPACER_SELECTOR)) {
      out.push(' ')
      continue
    }
    const block = BLOCK_TAGS.has(el.tagName)
    if (block) out.push(' ')
    collectText(el, out)
    if (block) out.push(' ')
  }
}

/* ---------- Find the term in the body's text stream ---------- */

/**
 * The body's "text stream": join annotatable text nodes in document order into one string.
 *
 * Why join into one: the selection is drawn on the rendered DOM and can span any number of
 * elements — across bold, links, from the middle of one paragraph to the middle of another.
 * In these cases the term spans several text nodes, and per-node indexOf never finds it;
 * once joined, element boundaries no longer cause breaks, and whitespace in the term can
 * also "miss" (across paragraphs the selection text has a space with no corresponding
 * character in the body).
 */
interface TextStream {
  text: string
  /** Text nodes participating in matching, one-to-one with starts */
  nodes: Text[]
  /** Each node's start offset in text */
  starts: number[]
}

export function buildStream(root: HTMLElement): TextStream {
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* SHOW_TEXT */, {
    acceptNode(node) {
      const text = (node as Text).data
      // Pure whitespace nodes don't count as body text: newlines and indentation between
      // paragraphs are filtered here, so the space in a "cross-paragraph" term can miss.
      if (!text || !text.trim()) return 2 /* FILTER_REJECT */
      const parent = (node as Text).parentElement
      if (!parent || parent.closest(HOLE_SELECTOR)) return 2
      return 1 /* FILTER_ACCEPT */
    },
  })
  const nodes: Text[] = []
  const starts: number[] = []
  let text = ''
  let n = walker.nextNode()
  while (n) {
    starts.push(text.length)
    nodes.push(n as Text)
    text += (n as Text).data
    n = walker.nextNode()
  }
  return { text, nodes, starts }
}

/** One matched piece: [start, end) inside some text node */
interface Piece {
  node: Text
  start: number
  end: number
}

/** Match each part of the term in order; whitespace is allowed between parts (or none at all) */
function matchAt(text: string, at: number, parts: string[]): number {
  let p = at
  for (let i = 0; i < parts.length; i++) {
    if (i > 0) while (p < text.length && /\s/.test(text[p])) p++
    if (!text.startsWith(parts[i], p)) return -1
    p += parts[i].length
  }
  return p
}

/** One hit: [start, end) on the text stream plus its pieces spread over the text nodes */
interface Hit {
  start: number
  end: number
  pieces: Piece[]
}

/**
 * Locate the term in the text stream starting from from; return null if not found.
 *
 * Returning the hit range (not just pieces) lets the next match be found onward: when the same
 * word appears several times in one passage, "which occurrence the user selected" can only
 * be determined by counting hits in the text stream (see occurrenceAt).
 */
export function findHit(stream: TextStream, term: string, from = 0): Hit | null {
  const parts = term.split(/\s+/).filter(Boolean)
  if (!parts.length) return null
  const { text } = stream
  let at = from
  while (at <= text.length) {
    const start = text.indexOf(parts[0], at)
    if (start < 0) return null
    const end = matchAt(text, start, parts)
    if (end > start) return { start, end, pieces: clip(stream, start, end) }
    // This prefix matches but the rest doesn't: retry from the next character
    at = start + 1
  }
  return null
}

/** The nth hit (n starts at 0); return null if there are fewer than n+1 hits */
export function nthHit(stream: TextStream, term: string, n: number): Hit | null {
  let hit: Hit | null = null
  let from = 0
  for (let i = 0; i <= n; i++) {
    hit = findHit(stream, term, from)
    if (!hit) return null
    from = hit.start + 1
  }
  return hit
}

/** Offset of the selection start in the text stream; 0 if it cannot be measured (count from the start) */
function streamOffset(stream: TextStream, node: Node, offset: number): number {
  const { nodes, starts } = stream
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i] === node) return starts[i] + offset
  }
  // The endpoint falls on an element (e.g. a whole paragraph selected) or in a node that
  // doesn't participate in matching: take "the first matching text node looking forward
  // from that position".
  const doc = node.ownerDocument
  if (!doc) return 0
  try {
    const probe = doc.createRange()
    probe.setStart(node, offset)
    for (let i = 0; i < nodes.length; i++) {
      if (probe.comparePoint(nodes[i], 0) >= 0) return starts[i]
    }
  } catch {
    // The position is no longer valid in the document (body rewritten): count from the start
    return 0
  }
  const last = nodes[nodes.length - 1]
  return last ? starts[nodes.length - 1] + last.data.length : 0
}

/**
 * Which occurrence of the term the user selected this time (starting at 0).
 *
 * Cannot match by term alone: when the same word appears three times in a passage and the
 * user selects the third, the marker lands on the first — exactly "the selected characters
 * weren't marked, and the same word earlier in the text was marked". The occurrence index
 * stays valid until the body changes (after a body change, rendering falls back to the first
 * occurrence).
 */
export function occurrenceAt(root: HTMLElement, term: string, range: Range): number {
  if (!term) return 0
  const stream = buildStream(root)
  const at = streamOffset(stream, range.startContainer, range.startOffset)
  let count = 0
  let from = 0
  for (;;) {
    const hit = findHit(stream, term, from)
    if (!hit || hit.start >= at) break
    count++
    from = hit.start + 1
  }
  return count
}

/** Locate the term in the text stream (first occurrence); return null if not found */
function findPieces(stream: TextStream, term: string): Piece[] | null {
  return findHit(stream, term)?.pieces ?? null
}

/** Spread a range on the text stream back to "which node, which segment within the node" */
function clip(stream: TextStream, start: number, end: number): Piece[] {
  const out: Piece[] = []
  const { nodes, starts } = stream
  for (let i = 0; i < nodes.length; i++) {
    const from = starts[i]
    const to = from + nodes[i].data.length
    if (to <= start || from >= end) continue
    out.push({
      node: nodes[i],
      start: Math.max(0, start - from),
      end: Math.min(nodes[i].data.length, end - from),
    })
  }
  return out
}

/**
 * Wrap one text range into an annotation span.
 *
 * Uses splitText rather than Range.surroundContents: the latter's semantics are "content
 * after the hit stays in the original text node", and it varies by implementation across
 * nodes; splitText is explicit — the original node keeps the front half, the back half
 * becomes a new node. So when processing pieces from back to front, the intra-node offsets
 * of the earlier pieces stay valid.
 */
export function wrapPiece(doc: Document, p: Piece, anno: Annotation): HTMLElement | null {
  const node = p.node
  // Fallback: the pieces of one hit live in different text nodes; we normally never reach
  // here, but if an offset is miscounted, better to wrap one piece short than let splitText
  // throw and wipe the whole body.
  if (p.start >= node.data.length) return null
  const end = Math.min(p.end, node.data.length)
  node.splitText(end)
  const mid = node.splitText(p.start)
  const span = doc.createElement('span')
  decorateSpan(span, anno)
  // Custom styles (foreground/background/underline/strikethrough/bold/italic) are written
  // inline. Inline background-color naturally overrides the .moji-anno default shading in
  // the stylesheet; no extra class needed.
  applyAnnotationStyle(span, anno.style)
  mid.replaceWith(span)
  span.appendChild(mid)
  return span
}

/**
 * Whether the term still matches in the rendered body.
 *
 * An annotation shows only when it matches, so the storage layer can't judge by source-text
 * includes alone: cross-element-selected terms (with \*\*, [](…), formulas in between) are
 * not continuous text in the source at all. The judgment must be made on the rendered DOM;
 * this is that judgment, called by the selection menu and before saving.
 */
export function canAnnotate(root: HTMLElement, term: string): boolean {
  return !!findPieces(buildStream(root), term)
}

/** Convert a DOM Range into hit pieces on the text stream; empty when the Range is invalid */
function piecesOfRange(root: HTMLElement, range: Range): Piece[] {
  const stream = buildStream(root)
  const start = streamOffset(stream, range.startContainer, range.startOffset)
  const end = streamOffset(stream, range.endContainer, range.endOffset)
  if (end <= start) return []
  return clip(stream, start, end)
}

/** Old term-anchor convention: global markers (global, and old "understand" with no occurrence) mark the whole text; the rest mark the nth occurrence */
function applyTermAnchor(root: HTMLElement, a: Annotation, term: string, occurrence?: number): boolean {
  const all = a.global === true || (a.kind === 'understand' && (occurrence === undefined || occurrence === null))
  if (all) {
    let matchedAny = false
    let maxRounds = 40
    while (maxRounds-- > 0) {
      const stream = buildStream(root)
      let hit: Hit | null = null
      let from = 0
      while (from <= stream.text.length) {
        const h = findHit(stream, term, from)
        if (!h) break
        const isAlreadyWrapped = h.pieces.some((p) => p.node.parentElement?.closest('.moji-anno'))
        if (!isAlreadyWrapped) {
          hit = h
          break
        }
        from = h.start + 1
      }
      if (!hit) break
      for (let i = hit.pieces.length - 1; i >= 0; i--) {
        wrapPiece(root.ownerDocument, hit.pieces[i], a)
      }
      matchedAny = true
    }
    return matchedAny
  }

  const stream = buildStream(root)
  const hit = (occurrence ? nthHit(stream, term, occurrence) : null) ?? findHit(stream, term)
  if (!hit) return false
  for (let i = hit.pieces.length - 1; i >= 0; i--) wrapPiece(root.ownerDocument, hit.pieces[i], a)
  return true
}

/**
 * Apply one annotation on the rendered DOM.
 *
 * New data prefer the precise anchor: the doc anchor is restored from the source range into a
 * DOM Range, then cut into text-stream pieces; the web anchor is not handled here. Only old
 * data / understand-whole-text fall back to term. `source` is the document source; without
 * it the doc anchor can't be reversed, so only the compat fallback applies.
 */
export function applyAnnotation(root: HTMLElement, a: Annotation, source?: string): boolean {
  // Global marker: its originally marked spot still shows by the "current gloss"; other
  // occurrences get the primary gloss. Draw this spot first, then let the global fallback
  // skip spans already occupied.
  if (a.global === true) {
    let matched = false
    if (a.localAnchor) {
      const local: Annotation = { ...a, global: false, anchor: a.localAnchor }
      matched = applyAnnotation(root, local, source) || matched
    }
    return applyTermAnchor(root, a, a.term, undefined) || matched
  }

  const anchor: AnnotationAnchor = annotationAnchorOf(a)

  if (anchor.type === 'doc' && source) {
    const located = resolveDocAnchor(source, anchor)
    if (located) {
      const range = mapSourceToRange(root, source, located.start, located.end)
      if (range) {
        const pieces = piecesOfRange(root, range)
        if (pieces.length) {
          for (let i = pieces.length - 1; i >= 0; i--) wrapPiece(root.ownerDocument, pieces[i], a)
          return true
        }
      }
    }
    /*
     * When the source range doesn't match (body is being edited, not saved yet, offsets have
     * drifted), we can't give up directly: a marker already written shouldn't vanish from
     * view just because "the segment can't be found when attaching the style". Fall back to
     * the term anchor, at least marking the same-word occurrence in the current body.
     */
    return applyTermAnchor(root, a, a.term, a.occurrence)
  }

  if (anchor.type === 'pdf') return false

  if (anchor.type === 'term') {
    return applyTermAnchor(root, a, anchor.term, anchor.occurrence)
  }

  // Without source for a doc anchor (export, chat quote, etc.), still fall back to term compatibly.
  return applyTermAnchor(root, a, a.term, a.occurrence)
}

/** All spans of one annotation in the body right now (an annotation may span elements, hence plural) */
export function spansOfAnnotation(root: HTMLElement, a: Annotation): HTMLElement[] {
  const key = annotationDomKey(a)
  return Array.from(root.querySelectorAll<HTMLElement>('.moji-anno')).filter((el) => {
    if (el.dataset.annoId) return el.dataset.annoId === key
    // Compat for old spans whose dataset hasn't been upgraded: fall back to term + occurrence
    return el.dataset.annoTerm === a.term && Number(el.dataset.annoOccurrence ?? 0) === (a.occurrence ?? 0)
  })
}

/** The DOM annotation hit by the current selection; id is the sole credential for later delete/modify */
export interface AnnotSpanTarget {
  id: string
  term: string
  occurrence: number
  mark: boolean
  hasBody: boolean
  /** This spot is a fallback laid by the global marker, not its originally marked position */
  globalFallback?: boolean
}

/**
 * Find the annotation spans the selection actually touches.
 *
 * No guessing by term: read data-anno-id on the span; old spans without id fall back to
 * legacy:<term>#<occurrence>. When nested, return all; the caller picks the innermost by
 * depth.
 */
export function annotationTargetsAtRange(root: HTMLElement, range: Range): AnnotSpanTarget[] {
  const out: AnnotSpanTarget[] = []
  for (const span of Array.from(root.querySelectorAll<HTMLElement>('.moji-anno'))) {
    const hit = range.intersectsNode ? range.intersectsNode(span) : false
    if (!hit) continue
    const term = span.dataset.annoTerm ?? ''
    if (!term) continue
    const occurrence = Number(span.dataset.annoOccurrence ?? 0) || 0
    out.push({
      id: span.dataset.annoId || `legacy:term:${term}#${occurrence}`,
      term,
      occurrence,
      mark: span.dataset.annoKind === 'note' && !(span.dataset.anno ?? '').trim(),
      hasBody: !!(span.dataset.anno ?? '').trim(),
      globalFallback: span.dataset.annoGlobal === '1',
    })
  }
  return out
}

/**
 * Apply order: local markers first, global markers last.
 *
 * The global marker is "fallback laid over the whole text" — it must be drawn last to see
 * which occurrences are already taken by local markers, so only the still-empty spots are
 * filled. If the global were laid first and locals nested inside afterward, that spot would
 * still show the outer's primary gloss, and the user's separately written gloss would be
 * for nothing.
 */
export function renderOrder(list: readonly Annotation[]): Annotation[] {
  const local: Annotation[] = []
  const global: Annotation[] = []
  for (const a of list) (a.global === true ? global : local).push(a)
  return [...local, ...global]
}

/** Nesting depth of an element: used to decide order when unwrapping annotations */
function depthOf(el: Element): number {
  let d = 0
  for (let p = el.parentElement; p; p = p.parentElement) d++
  return d
}

/** Unwrap a span back to plain text (adjacent text nodes merged, so it doesn't fragment further) */
export function unwrapSpan(span: HTMLElement): void {
  const parent = span.parentNode
  if (!parent) return
  while (span.firstChild) parent.insertBefore(span.firstChild, span)
  parent.removeChild(span)
  parent.normalize()
}

/**
 * Unwrap one annotation's spans back to plain text.
 *
 * `also` also takes the identities of "other annotations originally nested inside it":
 * those spans are kept intact when the outer is unwrapped, but once the outer is unwrapped and
 * rewrapped, the nesting level differs from a full hydrate. Rather than explain this
 * difference, mark them dirty too and rewrap — the rewrap order is exactly the same as a
 * full hydrate, so the result matches naturally.
 */
export function unwrapAnnotation(root: HTMLElement, a: Annotation, also?: Set<string>): void {
  const key = annotationDomKey(a)
  const spans = spansOfAnnotation(root, a)
  for (const span of spans) {
    for (const inner of span.querySelectorAll<HTMLElement>('.moji-anno')) {
      const innerKey = inner.dataset.annoId
      if (innerKey && innerKey !== key) also?.add(innerKey)
    }
  }
  // Unwrap deep to shallow: inner first, so the outer's normalize merge doesn't tangle inner structures
  spans.sort((a, b) => depthOf(b) - depthOf(a))
  for (const span of spans) unwrapSpan(span)
}

/**
 * Change style only: position and structure untouched, swap the inline style in place for the
 * new set.
 *
 * Must clear the whole thing before applying: applyAnnotationStyle only writes, doesn't
 * remove; without clearing first, changes like "unbold / un-background" won't disappear.
 * The span's style is written only by the annotation style (see wrapPiece), so clearing the
 * whole thing is safe.
 */
export function restyleAnnotation(root: HTMLElement, a: Annotation): void {
  for (const el of spansOfAnnotation(root, a)) {
    el.removeAttribute('style')
    applyAnnotationStyle(el, a.style)
  }
}

/** Change gloss text/type only: swap dataset and class; DOM structure untouched */
export function retagAnnotation(root: HTMLElement, a: Annotation): void {
  for (const el of spansOfAnnotation(root, a)) decorateSpan(el, a)
}
