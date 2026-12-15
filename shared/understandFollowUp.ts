/**
 * One shared definition of the 'understand' follow-up entry: the document's imperative popover
 * (src/lib/annotation/popup.ts), the PDF React tip (PdfExplain) and the web HUD
 * (shared/webMarks.ts) use the same SVG and the same counting rule — follow-ups = turns with
 * role==='user' in the thread.
 */

/** Bubble body (18×18 viewBox) */
export const FOLLOW_UP_PATH =
  'M4.8 3.8h8.4a2 2 0 0 1 2 2v5.2a2 2 0 0 1-2 2H8.2l-3.05 2.4a.4.4 0 0 1-.65-.32V13H4.8a2 2 0 0 1-2-2V5.8a2 2 0 0 1 2-2Z'

/** Three dots inside the bubble: reads as 'conversation' at small sizes */
export const FOLLOW_UP_DOTS: ReadonlyArray<readonly [number, number]> = [
  [6.1, 8.4],
  [9, 8.4],
  [11.9, 8.4],
]

/** For imperative DOM: the assembled icon (bubble + three dots) */
export const FOLLOW_UP_ICON =
  `<path d="${FOLLOW_UP_PATH}"/>` +
  FOLLOW_UP_DOTS.map(
    ([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r=".95" fill="currentColor" stroke="none"/>`,
  ).join('')

/** Small icons use fill=currentColor uniformly; the bubble is stroked, the dots are solid knockouts */
export const FOLLOW_UP_ICON_ATTRS =
  'viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round" aria-hidden="true"'

/** Label appended after the button when follow-ups exist (i18n key; contains a {0} placeholder) */
export const FOLLOW_UP_COUNT_TEXT = '{0} 条追问'

/** One turn in the follow-up thread (compatible with learn/types' AnnotationTurn; shared does not depend on src) */
export interface FollowUpTurn {
  role: 'user' | 'assistant'
  content: string
  at: number
}

/** Count follow-ups: user turns only — the AI's answers belong to them and are not counted separately */
export function countFollowUps(thread?: ReadonlyArray<{ role: 'user' | 'assistant' }>): number {
  if (!thread?.length) return 0
  return thread.reduce((n, turn) => n + (turn.role === 'user' ? 1 : 0), 0)
}

/**
 * Validate and tidy a persisted follow-up thread.
 *
 * Annotations may come from disk or from a shared topology, so they are not trusted wholesale: keep
 * only turns with a valid role / content, drop bad entries, and return undefined for an empty array
 * so old data does not sprout a thread field.
 */
export function sanitizeFollowUpThread(raw: unknown): FollowUpTurn[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: FollowUpTurn[] = []
  for (const item of raw) {
    if (out.length >= 200) break
    if (!item || typeof item !== 'object') continue
    const turn = item as Record<string, unknown>
    if (turn.role !== 'user' && turn.role !== 'assistant') continue
    if (typeof turn.content !== 'string') continue
    out.push({
      role: turn.role,
      content: turn.content,
      at:
        typeof turn.at === 'number' && Number.isFinite(turn.at)
          ? turn.at
          : 0,
    })
  }
  return out.length ? out : undefined
}
