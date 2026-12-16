/**
 * Global open/close entry point for the gloss panel.
 *
 * There is only one gloss implementation (note/GlossPanel), but several entry points open it:
 * the hover card on body text, the selection menu, and vim's `:comment` / `:know`. These
 * entry points do not live in the same React tree (vim commands are dispatched by the
 * workspace layer), so following the old annotStatsHost approach: a module-level opener is
 * registered by the currently mounted document render layer, and the entry points only
 * report which mark to open.
 */
import type { AnnotationAnchor } from '../../../learn/types'
import type { GlossOpenMode } from '../../../lib/annotation'

export interface GlossOpenTarget {
  /** Known annotation id (preferred) */
  id?: string
  term: string
  occurrence?: number
  /** When there is no id, match the same mark back by anchor */
  anchor?: AnnotationAnchor
  mode?: GlossOpenMode
  /** Panel landing point (viewport coordinates); falls back to the bottom-right corner when omitted */
  at?: { x: number; y: number }
}

type Opener = (target: GlossOpenTarget) => void

let opener: Opener | null = null

export function setGlossOpener(next: Opener | null): void {
  opener = next
}

/** Open the gloss panel for a given mark; returns false when no document page is mounted */
export function openGlossPanel(target: GlossOpenTarget): boolean {
  if (!opener) return false
  opener(target)
  return true
}