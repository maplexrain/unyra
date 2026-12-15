import { EditorView } from '@codemirror/view'
import {
  foldCode,
  unfoldCode,
  foldAll,
  unfoldAll,
  foldable,
  foldEffect,
  unfoldEffect,
  foldedRanges,
} from '@codemirror/language'

/** Check whether the given range is already folded */
function isRangeAlreadyFolded(view: EditorView, from: number, to: number): boolean {
  let isFolded = false
  foldedRanges(view.state).between(from, to, (f, t) => {
    if (f <= from && t >= to) {
      isFolded = true
      return false
    }
  })
  return isFolded
}

/** Find the fold range covering the current cursor position */
function findEnclosingFoldedRange(view: EditorView, pos: number): { from: number; to: number } | null {
  let result: { from: number; to: number } | null = null
  foldedRanges(view.state).between(Math.max(0, pos - 1), pos + 1, (f, t) => {
    result = { from: f, to: t }
    return false
  })
  return result
}

/**
 * Smart-fold the current code block:
 * 1. Prefer folding the line at the cursor (if the current line starts a function, class,
 *    object, tag, etc.);
 * 2. If the current line cannot be folded, walk up to the innermost block that contains it and
 *    fold that;
 * 3. Return true when folded and foldEffect was dispatched.
 */
export function foldCurrentScope(view: EditorView, maxLookback = 180): boolean {
  // 1. If the cursor line itself is a fold start, run the official fold directly
  if (foldCode(view)) return true

  // 2. Otherwise walk up to the innermost block containing the cursor line
  const { state } = view
  const pos = state.selection.main.head
  const curLine = state.doc.lineAt(pos)
  const minLine = Math.max(1, curLine.number - maxLookback)

  for (let l = curLine.number - 1; l >= minLine; l--) {
    const line = state.doc.line(l)
    const fold = foldable(state, line.from, line.to)
    if (fold) {
      const endLine = state.doc.lineAt(fold.to)
      // The cursor line must sit strictly inside that block [l, endLine.number]
      if (endLine.number >= curLine.number) {
        // Make sure the range is not already folded
        if (!isRangeAlreadyFolded(view, fold.from, fold.to)) {
          view.dispatch({
            effects: foldEffect.of(fold),
          })
          return true
        }
      }
    }
  }

  return false
}

/**
 * Smart-unfold the current code block:
 * 1. Prefer unfolding an already folded block on the current line or within the selection;
 * 2. If on the tail or inside a folded line, walk up to the nearest fold range covering the
 *    current position and unfold it;
 * 3. Return true when unfolded.
 */
export function unfoldCurrentScope(view: EditorView, maxLookback = 180): boolean {
  // 1. Prefer unfolding the current line
  if (unfoldCode(view)) return true

  // 2. Find the fold range covering the cursor position and unfold it
  const pos = view.state.selection.main.head
  const currentFold = findEnclosingFoldedRange(view, pos)
  if (currentFold) {
    view.dispatch({
      effects: unfoldEffect.of(currentFold),
    })
    return true
  }

  // 3. Walk up to the nearest already-folded block and unfold it
  const { state } = view
  const curLine = state.doc.lineAt(pos)
  const minLine = Math.max(1, curLine.number - maxLookback)

  for (let l = curLine.number - 1; l >= minLine; l--) {
    const line = state.doc.line(l)
    let foundRange: { from: number; to: number } | null = null
    foldedRanges(state).between(line.from, line.to, (f, t) => {
      foundRange = { from: f, to: t }
      return false
    })
    if (foundRange) {
      view.dispatch({
        effects: unfoldEffect.of(foundRange),
      })
      return true
    }
  }

  return false
}

export { foldAll, unfoldAll }
