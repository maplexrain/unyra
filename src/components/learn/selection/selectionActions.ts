/**
 * Shared selection-menu action semantics.
 *
 * Every browse surface (document, Markdown preview, PDF, web page) maps the three menu
 * items to the same behaviour through this pure planner:
 * - understand: mark + AI gloss
 * - note: mark + open the gloss manager
 * - mark: open existing mark, or create an empty mark
 */
export type SelectionMenuActionKey = 'understand' | 'note' | 'mark'

export const GLOSS_EMPTY_HINT = '已标记，鼠标移上去可以写释义'

export interface SelectionActionInput {
  key: SelectionMenuActionKey
  term: string
  /** Existing mark at this selection (if any) */
  existingId?: string
  /** Existing hit is only a global-mark fallback, not a real local mark */
  onGlobalFallback?: boolean
}

export type SelectionActionPlan =
  | { type: 'open'; id: string; level: 1 | 2; ai: boolean }
  | { type: 'create'; level: 1 | 2; ai: boolean; toast?: string }
  | null

export function planSelectionAction(input: SelectionActionInput): SelectionActionPlan {
  const { key, term, existingId, onGlobalFallback } = input
  if (!term) return null
  const hasRealMark = Boolean(existingId) && !onGlobalFallback
  if (key === 'mark') {
    if (hasRealMark) return { type: 'open', id: existingId!, level: 1, ai: false }
    return { type: 'create', level: 1, ai: false, toast: GLOSS_EMPTY_HINT }
  }
  const level: 1 | 2 = key === 'note' ? 2 : 1
  const ai = key === 'understand'
  if (hasRealMark) return { type: 'open', id: existingId!, level, ai }
  return { type: 'create', level, ai }
}