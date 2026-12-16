/**
 * The **guard rule** for side-pane mode: when this tab opens, should it go to the side pane (rather
 * than becoming the global active)?
 *
 * Why it is needed (user report 2026-12-02): the side pane hangs off the agent page (see
 * workspace/agentPane), and the structural invariant 'global active leaves the chat page → side
 * pane collapses' lives in GroupBodyHost. But the ways to add a tab go far beyond the `+` on the
 * tab bar — deliverables, vim `:open`, explorer double-click, quick bar, agent's `ui.point`,
 * plugin guidance … all go through useTabOpening's global `openTab`, which the GroupBodyHost side-pane
 * wrapper never sees. So the new tab became global active and the side pane was knocked back to the
 * top bar: the user saw 'add a tab, the pane ran back up on its own'.
 *
 * Rule (three conditions, all required):
 * 1. this slot's **global active is currently on the chat page** — without a chat page the side
 *    pane has nothing to attach to;
 * 2. what opens is not a settings page (a global page that should knock the pane out) nor the chat
 *    page itself;
 * 3. the side pane **is already open**, or this tab natively belongs in the pane (per-agent
 *    settings page: the user's rule is 'opening the agent settings page switches to pane mode').
 *
 * Extracted as a pure function for testability; the hook's only side effects are 'restore active +
 * hand to pane'.
 */
import { groupOf } from '../../../learn/groups'
import type { DocWorkspace } from '../../../learn/groups'
import type { TabRef } from '../../../learn/types'

export interface PaneOpenTarget {
  /** Which slot the side pane hangs on. */
  groupId: string
  /** This slot's chat page: after opening the tab, restore global active to it. */
  chatTabId: string
}

/** Tabs that natively belong in the side pane: the per-agent settings page (user rule above). */
export function wantsPaneByKind(ref: TabRef): boolean {
  return ref.kind === 'agentProfile'
}

export function paneOpenTarget(
  docArea: DocWorkspace,
  ref: TabRef,
  paneOpen: boolean,
  groupIdHint?: string,
): PaneOpenTarget | null {
  // Settings page, agent page and knowledge base are top-bar resident app pages: they must knock out the side pane, they cannot open into it.
  if (ref.kind === 'settings' || ref.kind === 'agentTeam' || ref.kind === 'knowledge') return null
  const groupId = groupIdHint ?? docArea.focus
  const group = groupOf(docArea, groupId)
  if (!group || !group.active) return null
  const active = group.tabs.find((t) => t.id === group.active)
  if (!active || active.ref.kind !== 'agentTeam') return null
  if (!paneOpen && !wantsPaneByKind(ref)) return null
  return { groupId, chatTabId: active.id }
}
