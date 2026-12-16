/**
 * How this pane's whole **tab bar** renders — compute the drop target, which tab lights up, and
 * the two bar-leading buttons in one pass, then hand off to groupTabBar to draw the same
 * <TabBar>.
 *
 * Split out after the user added the second bar-leading button on 2026-12-04: the leading
 * edge now has two side-by-side buttons with different duties that must live in one bar:
 * - **Shape toggle** (renderPaneToggle): collapse the side pane **and jump to the currently
 *   open tab**;
 * - **Collapse side pane** (renderPaneClose): collapse the side pane **but stay on the agent
 *   page**, tabs unchanged.
 * The two appear together only in side-pane shape; their matching conventions converge here,
 * and GroupBody keeps only one call line (that file sits at the 1000-line hard limit, see
 * AGENTS.md).
 */
import type { ReactNode } from 'react'
import type { LearnTab } from '../../../learn/types'
import type { GroupBodyCtx } from './GroupBodyCtx'
import { renderGroupTabBar, stripActiveId } from './groupTabBar'
import { renderPaneClose, renderPaneToggle } from './PaneToggle'
import { closePaneStaying } from './paneClose'

export interface WorkspaceTabBarArgs {
  /** Tabs to draw on this bar (settings / agent pages filtered out, see stripAppPages) */
  strip: LearnTab[]
  /** The side pane's own active tab (the one lit in side-pane shape, separate from global activation) */
  paneTabId: string | null
  /** Whether currently in side-pane shape */
  split: boolean
  /** Whether this pane is the focused pane (both leading buttons only accept clicks there) */
  isFocused: boolean
  /** Globally active tab (lit in top-bar shape; null when showing settings / agent page) */
  globalActiveId: string | null
  /** Switch tabs inside the side pane */
  setAgentPaneTab: (tabId: string) => void
  /** Globally active tab */
  activateTab: (tabId: string) => void
}

export function renderWorkspaceTabBar(
  ctx: GroupBodyCtx,
  args: WorkspaceTabBarArgs,
): ReactNode {
  const { strip, paneTabId, split, isFocused, globalActiveId, setAgentPaneTab, activateTab } = args
  return renderGroupTabBar(ctx, {
    tabs: strip,
    activeId: split && paneTabId ? paneTabId : stripActiveId(strip, globalActiveId),
    onActivate: split ? setAgentPaneTab : activateTab,
    focused: isFocused,
    // Side-pane shape: bar hugs the left edge (otherwise tab rounded corners + padding look like a missing top-left corner, see flush in TabStrip)
    flush: split,
    // Leading 'top bar ⇄ side pane' button: persistent and clickable on every page; clicking off an agent page first switches to the chat page then opens the side pane
    leading: renderPaneToggle(ctx, { on: split, enabled: isFocused }),
    // Second leading button: **collapse side pane** (appears only in side-pane shape, right after the shape toggle).
    // It only collapses the bar and stays on this page, so it wires to closePaneStaying rather than the shape-toggle convention
    afterLeading: split
      ? renderPaneClose({ enabled: isFocused, onClose: closePaneStaying })
      : null,
  })
}
