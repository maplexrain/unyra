/**
 * Single source of truth for the annotation hover tip: size / spacing / font size / shadow /
 * class names.
 *
 * Three consumers, each keeping only "how to place it":
 * - document body: src/lib/annotation/popup.ts (imperative DOM; the overlay is a global singleton)
 * - PDF page: src/components/learn/pdf/PdfExplain.tsx (React; the tip is absolutely positioned)
 * - web page: shared/webMarks.ts (script injected into the visitor's page; strings + inline
 *   styles only)
 *
 * It cannot be merged into one component: the web tab's tip runs inside **someone else's page**,
 * with no access to build-time React or the app's CSS tokens, so only inline styles are possible;
 * the document overlay is imperative DOM (it must be composed into the Typora-rendered body and
 * is a singleton). The common ground is the "definition" layer here.
 *
 * In-app values (document / PDF) land through CSS variables (see annotation.css and
 * src/lib/annotation/tipVars.ts), so CSS and TS do not each keep a copy of the numbers.
 */
export type AnnotTipKind = 'note' | 'understand'

export const ANNOT_TIP = {
  /** Note (annotation) popover width: more content, give it more room */
  noteWidth: 400,
  /** Understand popover width: one or two short gloss lines */
  understandWidth: 300,
  /** Gap between the popover and the term / mark */
  gap: 10,
  /** Minimum distance to the viewport edge */
  viewportMargin: 8,
  /** Arrow side length (square rotated 45°) */
  arrowSize: 8,
  /** Arrow inset against the edge (-5px lets the arrow sit on the border) */
  arrowInset: 5,
  /** Minimum horizontal distance from the arrow to either bubble end */
  arrowMinInset: 12,
  radius: 10,
  paddingY: 8,
  paddingX: 11,
  /** Note body padding (more content, slightly wider) */
  bodyPaddingY: 9,
  bodyPaddingX: 12,
  /** Note body radius (1px smaller than the shell, hugging the inner border) */
  noteBodyRadius: 9,
  fontSize: 12.5,
  lineHeight: 1.65,
  /** Max height of a long annotation body, as a percentage of viewport height */
  maxHeightVh: 46,
  shadow: '0 10px 30px rgba(0, 0, 0, 0.22)',
} as const

/** Class names: the same set is shared by document overlay and PDF tip; the web script uses the same structure but class names act only as markers */
export const ANNOT_TIP_CLASS = {
  root: 'moji-anno-pop',
  /** Note is interactive (hover, tap "edit") */
  interactive: 'moji-anno-pop-interactive',
  body: 'moji-anno-body',
  /** Independently positioned arrow (document overlay; the popover itself is overflow:hidden) */
  arrow: 'moji-anno-arrow',
  /** Arrow attached inside the bubble, positioned with it (PDF) */
  arrowInline: 'moji-anno-arrow-inline',
  acts: 'moji-anno-acts',
} as const

export function annotTipWidth(kind: AnnotTipKind): number {
  return kind === 'note' ? ANNOT_TIP.noteWidth : ANNOT_TIP.understandWidth
}

/**
 * In-app CSS variables (annotation.css only references variables, no hard-coded numbers).
 * Written to documentElement at startup by src/lib/annotation/tipVars.ts.
 */
export function annotTipCssVars(): Record<string, string> {
  const m = ANNOT_TIP
  return {
    '--annot-tip-w-note': `${m.noteWidth}px`,
    '--annot-tip-w-under': `${m.understandWidth}px`,
    '--annot-tip-radius': `${m.radius}px`,
    '--annot-tip-pad': `${m.paddingY}px ${m.paddingX}px`,
    '--annot-tip-body-pad': `${m.bodyPaddingY}px ${m.bodyPaddingX}px`,
    '--annot-tip-body-radius': `${m.noteBodyRadius}px`,
    '--annot-tip-font': `${m.fontSize}px`,
    '--annot-tip-line': `${m.lineHeight}`,
    '--annot-tip-shadow': m.shadow,
    '--annot-tip-arrow': `${m.arrowSize}px`,
    '--annot-tip-arrow-inset': `${m.arrowInset}px`,
    '--annot-tip-arrow-edge': `${m.arrowMinInset}px`,
    '--annot-tip-max-h': `${m.maxHeightVh}vh`,
  }
}
