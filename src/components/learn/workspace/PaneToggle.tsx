/**
 * The leftmost **shape toggle** button on the tab bar (introduced by the user 2026-12-02;
 * icon and animation redone 2026-12-03).
 *
 * It changes 'where this bar lands': top-bar shape (tab strip above the document area) ⇄ side
 * pane shape (tab strip and body collapse into the right column, left column reserved for
 * chat). The button is **persistent and clickable on every page** (user 2026-12-04 changed
 * the convention: non-agent pages are no longer disabled either; clicking first switches to
 * the current goal's agent page, then opens the side pane). It keeps its persistent slot in
 * both shapes instead of leaving a gap, so the whole leading row of tabs does not jump one
 * step left or right on each switch.
 *
 * The icon is **action-oriented** (not state-oriented):
 * - Currently in top-bar shape → draw 'bottom-right arrow + right vertical line': hints that
 *   the bar will collapse down-right into the side pane;
 * - Currently in side-pane shape → draw 'top-left arrow + top horizontal line': hints that the
 *   bar will return to the top.
 * Both glyphs stay in the DOM, cross-fading via opacity and offset / rotation
 * (`.pane-toggle-glyph`); switching is like a dashboard indicator shifting gears, with a
 * faint pulse ring. No second animation library: pure CSS transition.
 *
 * Which tab the right column shows when switching to side-pane shape, in this order:
 * 1. The document tab currently being viewed (when clicking from a document page, the original
 *    page stays in the right column);
 * 2. The last tab viewed in the side pane, if still present (`agentPane.tabId`) — 'collapse
 *    then reopen' resumes as-is;
 * 3. The most recently viewed document tab (see readRecentTabs in learn/resident);
 * 4. The first document tab in this pane;
 * 5. None left — open a blank page into the side pane (it draws its own 'open file / new goal'
 *    entries).
 *
 * Switching back to top-bar shape does not only change layout: the side pane's current body
 * **becomes the globally active tab** (user 2026-12-04: 'switch to the open tab by default'),
 * so when the bar returns to the top it lights the tab just viewed in the right column.
 */
import type { ReactNode } from 'react'
import { PanelRightClose } from 'lucide-react'
import { groupOf } from '../../../learn/groups'
import { readRecentTabs } from '../../../learn/resident'
import { t } from '../../../i18n'
import { holdLayout, releaseLayout } from '../../../lib/layoutHold'
import type { GroupBodyCtx } from './GroupBodyCtx'
import { getAgentPane, isPaneTab, openAgentPane, paneFallbackTabId } from './agentPane'
import { agentTeamTabIdFor } from './agentTeamTarget'
import { openIntoSidePane } from './openIntoSidePane'
import { closePaneToTab } from './paneClose'
import { beginTabBarMorph, cancelTabBarMorph } from './tabBarMorph'

/** Shape-toggle geometry animation 0.26s: size changes every frame during this stretch, so measurement is skipped first (80ms headroom) */
const MORPH_HOLD_MS = 340

/**
 * Render this button. `on` = current shape (true means already split), `enabled` = whether
 * this pane can accept clicks (non-focused panes do not; **no longer disabled by 'whether it
 * is an agent page'**).
 */
