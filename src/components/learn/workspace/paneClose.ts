/**
 * The two ways to 'collapse the side pane' (the user distinguished them explicitly on
 * 2026-12-04; they have different duties):
 *
 * 1. `closePaneToTab` — for the **mode-switch button** (the one in the pane header). First record
 *    the pane's old position, then make the right column's current body the global active, and
 *    finally close the side pane: after the pane drops back to the top bar, the lit entry is the
 *    one just viewed in the right column.
 * 2. `closePaneStaying` — for the **collapse-side-pane button** (the one to the right of the
 *    mode-switch button). Only collapses the pane, does not switch active: global active stays the
 *    agent tab, the user remains on this page; no tab closes, and next time it opens it resumes
 *    from this one.
 *
 * Kept in a standalone module; GroupBody keeps a one-line call — that file already sits at the
 * 1000-line hard limit (see AGENTS.md), and the mode-switch close logic should not pile into it.
 */
import { closeAgentPane, getAgentPane } from './agentPane'
import { holdLayout, releaseLayout } from '../../../lib/layoutHold'
import { beginTabBarMorph } from './tabBarMorph'

/** Geometry animation on collapse, 0.26s: size changes every frame during this window, so measurement is skipped first (80ms margin, same rule as the mode switch). */
const MORPH_HOLD_MS = 340

/**
 * Collapse the side pane and make its tab the global active (for mode switch). If that tab cannot
 * be found (closed / abnormal state), just collapse the pane.
 */
export function closePaneToTab(activateTab: (tabId: string) => void): void {
  beginTabBarMorph()
  const tabId = getAgentPane().tabId
  if (tabId) activateTab(tabId)
  closeAgentPane()
}

/**
 * Only collapse the pane, do not switch active (the 'collapse side pane' button): the user stays
 * on the agent page; document tabs keep their pre-collapse position and active state, and resume
 * as-is next time.
 */
export function closePaneStaying(): void {
  beginTabBarMorph()
  holdLayout()
  closeAgentPane()
  window.setTimeout(releaseLayout, MORPH_HOLD_MS)
}
