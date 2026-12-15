import { ViewPlugin, Decoration, type DecorationSet, EditorView, type ViewUpdate } from '@codemirror/view'
import type { Extension } from '@codemirror/state'

/**
 * CodeMirror extension highlighting the active Vim search match.
 * When in Vim regex search (via `/pattern` or `?pattern`), it computes in real time and adds
 * `.cm-searchMatch.cm-searchMatch-selected` to the full match under the cursor. As the user
 * presses `n` for the next match or `N` for the previous one, the target match gets a high-
 * contrast, crisp outline with a faint background glow, so the cursor position stays visible.
 */
const activeMatchPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet = Decoration.none

    constructor(view: EditorView) {
      this.decorations = this.build(view)
    }

    update(update: ViewUpdate) {
      if (update.selectionSet || update.docChanged || update.viewportChanged) {
        this.decorations = this.build(update.view)
      }
    }

    private build(view: EditorView): DecorationSet {
      const cm = (view as any).cm
      if (!cm) return Decoration.none

      const vimState = cm.state?.vim
      const searchState = vimState?.searchState_
      if (!searchState || typeof searchState.getQuery !== 'function') return Decoration.none

      const query = searchState.getQuery()
      if (!query) return Decoration.none

      const head = view.state.selection.main.head
      try {
        const cursor = cm.getSearchCursor(query, { line: 0, ch: 0 })
        if (!cursor || typeof cursor.findNext !== 'function') return Decoration.none

        let match = cursor.findNext()
        while (match) {
          const fromPos = cursor.from()
          const toPos = cursor.to()
          if (fromPos && toPos) {
            const lineFrom = view.state.doc.line(Math.min(fromPos.line + 1, view.state.doc.lines))
            const lineTo = view.state.doc.line(Math.min(toPos.line + 1, view.state.doc.lines))
            const from = Math.min(lineFrom.from + fromPos.ch, lineFrom.to)
            const to = Math.min(lineTo.from + toPos.ch, lineTo.to)

            if (head >= from && head <= to) {
              return Decoration.set([
                Decoration.mark({ class: 'cm-searchMatch cm-searchMatch-selected' }).range(from, to),
              ])
            }
          }
          match = cursor.findNext()
        }
      } catch {
        // Defensive guard: bad regex or out-of-bounds access
      }

      return Decoration.none
    }
  },
  {
    decorations: (v) => v.decorations,
  },
)

export function vimActiveSearchMatchHighlight(): Extension {
  return [activeMatchPlugin]
}
