/**
 * **Side-pane shape**: the half document area grown out of the agent page (chat) (convention
 * set by the user 2026-12-02).
 *
 * It is neither a new container nor a second tab set: what appears in the side pane is the
 * body of one of the document-area tabs, and the tab strip atop the side pane is the same
 * component as the top bar's strip (see workspace/groupTabBar).
 *
 * The two **activation** conventions differ; do not mix them:
 * - **Top-bar shape**: there is one globally active tab (the one in `docArea`). Although
 *   settings and agent pages are separated out of the tab strip (they use the two top-bar
 *   entries), the pressed state still reads this one active tab;
 * - **Side-pane shape**: the side pane has its own activation (`tabId`); global activation
 *   stays put on the agent page — otherwise swapping the right-column document would evict
 *   the left-column chat. So 'switching to another tab closes the side pane' is structural:
 *   once global activation leaves the agent page, the host the side pane depends on is gone
 *   (converged in GroupBodyHost).
 *
 * Why a module-level signal rather than React state: `renderGroupBody` is a zero-hook pure
 * function (see the note atop GroupBody); only the wiring layer `GroupBodyHost` can attach
 * hooks, subscribes here, and puts it into ctx.
 */

import type { LearnTab, TabRef } from '../../../learn/types'

export type AgentPaneState = {
  /** Whether the side pane is open */
  open: boolean
  /** Percentage of the document area width taken by the side pane */
  pct: number
  /** The side pane's own active tab (separate from global activation; null = no body selected yet) */
  tabId: string | null
}

/** Default 46% of the document area: any wider and the left chat leaves only a slit */
export const AGENT_PANE_DEFAULT_PCT = 46
/** Lower bound: the body column must keep at least around two hundred pixels */
export const AGENT_PANE_MIN_PCT = 26
/** Upper bound: left chat keeps at least 28% (the chat column centers itself within 800px) */
export const AGENT_PANE_MAX_PCT = 72

const INITIAL: AgentPaneState = { open: false, pct: AGENT_PANE_DEFAULT_PCT, tabId: null }

let state: AgentPaneState = INITIAL
const subs = new Set<() => void>()

function emit(): void {
  for (const fn of subs) fn()
}

/** A float is passed during drag: round to one decimal, avoiding values like 25.999999 near the bounds */
export function clampAgentPanePct(pct: number): number {
  if (!Number.isFinite(pct)) return AGENT_PANE_DEFAULT_PCT
  const clamped = Math.min(AGENT_PANE_MAX_PCT, Math.max(AGENT_PANE_MIN_PCT, pct))
  return Math.round(clamped * 10) / 10
}

export function getAgentPane(): AgentPaneState {
  return state
}

export function subscribeAgentPane(fn: () => void): () => void {
  subs.add(fn)
  return () => subs.delete(fn)
}

/**
 * Mutate state: return early if the value did not change (snapshot identity stays stable, so
 * subscribers do not re-render for nothing). `pct` always goes through clamp; `tabId`
 * undefined = leave unchanged, null = clear the body.
 */
export function setAgentPane(patch: Partial<AgentPaneState>): void {
  const next: AgentPaneState = {
    open: patch.open ?? state.open,
    pct: patch.pct === undefined ? state.pct : clampAgentPanePct(patch.pct),
    tabId: patch.tabId === undefined ? state.tabId : patch.tabId,
  }
  if (next.open === state.open && next.pct === state.pct && next.tabId === state.tabId) return
  state = next
  emit()
}

/** Open the side pane and put a tab into the body (clicking a delivery item goes here); if already open, only swap the body */
export function openAgentPane(tabId: string | null): void {
  openedAt = Date.now()
  setAgentPane({ open: true, tabId })
}

/**
 * When the pane last received a body (ms). GroupBodyHost's invariant 2 reads it: a pane that was
 * just handed a tab must not be folded away by a render that still sees the previous document
 * snapshot — that is the 'the tab flashes open, then the whole pane vanishes' report on delivery
 * web sources. Only the first frame after opening is tolerated; anything longer is a real
 * missing tab and collapses as before.
 */
let openedAt = 0

export function agentPaneOpenedAt(): number {
  return openedAt
}

/** Switch tabs inside the side pane: only the side pane's own activation changes, global activation stays put */
export function setAgentPaneTab(tabId: string | null): void {
  setAgentPane({ tabId })
}

/** Collapse the side pane: restore layout only, closing no tabs; reopening next time continues from this tab */
export function closeAgentPane(): void {
  setAgentPane({ open: false })
}

export function setAgentPanePct(pct: number): void {
  setAgentPane({ pct })
}

/* ---------- Live width during drag: not via the store, safe from re-renders elsewhere ---------- */

/**
 * While the drag handle is pressed, the real width lives only here (per the user's 2026-12-03
 * lag report).
 *
 * Why a DOM variable alone does not work: halfway through a drag, if something else
 * (streaming messages, tab changes…) re-renders `GroupBodyHost`, React rewrites style with
 * the old pct from the store and the width snaps back on the spot. So the live value also
 * lives at module level: rendering reads `effectiveAgentPanePct()` to always get the in-hand
 * value, and only on release commit it to the store (the single emit, i.e. the single
 * whole-tree re-render).
 */
let livePct: number | null = null

/** Written once per frame during drag (memory only, no emit) */
export function setAgentPaneLivePct(pct: number | null): void {
  livePct = pct === null ? null : clampAgentPanePct(pct)
}

/** Width used for rendering: live value while dragging, otherwise the store value */
export function effectiveAgentPanePct(): number {
  return livePct ?? state.pct
}

/* ---------- 'Which tabs remain on the bar': criteria for collapsing the bar and switching tabs ---------- */

/**
 * The kinds of tabs that appear on this bar.
 *
 * Settings, agent, and definition (former knowledge base) are **app pages** that use
 * persistent top-bar entries and do not enter the tab strip (see stripAppPages in
 * groupTabBar) — so they neither count as 'the side pane still has something to view' nor
 * should be picked into the side pane. Definition was once missed here, and clicking the
 * top-bar 'definition' then stuffed it into the agent side pane.
 */
export function isPaneTab(ref: TabRef): boolean {
  return ref.kind !== 'settings' && ref.kind !== 'agentTeam' && ref.kind !== 'knowledge'
}

/**
 * Which tab to switch to after the side pane's tab is closed: **most recently viewed first**,
 * then the first on the bar; return null if none remain — that is the 'last tab closed' case,
 * where the bar can be collapsed (see GroupBodyHost invariant 2).
 */
export function paneFallbackTabId(
  tabs: readonly LearnTab[],
  recent: readonly string[],
): string | null {
  const paneTabs = tabs.filter((t) => isPaneTab(t.ref))
  if (!paneTabs.length) return null
  return paneTabs.find((t) => recent.includes(t.id))?.id ?? paneTabs[0].id
}
