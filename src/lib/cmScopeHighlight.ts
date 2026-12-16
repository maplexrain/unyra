import { RangeSet, RangeSetBuilder, type Extension } from '@codemirror/state'
import {
  EditorView,
  ViewPlugin,
  Decoration,
  GutterMarker,
  gutterLineClass,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import { foldable } from '@codemirror/language'

const scopeLineDeco = Decoration.line({
  class: 'cm-scope-active-line',
})

const scopeGutterMarker = new (class extends GutterMarker {
  override elementClass = 'cm-scope-gutter'
})()

/** Max lines to walk upward looking for a foldable block; keeps millisecond-level performance on huge documents */
const MAX_LOOKBACK_LINES = 160

export interface ScopeRange {
  start: number
  end: number
}

/**
 * Detect the innermost code block scope containing the current cursor position
 */
export function findEnclosingScope(
  state: EditorView['state'],
  pos: number,
  maxLookback = MAX_LOOKBACK_LINES
): ScopeRange | null {
  if (state.doc.length === 0) return null
  const curLine = state.doc.lineAt(pos)
  const minLine = Math.max(1, curLine.number - maxLookback)

  for (let l = curLine.number; l >= minLine; l--) {
    const line = state.doc.line(l)
    const fold = foldable(state, line.from, line.to)
    if (fold) {
      const endLine = state.doc.lineAt(fold.to)
      // Must be a multi-line block (line count >= 2), and the cursor line lies within the closed interval [l, endLine.number]
      if (endLine.number > l && curLine.number <= endLine.number) {
        return { start: l, end: endLine.number }
      }
    }
  }

  return null
}

function buildScopeDecorations(state: EditorView['state'], scope: ScopeRange | null): DecorationSet {
  if (!scope) return Decoration.none
  const builder = new RangeSetBuilder<Decoration>()
  for (let l = scope.start; l <= scope.end; l++) {
    const line = state.doc.line(l)
    builder.add(line.from, line.from, scopeLineDeco)
  }
  return builder.finish()
}

/**
 * Active-block scope highlight plugin:
 * based on the cursor position, detect and highlight the innermost enclosing block (function,
 * class, object, HTML tag, Markdown code block, etc.), with a layered background highlight matching
 * the cursor line.
 */
export const scopeHighlightPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    currentScope: ScopeRange | null = null

    constructor(view: EditorView) {
      this.currentScope = findEnclosingScope(view.state, view.state.selection.main.head)
      this.decorations = buildScopeDecorations(view.state, this.currentScope)
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.viewportChanged) {
        const nextScope = findEnclosingScope(update.state, update.state.selection.main.head)
        const isSame =
          this.currentScope === nextScope ||
          (this.currentScope !== null &&
            nextScope !== null &&
            this.currentScope.start === nextScope.start &&
            this.currentScope.end === nextScope.end)

        if (!isSame || update.docChanged) {
          this.currentScope = nextScope
          this.decorations = buildScopeDecorations(update.state, this.currentScope)
        }
      }
    }
  },
  {
    decorations: (v) => v.decorations,
  }
)

/**
 * Scope gutter line plugin:
 * adds the .cm-scope-gutter marker via gutterLineClass to line numbers within the active block scope
 */
export const scopeGutterHighlighter = gutterLineClass.compute(['selection', 'doc'], (state) => {
  const scope = findEnclosingScope(state, state.selection.main.head)
  if (!scope) return RangeSet.empty
  const marks = []
  for (let l = scope.start; l <= scope.end; l++) {
    const line = state.doc.line(l)
    marks.push(scopeGutterMarker.range(line.from))
  }
  return RangeSet.of(marks)
})

export function scopeHighlight(): Extension {
  return [scopeHighlightPlugin, scopeGutterHighlighter]
}
