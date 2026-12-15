/**
 * Selection sync from the split-pane preview to the editor bar (one-way: select in the
 * reader pane, the editor follows).
 *
 * Why not a global event: several documents can be open side by side, and broadcasting
 * would make other editors scroll along. This sends a channel owned by **this pane pair**
 * — LiveSplitPreview creates one and wraps it around the source pane, so only the
 * SourceEditor in that pane receives it (see the Provider in editor/LiveSplitPreview).
 *
 * What is passed is a surface text range (see lib/contentSurface), not the text: when the
 * same word occurs several times, only a range can point to the exact spot the user
 * selected.
 */
import { createContext } from 'react'

export interface PreviewSelectionSpan {
  start: number
  end: number
}

type Listener = (span: PreviewSelectionSpan) => void

export interface PreviewSelectionLink {
  subscribe: (listener: Listener) => () => void
  emit: (span: PreviewSelectionSpan) => void
}

export function createPreviewSelectionLink(): PreviewSelectionLink {
  const listeners = new Set<Listener>()
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    emit(span) {
      if (span.end <= span.start) return
      for (const listener of listeners) {
        try {
          listener(span)
        } catch (err) {
          console.warn('[previewSelectionLink] listener failed', err)
        }
      }
    },
  }
}

/** The channel owned by one pane pair; null when there is no split (single-pane editing), so the editor takes no sync input */
export const PreviewSelectionLinkContext = createContext<PreviewSelectionLink | null>(null)
