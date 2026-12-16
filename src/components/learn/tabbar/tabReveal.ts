import type { LearnStore, LearnTab } from '../../../learn/types'
import { wsRelOfTab } from '../../../learn/workspace'

/**
 * Target for the tab context menu 'Open in explorer'.
 *
 * Only tabs that **back a real standalone file** have a target:
 * - `local`: an absolute-path file dragged into the window or opened from the system;
 * - `ws`: a file in the workspace, whose path is computed on the fly (and follows node
 *   directory renames).
 *
 * Teaching docs, classroom, notes, exams, web pages, and settings are derived pages inside the
 * app; there is no on-disk file corresponding to such a tab, so they all return null — and the
 * menu item does not appear.
 */
export type TabRevealTarget =
  | { kind: 'local'; path: string }
  | { kind: 'ws'; rel: string }

export function tabRevealTarget(
  tab: Pick<LearnTab, 'ref'> | null | undefined,
  store?: LearnStore,
): TabRevealTarget | null {
  if (!tab) return null
  if (tab.ref.kind === 'local') {
    const path = tab.ref.path.trim()
    return path ? { kind: 'local', path } : null
  }
  if (tab.ref.kind === 'ws' && store) {
    const rel = wsRelOfTab(store, tab.ref)
    return rel ? { kind: 'ws', rel } : null
  }
  return null
}
