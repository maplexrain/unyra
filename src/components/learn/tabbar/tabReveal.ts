import type { LearnTab } from '../../../learn/types'

/**
 * Target for the tab context menu 'Open in explorer'.
 *
 * Only local tabs back a real standalone file with an absolute path. Teaching docs, classroom,
 * notes, exams, web pages, and settings are derived pages inside the app; there is no on-disk
 * file corresponding to such a tab, so they all return null — and the menu item does not appear.
 */
export type TabRevealTarget = { kind: 'local'; path: string }

export function tabRevealTarget(tab: Pick<LearnTab, 'ref'> | null | undefined): TabRevealTarget | null {
  if (!tab) return null
  if (tab.ref.kind === 'local') {
    const path = tab.ref.path.trim()
    return path ? { kind: 'local', path } : null
  }
  return null
}