export function renderPaneToggle(
  ctx: GroupBodyCtx,
  args: { on: boolean; enabled: boolean },
): ReactNode {
  const { on, enabled } = args
  // Pick only among tabs that actually render on this bar (tabs left by another goal are hidden; picking one would open an invisible tab)
  const tabs = (groupOf(ctx.docs, ctx.groupId)?.tabs ?? []).filter((tab) => ctx.shownTabIds.has(tab.id))
  const paneTabs = tabs.filter((tab) => isPaneTab(tab.ref))

  /** The current goal's agent page; open one if absent (openTab activates it along the way) */
  const ensureChatTab = (): string | null => {
    const before = ctx.getLatest()
    const group = groupOf(before.docArea, ctx.groupId)
    const existing = agentTeamTabIdFor(group?.tabs, before.activeGoalId)
    if (existing) return existing
    ctx.openTab({ kind: 'agentTeam' })
    const after = ctx.getLatest()
    return agentTeamTabIdFor(groupOf(after.docArea, ctx.groupId)?.tabs, after.activeGoalId)
  }

  const toggle = (): void => {
    if (!enabled) return
    // Measure the old bar first: once state changes and the new landing is attached, TabBar can use this old rectangle for FLIP
    beginTabBarMorph()
    /*
     * On this open/close, both column widths change every frame (see the persistent transition
     * in workspace.css): the chat column's ResizeObserver runs a full-page measurement each
     * frame, and what it measures is still a mid-frame. Attach a 'do not measure yet' gate,
     * releasing after the animation finishes; drag-width keeps its own gate (the gate is
     * counted).
     */
    holdLayout()
    /** Schedule release only when the shape really changed; on early return, return the gate immediately so the count does not hang half-open */
    const releaseSoon = () => window.setTimeout(releaseLayout, MORPH_HOLD_MS)

    if (getAgentPane().open) {
      /*
       * Collapsing back to the top bar is **not only a layout change** (user 2026-12-04):
       * the side pane's current body must become the globally active tab, so after the bar
       * returns to the top it lights the tab just viewed in the right column instead of making
       * the user click again. Convergence is in paneClose (the other 'collapse side pane' button
       * goes through its closePaneStaying, without changing activation). If that tab was already
       * closed (abnormal state), only collapse the bar; do not point activation at a
       * nonexistent tab.
       */
      const allTabs = groupOf(ctx.getLatest().docArea, ctx.groupId)?.tabs ?? []
      closePaneToTab((tabId) => {
        if (allTabs.some((tab) => tab.id === tabId)) ctx.activateTab(tabId)
      })
      releaseSoon()
      return
    }

    const current = ctx.activeTab
    const kept = getAgentPane().tabId
    const pick =
      (current && isPaneTab(current.ref) ? current.id : null) ??
      (kept && paneTabs.some((tab) => tab.id === kept) ? kept : null) ??
      paneFallbackTabId(tabs, readRecentTabs())

    const chatTabId = ensureChatTab()
    if (!chatTabId) {
      cancelTabBarMorph()
      releaseLayout()
      return
    }
    // The agent page becomes globally active first so the side pane has a host; otherwise GroupBodyHost collapses the just-opened bar again
    ctx.activateTab(chatTabId)
    if (pick) {
      openAgentPane(pick)
      releaseSoon()
      return
    }
    openIntoSidePane(
      { getLatest: ctx.getLatest, set: ctx.set },
      { groupId: ctx.groupId, chatTabId, open: () => ctx.openBlankTab() },
    )
    releaseSoon()
  }

  const label = !enabled
    ? t('This pane cannot switch tab bar mode')
    : on
      ? t('Switch to top bar')
      : t('Switch to side pane')
  return (
    <div className="flex shrink-0 items-center">
      <button
        type="button"
        onClick={toggle}
        aria-pressed={on}
        title={label}
        aria-label={label}
        data-pane-toggle={on ? 'pane' : 'top'}
        className={
          'pane-toggle relative flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md ' +
          (on ? 'bg-seal/10 text-seal-deep hover:bg-seal/15' : 'text-ink-faint hover:bg-ink/6 hover:text-ink-strong')
        }
      >
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
          {/* Glyph A: bottom-right arrow + right vertical line (press = collapse into side pane) */}
          <g
            className="pane-toggle-glyph"
            style={{
              opacity: on ? 0 : 1,
              transform: on ? 'translate(-1.5px, -1.5px) scale(0.82)' : 'none',
            }}
          >
            <path d="M13.4 2.7 V13.3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
            <path d="M3.1 7.9 L10.4 12.1" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
            <path d="M6.9 12.6 H11 V8.7" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
          </g>
          {/* Glyph B: top-left arrow + top horizontal line (pressed = back to top bar) */}
          <g
            className="pane-toggle-glyph"
            style={{
              opacity: on ? 1 : 0,
              transform: on ? 'none' : 'translate(1.5px, 1.5px) scale(0.82)',
            }}
          >
            <path d="M2.6 2.7 H13.3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
            <path d="M12.9 8.1 L5.6 3.9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
            <path d="M9.1 3.4 H5 V7.3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
          </g>
        </svg>
        {/* Pulse on gear shift: shows only when clickable, not in disabled state (to avoid looking clickable) */}
        {enabled && <span className="pane-toggle-pulse" aria-hidden="true" />}
      </button>
    </div>
  )
}

/**
 * Second leading button: **collapse side pane** (side-pane shape only, right after the shape
 * toggle).
 *
 * Its duty differs from the shape toggle (user 2026-12-04 explicitly distinguished them; do
 * not merge the two back into one):
 * - Shape toggle: collapse the side pane **and jump to the open tab** (lit after the bar
 *   returns to the top);
 * - Collapse side pane: collapse the side pane **but stay on the agent page**, tabs unchanged.
 *
 * So this only wires `onClose` (GroupBody wires `closePaneStaying`); who becomes active is not
 * decided here.
 */
export function renderPaneClose(args: { enabled: boolean; onClose: () => void }): ReactNode {
  const { enabled, onClose } = args
  const label = enabled ? t('Collapse side pane') : t('This pane cannot collapse the side pane')
  return (
    <div className="flex shrink-0 items-center">
      <button
        type="button"
        onClick={() => {
          if (enabled) onClose()
        }}
        title={label}
        aria-label={t('Collapse side pane')}
        data-pane-close=""
        className={
          'flex size-7 shrink-0 items-center justify-center rounded-md text-ink-faint transition ' +
          (enabled ? 'cursor-pointer hover:bg-ink/6 hover:text-ink-strong' : 'cursor-default opacity-40')
        }
      >
        <PanelRightClose size={15} />
      </button>
    </div>
  )
}
