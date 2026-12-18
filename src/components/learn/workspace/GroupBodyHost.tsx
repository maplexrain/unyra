/**
 * Wiring layer for the group: `renderGroupBody` is a pure function (no hooks at all), while
 * side-pane state is only reachable from a hook, so this layer wraps a subscription (see
 * workspace/agentPane) and passes it into ctx.
 *
 * Split out of GroupBody because that file already sits at the 1000-line hard limit (see
 * AGENTS.md): this layer adds three effects and one openTab wrapper, which belongs to the
 * "wiring" domain, not to body rendering.
 *
 * **The two side-pane invariants live here** (this is the only wiring layer that can hang
 * hooks, and it renders only the focused group):
 *
 * 1. The side pane hangs on the agent page: once the global active leaves the agent page
 *    (clicking the settings entry at the pane head, switching to another tab), it closes.
 *    This is "side pane auto-closes on switching tabs" — not an extra listener, just how the
 *    structure is;
 * 2. When the side pane's own active tab is closed, the right column first switches to the
 *    remaining tab in this group; the pane closes only when the **last** one is gone
 *    (corrected by the user 2026-12-02: as long as a tab is still viewable, the side pane must
 *    not collapse on its own).
 *
 * State changes always go in effects: mutating a module-level signal during render makes the
 * same tree change state twice in one frame.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { groupOf } from '../../../learn/groups'
import { readRecentTabs } from '../../../learn/resident'
import type { GroupBodyCtx } from './GroupBodyCtx'
import {
  agentPaneOpenedAt,
  closeAgentPane,
  getAgentPane,
  paneFallbackTabId,
  setAgentPaneTab,
  subscribeAgentPane,
} from './agentPane'
import { openIntoSidePane } from './openIntoSidePane'
import { renderGroupBody } from './GroupBody'

/**
 * Grace window for a pane that was just handed a tab. Within it, invariant 2 waits instead of
 * collapsing: the click that opened the tab also writes the store, and a render that still holds
 * the previous document snapshot would otherwise fold the pane away the instant it appeared.
 */
const PANE_OPEN_GRACE_MS = 600

export function GroupBodyHost({ ctx }: { ctx: GroupBodyCtx }) {
  const pane = useSyncExternalStore(subscribeAgentPane, getAgentPane, getAgentPane)
  const group = groupOf(ctx.docs, ctx.groupId)
  const activeTab = group?.tabs.find((t) => t.id === group.active) ?? null
  const activeKind = activeTab?.ref.kind ?? null
  const paneTabAlive = Boolean(pane.tabId && group?.tabs.some((t) => t.id === pane.tabId))
  const [, bump] = useState(0)

  // Invariants 1 / 2
  useEffect(() => {
    if (!pane.open) return
    if (activeKind !== 'agentTeam') {
      closeAgentPane()
      return
    }
    if (paneTabAlive) return
    // Just opened: the tab may not be visible in this render's document snapshot yet. Wait one
    // grace window, then judge again on a fresh render (see PANE_OPEN_GRACE_MS).
    if (Date.now() - agentPaneOpenedAt() < PANE_OPEN_GRACE_MS) {
      const timer = setTimeout(() => bump((n) => n + 1), PANE_OPEN_GRACE_MS)
      return () => clearTimeout(timer)
    }
    /*
     * That side-pane tab was closed: **close the pane only when none remain** (user 2026-12-02).
     * If a tab remains, switch the right column to it — previously the pane always closed here,
     * so "closing one tab" looked like the side pane collapsing on its own. Which tab to
     * switch to: most recently viewed first, then the first tab of this group.
     */
    const next = paneFallbackTabId(
      // Only the batch currently rendered in the pane (tabs left by other targets are hidden; switching to one would be like clicking an invisible tab)
      (group?.tabs ?? []).filter((t) => ctx.shownTabIds.has(t.id)),
      readRecentTabs(),
    )
    if (next) setAgentPaneTab(next)
    else closeAgentPane()
  }, [pane.open, activeKind, paneTabAlive, group, pane.tabId, ctx.shownTabIds])

  /*
   * Invariant 3 (set by the user 2026-12-15): **single-agent settings pages (kind = agentProfile)
   * can only be viewed in the side-pane layout**.
   *
   * When switching back to the top-bar layout (pane closed), these tabs must close on their
   * own — if left in the pane they fall into the body area, becoming an "agent's settings"
   * page occupying a document slot; that is the only kind of tab that makes no sense in the
   * top-bar layout. The opening direction is guaranteed by AgentSlot (via
   * openDeliveryInSidePane: switch to the side pane first, then open); this layer only covers
   * the "already out of the side-pane layout" half: layout switches, pane dragging, and tabs
   * left over from legacy data.
   */
  useEffect(() => {
    if (pane.open) return
    const profiles = (group?.tabs ?? []).filter((tab) => tab.ref.kind === 'agentProfile')
    for (const tab of profiles) ctx.closeTab(ctx.groupId, tab.id, 'self', { confirm: false })
  }, [pane.open, group, ctx.closeTab, ctx.groupId])

  /*
   * In the side-pane layout, references opened from the body (relations, outline jumps,
   * hyperlinks…) **open into the side pane**: the pane's own active switches to the new tab,
   * while the global active stays on the chat page. In non-pane layout they pass through as-is.
   *
   * Hanging it at this layer (instead of wrapping openTab once more in the body): body branches,
   * resident layers, floating groups, and the tab strip (including "new tab", "open web page",
   * and dragged-in references) all receive the same ctx; wrapping it here covers all of them at
   * once and leaves one fewer gap to miss — miss one, and that path would take the global active
   * away and close the side pane along the way.
   */
  const paneReady = pane.open && activeKind === 'agentTeam'
  const chatTabId = activeTab?.id ?? ''
  const intoPane = (open: () => string | null | void) =>
    openIntoSidePane({ getLatest: ctx.getLatest, set: ctx.set }, { groupId: ctx.groupId, chatTabId, open })
  const paneCtx: GroupBodyCtx = {
    ...ctx,
    agentPane: pane,
    openTab: (ref, view, opts) => (paneReady ? intoPane(() => ctx.openTab(ref, view, opts)) : ctx.openTab(ref, view, opts)),
    openBlankTab: () => {
      if (!paneReady) return ctx.openBlankTab()
      let id = ''
      intoPane(() => {
        id = ctx.openBlankTab()
      })
      return id
    },
    openWebTab: (url) => (paneReady ? intoPane(() => ctx.openWebTab(url)) : ctx.openWebTab(url)),
    openChipInGroup: (groupId) => {
      const open = ctx.openChipInGroup(groupId)
      return (p) => (paneReady ? intoPane(() => open(p)) : open(p))
    },
  }
  return renderGroupBody(paneCtx)
}
